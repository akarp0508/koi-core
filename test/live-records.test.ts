import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveRecords, RecordCollection } from "../src/internals";

const taskSchema = z.object({ title: z.string(), done: z.boolean() });
type Task = z.infer<typeof taskSchema>;

describe("LiveRecords", () => {
  let time: number;
  let fs: InMemoryFileSystem;
  let live: LiveRecords<Task>;
  // Another device writing into the same folder, as if its file had just been synced.
  let phone: RecordCollection<Task>;

  const titles = () => live.getSnapshot().records.map((record) => record.title).sort();

  beforeEach(async () => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time++); // every write gets a new modified time
    phone = new RecordCollection(fs, "tasks", taskSchema, { deviceId: "phone" });
    await phone.load();
    live = new LiveRecords(new RecordCollection(fs, "tasks", taskSchema, { deviceId: "laptop" }), { writeBackMs: 100 });
  });

  afterEach(() => {
    live.stop();
    vi.useRealTimers();
  });

  test("start loads the records that are already there", async () => {
    await phone.create({ title: "existing", done: false });
    await live.start();
    expect(titles()).toEqual(["existing"]);
  });

  test("create, update and remove show up at once, without waiting for the disk", async () => {
    await live.start();
    const saving = live.create({ title: "new", done: false });
    expect(titles()).toEqual(["new"]);
    const id = await saving;
    const updating = live.update(id, { done: true });
    expect(live.getSnapshot().records[0].done).toBe(true);
    await updating;
    await live.remove(id);
    expect(titles()).toEqual([]);
  });

  test("a change from another device shows up after the next check", async () => {
    await live.start();
    const id = await phone.create({ title: "from phone", done: false });
    await live.refresh();
    expect(titles()).toEqual(["from phone"]);
    await phone.update(id, { title: "renamed on phone" });
    await live.refresh();
    expect(titles()).toEqual(["renamed on phone"]);
  });

  test("with no change, the snapshot is the same object and nobody is notified", async () => {
    await phone.create({ title: "a", done: false });
    await live.start();
    const before = live.getSnapshot();
    let notified = 0;
    live.subscribe(() => notified++);
    await live.refresh();
    expect(live.getSnapshot()).toBe(before);
    expect(notified).toBe(0);
  });

  test("an unsubscribed listener is no longer called", async () => {
    await live.start();
    let notified = 0;
    const unsubscribe = live.subscribe(() => notified++);
    unsubscribe();
    await live.create({ title: "a", done: false });
    expect(notified).toBe(0);
  });

  test("changes from another device are written into this device's file a little later", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await live.start();
    await phone.create({ title: "from phone", done: false });
    await live.refresh();
    expect(await fs.exists("tasks/devices/laptop.json")).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    const own = await fs.readText("tasks/devices/laptop.json");
    expect(own).toContain("from phone");
  });

  test("a retired device's file can go: its records stay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await phone.create({ title: "kept", done: false });
    await live.start();
    await vi.advanceTimersByTimeAsync(150); // written into the laptop's own file
    await fs.remove("tasks/devices/phone.json");
    await live.refresh();
    expect(titles()).toEqual(["kept"]);
  });

  test("a broken device file is reported, and drops out of the problems when fixed or gone", async () => {
    await live.start();
    await fs.writeText("tasks/devices/tablet.json", "{ nope");
    await live.refresh();
    expect(live.getSnapshot().problems).toEqual([{ file: "tasks/devices/tablet.json", reason: "not valid JSON" }]);
    await fs.remove("tasks/devices/tablet.json");
    await live.refresh();
    expect(live.getSnapshot().problems).toEqual([]);
  });

  test("polling notices changes on its own, and stop ends it", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const polled = new LiveRecords(new RecordCollection(fs, "tasks", taskSchema, { deviceId: "laptop" }), { intervalMs: 1000 });
    await polled.start();
    await phone.create({ title: "polled", done: false });
    await vi.advanceTimersByTimeAsync(1100);
    expect(polled.getSnapshot().records.map((record) => record.title)).toEqual(["polled"]);
    polled.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});
