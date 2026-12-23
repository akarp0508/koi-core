import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { HybridClock, InMemoryFileSystem, LiveRecords, RecordCollection } from "../src/internals";

const columnSchema = z.object({ title: z.string() });
type Column = z.infer<typeof columnSchema>;
const seeds: Record<string, Column> = { todo: { title: "To do" }, done: { title: "Done" } };

/** Seed data: starting records with fixed ids. Devices share one in-memory folder, as if synced. */
describe("seed", () => {
  let fs: InMemoryFileSystem;
  let time: number;

  const device = (deviceId: string) =>
    new RecordCollection(fs, "columns", columnSchema, { deviceId, clock: new HybridClock(deviceId, () => time) });
  const started = async (deviceId: string, seed = seeds) => {
    const collection = device(deviceId);
    await collection.load();
    await collection.seed(seed);
    return collection;
  };
  const titles = (collection: RecordCollection<Column>) =>
    collection.snapshot().records.map((record) => `${record.id}:${record.title}`).sort();

  beforeEach(() => {
    fs = new InMemoryFileSystem();
    time = 1000;
  });

  test("two copies of one device seeding at once (React's double start in development) both succeed", async () => {
    // Each save writes a temp file, then renames it. With one shared temp name, one copy's rename could
    // move the other's temp file away, and its own rename then failed.
    const tempFiles: string[] = [];
    const write = fs.writeText.bind(fs);
    fs.writeText = (path, text) => {
      if (path.endsWith(".tmp")) tempFiles.push(path);
      return write(path, text);
    };
    const first = device("laptop");
    const second = device("laptop");
    await Promise.all([first.load(), second.load()]);
    await Promise.all([first.seed(seeds), second.seed(seeds)]);
    expect(new Set(tempFiles).size).toBe(2);
    expect(titles(await started("phone"))).toEqual(["done:Done", "todo:To do"]);
    expect((await fs.list("columns/devices")).map((entry) => entry.name)).toEqual(["laptop.json"]);
  });

  test("creates the seeds with their fixed ids and saves them", async () => {
    const laptop = await started("laptop");
    expect(titles(laptop)).toEqual(["done:Done", "todo:To do"]);
    expect(laptop.hasUnsavedChanges).toBe(false);
    expect(titles(await started("laptop"))).toEqual(["done:Done", "todo:To do"]);
  });

  test("two devices that seed before syncing get the same records, not doubles", async () => {
    await started("laptop");
    await started("phone");
    expect(titles(await started("laptop"))).toEqual(["done:Done", "todo:To do"]);
  });

  test("a deleted seed stays deleted, on this device and on one that seeded before the delete reached it", async () => {
    const phone = await started("phone"); // seeded, then offline
    const laptop = await started("laptop");
    time = 2000;
    await laptop.remove("todo");
    expect(titles(await started("laptop"))).toEqual(["done:Done"]);
    await phone.load(); // the delete arrives
    expect(titles(phone)).toEqual(["done:Done"]);
    expect(titles(await started("tablet"))).toEqual(["done:Done"]); // a new device doesn't bring it back
  });

  test("a real edit beats the seed of a device that hadn't seen it", async () => {
    const phone = device("phone");
    await phone.load(); // the phone starts before anything has synced
    const laptop = await started("laptop");
    time = 2000;
    await laptop.update("todo", { title: "Backlog" });
    await phone.seed(seeds); // writes "To do" without having seen the edit
    expect(titles(await started("phone"))).toContain("todo:Backlog");
  });

  test("a later version's new seed is added, an existing record is left alone", async () => {
    const laptop = await started("laptop");
    time = 2000;
    await laptop.update("todo", { title: "Backlog" });
    const later = await started("laptop", { ...seeds, doing: { title: "Doing" } });
    expect(titles(later)).toEqual(["doing:Doing", "done:Done", "todo:Backlog"]);
  });

  test("devices with different seed values settle on the same one", async () => {
    const phone = device("phone");
    await phone.load(); // both start before anything has synced
    await started("laptop", { todo: { title: "To do" } });
    await phone.seed({ todo: { title: "Backlog" } });
    expect(titles(await started("laptop", {}))).toEqual(["todo:Backlog"]);
    expect(titles(await started("phone", {}))).toEqual(["todo:Backlog"]);
  });

  test("a seed that doesn't match the schema names its id", async () => {
    const laptop = device("laptop");
    await laptop.load();
    await expect(laptop.seed({ broken: { title: 3 } as unknown as Column })).rejects.toThrow(/Seed "broken"/);
  });

  test("LiveRecords seeds at start", async () => {
    const live = new LiveRecords(device("laptop"), { seed: seeds });
    await live.start();
    expect(live.getSnapshot().records.map((record) => record.id).sort()).toEqual(["done", "todo"]);
    live.stop();
  });
});
