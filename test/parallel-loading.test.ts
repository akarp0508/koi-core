import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveRecords, RecordCollection } from "../src/internals";

const schema = z.object({ n: z.number() });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A file system whose reads take a moment, and that counts how many run at the same time. */
class SlowReads extends InMemoryFileSystem {
  active = 0;
  most = 0;
  async readText(path: string): Promise<string> {
    this.active++;
    this.most = Math.max(this.most, this.active);
    try {
      await pause(3);
      return await super.readText(path);
    } finally {
      this.active--;
    }
  }
}

describe("loading several device files at once", () => {
  let fs: SlowReads;
  beforeEach(async () => {
    fs = new SlowReads();
    // 20 devices with two records each.
    for (let i = 0; i < 20; i++) {
      const device = new RecordCollection(fs, "items", schema, { deviceId: `device-${i}` });
      await device.load();
      await device.create({ n: i });
      await device.create({ n: i + 100 });
    }
    fs.most = 0;
  });

  test("load reads up to 8 files at once by default and gives every record", async () => {
    const collection = new RecordCollection(fs, "items", schema, { deviceId: "me" });
    await collection.load();
    const { records, problems } = collection.snapshot();
    expect(records).toHaveLength(40);
    expect(problems).toEqual([]);
    expect(fs.most).toBe(8);
  });

  test("the number at once can be changed", async () => {
    await new RecordCollection(fs, "items", schema, { deviceId: "me", readAtOnce: 3 }).load();
    expect(fs.most).toBe(3);
  });

  test("LiveRecords notifies once for the first load", async () => {
    const live = new LiveRecords(new RecordCollection(fs, "items", schema, { deviceId: "me", readAtOnce: 5 }));
    let notified = 0;
    live.subscribe(() => notified++);
    await live.start();
    live.stop();
    expect(live.getSnapshot().records).toHaveLength(40);
    expect(fs.most).toBe(5);
    expect(notified).toBe(1);
  });
});
