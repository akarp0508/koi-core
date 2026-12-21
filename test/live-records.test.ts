import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveRecords, RecordCollection } from "../src/index";

const taskSchema = z.object({ title: z.string(), done: z.boolean() });
type Task = z.infer<typeof taskSchema>;
const INTERVAL = 3000;

describe("LiveRecords", () => {
  let time: number;
  let fs: InMemoryFileSystem;
  let live: LiveRecords<Task>;
  let notified: number;

  // Pretends the app was closed for a moment: someone else changes a file, then a poll happens.
  async function outsideWrite(path: string, text: string) {
    time += 1000; // a different modified time, as a real edit would have
    await fs.writeText(path, text);
  }
  const poll = () => vi.advanceTimersByTimeAsync(INTERVAL);
  const titles = () => live.getSnapshot().records.map((record) => record.title);

  beforeEach(() => {
    vi.useFakeTimers();
    time = 1000;
    fs = new InMemoryFileSystem(() => time);
    live = new LiveRecords(new RecordCollection(fs, "tasks", taskSchema), { intervalMs: INTERVAL });
    notified = 0;
    live.subscribe(() => notified++);
  });

  afterEach(() => {
    live.stop();
    vi.useRealTimers();
  });

  test("start loads the records that are already there", async () => {
    await outsideWrite("tasks/a.json", JSON.stringify({ title: "first", done: false }));
    await live.start();
    expect(titles()).toEqual(["first"]);
    expect(notified).toBe(1);
  });

  test("an edit from outside shows up after the next poll", async () => {
    await outsideWrite("tasks/a.json", JSON.stringify({ title: "old", done: false }));
    await live.start();
    await outsideWrite("tasks/a.json", JSON.stringify({ title: "new", done: false }));
    expect(titles()).toEqual(["old"]); // not noticed yet
    await poll();
    expect(titles()).toEqual(["new"]);
    expect(notified).toBe(2);
  });

  test("files added and deleted from outside are noticed", async () => {
    await live.start();
    await outsideWrite("tasks/a.json", JSON.stringify({ title: "added", done: false }));
    await poll();
    expect(titles()).toEqual(["added"]);
    await fs.remove("tasks/a.json");
    await poll();
    expect(titles()).toEqual([]);
  });

  test("a file that breaks is reported, and drops out of the problems when fixed", async () => {
    await outsideWrite("tasks/a.json", JSON.stringify({ title: "ok", done: false }));
    await live.start();
    await outsideWrite("tasks/a.json", "{ broken");
    await poll();
    expect(titles()).toEqual([]);
    expect(live.getSnapshot().problems).toEqual([{ file: "tasks/a.json", reason: "not valid JSON" }]);
    await outsideWrite("tasks/a.json", JSON.stringify({ title: "fixed", done: false }));
    await poll();
    expect(titles()).toEqual(["fixed"]);
    expect(live.getSnapshot().problems).toEqual([]);
  });

  test("with no change, the snapshot is the same object and nobody is notified", async () => {
    await outsideWrite("tasks/a.json", JSON.stringify({ title: "a", done: false }));
    await live.start();
    const before = live.getSnapshot();
    await poll();
    await poll();
    expect(live.getSnapshot()).toBe(before);
    expect(notified).toBe(1);
  });

  test("create, update and remove show up at once, without waiting for a poll", async () => {
    await live.start();
    const id = await live.create({ title: "Buy milk", done: false });
    expect(live.getSnapshot().records).toEqual([{ id, title: "Buy milk", done: false }]);
    await live.update(id, { done: true }); // same instant as the create: the modified time doesn't change
    expect(live.getSnapshot().records[0].done).toBe(true);
    await live.remove(id);
    expect(live.getSnapshot().records).toEqual([]);
  });

  test("stop ends the polling", async () => {
    await live.start();
    live.stop();
    await outsideWrite("tasks/a.json", JSON.stringify({ title: "late", done: false }));
    await poll();
    expect(titles()).toEqual([]);
  });

  test("an unsubscribed listener is no longer called", async () => {
    const listener = vi.fn();
    const unsubscribe = live.subscribe(listener);
    unsubscribe();
    await live.start();
    await live.create({ title: "a", done: false });
    expect(listener).not.toHaveBeenCalled();
  });
});
