import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { HybridClock, InMemoryFileSystem, LiveSeries, series } from "../src/internals";

const priceSchema = z.object({ at: z.string(), close: z.number() });
type Price = z.infer<typeof priceSchema>;

/** Series stores on devices that share one in-memory folder, as if synced. */
describe("series", () => {
  let fs: InMemoryFileSystem;
  let time: number;

  const device = (deviceId: string) =>
    new LiveSeries<Price>(fs, "prices", { deviceId, clock: new HybridClock(deviceId, () => time++), schema: priceSchema, key: "at" });
  const started = async (deviceId: string) => {
    const live = device(deviceId);
    await live.start();
    live.stop(); // no timer: tests call refresh themselves
    return live;
  };
  const closes = async (live: LiveSeries<Price>, name = "AAPL") => (await live.open(name)).snapshot().points.map((point) => `${point.at}:${point.close}`);

  beforeEach(() => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time);
  });

  test("points are kept sorted by key; a point with a key that exists replaces it", async () => {
    const laptop = await started("laptop");
    await laptop.add("AAPL", [{ at: "2026-12-22", close: 249.8 }, { at: "2026-12-21", close: 251.3 }]);
    await laptop.add("AAPL", [{ at: "2026-12-22", close: 250.1 }]);
    expect(await closes(laptop)).toEqual(["2026-12-21:251.3", "2026-12-22:250.1"]);
  });

  test("adding appends a line per point to this device's file", async () => {
    const laptop = await started("laptop");
    await laptop.add("AAPL", [{ at: "2026-12-21", close: 1 }]);
    await laptop.add("AAPL", [{ at: "2026-12-22", close: 2 }]);
    await laptop.remove("AAPL", ["2026-12-21"]);
    const lines = (await fs.readText("prices/AAPL/devices/laptop.jsonl")).trim().split("\n").map((line) => JSON.parse(line));
    expect(lines.map(({ stamp: _stamp, ...rest }) => rest)).toEqual([
      { at: "2026-12-21", close: 1 },
      { at: "2026-12-22", close: 2 },
      { at: "2026-12-21", deleted: true },
    ]);
  });

  test("two devices add to the same series and both see every point; the newest change of a key wins", async () => {
    const laptop = await started("laptop");
    const phone = await started("phone");
    await laptop.add("AAPL", [{ at: "2026-12-21", close: 1 }]);
    await phone.add("AAPL", [{ at: "2026-12-22", close: 2 }]);
    await phone.add("AAPL", [{ at: "2026-12-21", close: 3 }]); // newer than the laptop's
    time++;
    await laptop.refresh();
    await phone.refresh();
    expect(await closes(laptop)).toEqual(["2026-12-21:3", "2026-12-22:2"]);
    expect(await closes(phone)).toEqual(["2026-12-21:3", "2026-12-22:2"]);
  });

  test("removing a point removes it from every device, and removing a series takes it off the names", async () => {
    const laptop = await started("laptop");
    const phone = await started("phone");
    await laptop.add("AAPL", [{ at: "2026-12-21", close: 1 }, { at: "2026-12-22", close: 2 }]);
    await laptop.add("MSFT", [{ at: "2026-12-21", close: 5 }]);
    time++;
    await phone.refresh();
    await phone.open("AAPL");
    await phone.remove("AAPL", ["2026-12-21"]);
    time++;
    await laptop.refresh();
    expect(await closes(laptop)).toEqual(["2026-12-22:2"]);

    expect(laptop.names()).toEqual(["AAPL", "MSFT"]);
    await laptop.removeSeries("AAPL");
    expect(laptop.names()).toEqual(["MSFT"]);
    time++;
    await phone.refresh();
    expect(await closes(phone)).toEqual([]);
    expect(phone.names()).toEqual(["MSFT"]);
  });

  test("the names come from the folders, without reading any series", async () => {
    const laptop = await started("laptop");
    await laptop.add("AAPL", [{ at: "2026-12-21", close: 1 }]);
    await laptop.add("BRK.B", [{ at: "2026-12-21", close: 1 }]);
    const phone = await started("phone");
    expect(phone.names()).toEqual(["AAPL", "BRK.B"]);
    expect(phone.snapshot("AAPL")).toMatchObject({ loading: true });
  });

  test("a series removed on one device leaves the names of another that never read it (#60)", async () => {
    const laptop = await started("laptop");
    await laptop.add("AAPL", [{ at: "2026-12-21", close: 1 }]);
    await laptop.add("MSFT", [{ at: "2026-12-21", close: 1 }]);
    const phone = await started("phone");
    expect(phone.names()).toEqual(["AAPL", "MSFT"]);
    await laptop.removeSeries("AAPL");
    time++;
    await phone.refresh();
    expect(phone.names()).toEqual(["MSFT"]); // without reading AAPL
    expect(phone.snapshot("AAPL")).toMatchObject({ loading: true });
    // Adding to it again brings it back everywhere, and takes the mark away.
    await phone.add("AAPL", [{ at: "2026-12-22", close: 2 }]);
    expect(phone.names()).toEqual(["AAPL", "MSFT"]);
    expect(await fs.exists("prices/.removed/AAPL")).toBe(false);
    const tablet = await started("tablet");
    expect(tablet.names()).toEqual(["AAPL", "MSFT"]);
  });

  test("removed on one device while another added to it: the series comes back once the adding one checks", async () => {
    const laptop = await started("laptop");
    const phone = await started("phone");
    await laptop.add("AAPL", [{ at: "2026-12-21", close: 1 }]);
    time++;
    await phone.refresh();
    await phone.open("AAPL");
    // The phone adds a newer point before it has seen the laptop's removal (not synced yet).
    await laptop.removeSeries("AAPL");
    expect(await fs.exists("prices/.removed/AAPL")).toBe(true);
    time++;
    await phone.add("AAPL", [{ at: "2026-12-22", close: 2 }]); // its list of marks is from before: the mark stays
    time++;
    await phone.refresh(); // sees the mark and that AAPL still has a point: takes the mark away
    expect(await fs.exists("prices/.removed/AAPL")).toBe(false);
    const tablet = await started("tablet");
    expect(tablet.names()).toEqual(["AAPL"]);
  });

  test("when most of this device's lines are replaced ones, its file is rewritten without them", async () => {
    const laptop = await started("laptop");
    for (let round = 0; round < 10; round++) await laptop.add("AAPL", [{ at: "2026-12-21", close: round }, { at: "2026-12-22", close: round }]);
    const lines = (await fs.readText("prices/AAPL/devices/laptop.jsonl")).trim().split("\n");
    expect(lines.length).toBeLessThan(20);
    expect(await closes(laptop)).toEqual(["2026-12-21:9", "2026-12-22:9"]);
    expect(await closes(await started("phone"))).toEqual(["2026-12-21:9", "2026-12-22:9"]);
  });

  test("broken lines and points that don't match the schema are problems, the rest still loads", async () => {
    await fs.writeText(
      "prices/AAPL/devices/old.jsonl",
      '{"at":"2026-12-21","close":1,"stamp":"000000000000001000-000000-old"}\n{"at":"2026-12-22","close":"oops","stamp":"000000000000001000-000000-old"}\n{"at":"2026-12-2',
    );
    const store = await (await started("laptop")).open("AAPL");
    expect(store.snapshot().points).toEqual([{ at: "2026-12-21", close: 1 }]);
    expect(store.snapshot().problems.map((problem) => problem.reason)).toEqual([
      "1 line could not be read",
      expect.stringMatching(/^point "2026-12-22": close/),
    ]);
  });

  test("a point that doesn't match the schema, or a bad series name, is refused", async () => {
    const laptop = await started("laptop");
    await expect(laptop.add("AAPL", [{ at: "2026-12-21", close: "x" as never }])).rejects.toThrow(/close/);
    await expect(laptop.add("../evil", [{ at: "2026-12-21", close: 1 }])).rejects.toThrow('Not a valid series name: "../evil"');
    expect(await closes(laptop)).toEqual([]);
  });

  test("a schema can't use koi-core's field names, and the key must be a field", () => {
    expect(() => series(z.object({ at: z.string(), stamp: z.string() }), { key: "at" })).toThrow('can\'t be called "stamp"');
    expect(() => series(z.object({ at: z.string() }), { key: "when" as never })).toThrow('"when" is not a field');
  });
});
