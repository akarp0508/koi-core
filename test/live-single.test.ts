import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveRecords, LiveSingle, RecordCollection } from "../src/internals";

const schema = z.object({ name: z.string().default("My board"), size: z.number().default(3) });
type Board = z.infer<typeof schema>;

describe("LiveSingle", () => {
  let time: number;
  let fs: InMemoryFileSystem;
  const singleFor = (deviceId: string) =>
    new LiveSingle(new LiveRecords(new RecordCollection<Board>(fs, "board", schema, { deviceId })), schema);
  let single: LiveSingle<Board>;

  beforeEach(async () => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time++);
    single = singleFor("laptop");
    await single.start();
  });

  afterEach(() => single.stop());

  test("gives the defaults and writes nothing before the first change", async () => {
    expect(single.getSnapshot()).toEqual({ value: { name: "My board", size: 3 }, problem: undefined });
    expect(await fs.exists("board")).toBe(false);
  });

  test("update changes only the given fields and saves per device", async () => {
    await single.update({ size: 5 });
    expect(single.getSnapshot().value).toEqual({ name: "My board", size: 5 });
    expect((await fs.list("board/devices")).map((entry) => entry.name)).toEqual(["laptop.json"]);
  });

  test("changes on two devices are merged field by field", async () => {
    const phone = singleFor("phone");
    await phone.start();
    await phone.update({ name: "Work" });
    await single.update({ size: 7 });
    await single.refresh();
    await phone.refresh();
    expect(single.getSnapshot().value).toEqual({ name: "Work", size: 7 });
    expect(phone.getSnapshot().value).toEqual({ name: "Work", size: 7 });
    phone.stop();
  });

  test("the snapshot is the same object until something changes", async () => {
    const before = single.getSnapshot();
    await single.refresh();
    expect(single.getSnapshot()).toBe(before);
    await single.update({ size: 4 });
    expect(single.getSnapshot()).not.toBe(before);
  });

  test("an invalid update throws and changes nothing", async () => {
    await expect(single.update({ size: "big" } as never)).rejects.toThrow("size");
    expect(single.getSnapshot().value.size).toBe(3);
  });

  test("a broken device file is reported as a problem", async () => {
    await fs.writeText("board/devices/phone.json", "{ nope");
    await single.refresh();
    expect(single.getSnapshot().problem).toBe("board/devices/phone.json: not valid JSON");
    expect(single.getSnapshot().value.name).toBe("My board");
  });

  test("a schema that cannot produce defaults is rejected", () => {
    const strict = z.object({ name: z.string() });
    expect(() => new LiveSingle(new LiveRecords(new RecordCollection(fs, "x", strict, { deviceId: "a" })), strict)).toThrow(
      "must accept {}",
    );
  });
});
