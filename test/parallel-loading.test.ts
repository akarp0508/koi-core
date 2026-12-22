import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveRecords, RecordCollection } from "../src/index";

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

describe("loading several files at once", () => {
  let fs: SlowReads;
  beforeEach(async () => {
    fs = new SlowReads();
    for (let i = 0; i < 40; i++) await fs.writeText(`items/${i}.json`, JSON.stringify({ n: i }));
  });

  test("RecordCollection.list reads up to 8 at once by default and returns every record", async () => {
    const { records, problems } = await new RecordCollection(fs, "items", schema).list();
    expect(records).toHaveLength(40);
    expect(problems).toEqual([]);
    expect(fs.most).toBe(8);
  });

  test("the number at once can be changed", async () => {
    await new RecordCollection(fs, "items", schema, { readAtOnce: 3 }).list();
    expect(fs.most).toBe(3);
  });

  test("LiveRecords loads the first time several files at once, and notifies once", async () => {
    const live = new LiveRecords(new RecordCollection(fs, "items", schema), { readAtOnce: 5 });
    let notified = 0;
    live.subscribe(() => notified++);
    await live.start();
    live.stop();
    expect(live.getSnapshot().records).toHaveLength(40);
    expect(fs.most).toBe(5);
    expect(notified).toBe(1);
  });
});
