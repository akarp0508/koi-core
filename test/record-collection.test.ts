import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { HybridClock, InMemoryFileSystem, RecordCollection } from "../src/internals";

const taskSchema = z.object({ title: z.string(), done: z.boolean().default(false) });

/**
 * Two devices sharing one folder. The shared in-memory file system stands in for a sync tool
 * that has already copied every file; each device has its own clock, set by hand.
 */
describe("RecordCollection", () => {
  let fs: InMemoryFileSystem;
  let laptopTime: number;
  let phoneTime: number;

  const laptop = () =>
    new RecordCollection(fs, "tasks", taskSchema, { deviceId: "laptop", clock: new HybridClock("laptop", () => laptopTime) });
  const phone = () =>
    new RecordCollection(fs, "tasks", taskSchema, { deviceId: "phone", clock: new HybridClock("phone", () => phoneTime) });
  const loaded = async (make: () => RecordCollection<z.infer<typeof taskSchema>>) => {
    const collection = make();
    await collection.load();
    return collection;
  };

  beforeEach(() => {
    fs = new InMemoryFileSystem();
    laptopTime = 1000;
    phoneTime = 1000;
  });

  test("create saves into this device's own file and nothing else", async () => {
    const tasks = await loaded(laptop);
    const id = await tasks.create({ title: "Buy milk", done: false });
    expect(tasks.get(id)).toEqual({ id, title: "Buy milk", done: false });
    expect((await fs.list("tasks/devices")).map((entry) => entry.name)).toEqual(["laptop.json"]);
  });

  test("the file holds one record per line, and a reload gives the same records", async () => {
    const tasks = await loaded(laptop);
    const a = await tasks.create({ title: "a", done: false });
    await tasks.create({ title: "b", done: true });
    const text = await fs.readText("tasks/devices/laptop.json");
    expect(text.split("\n")).toHaveLength(5); // head, two records, end, final newline
    const again = await loaded(laptop);
    expect(again.snapshot().records.map((record) => record.title).sort()).toEqual(["a", "b"]);
    expect(again.get(a)?.title).toBe("a");
  });

  test("another device's records are merged in, and copied into this device's file on save", async () => {
    const phoneTasks = await loaded(phone);
    const id = await phoneTasks.create({ title: "From phone", done: false });
    const laptopTasks = await loaded(laptop);
    expect(laptopTasks.get(id)?.title).toBe("From phone");
    expect(laptopTasks.hasUnsavedChanges).toBe(true);
    await laptopTasks.save();
    await fs.remove("tasks/devices/phone.json"); // the phone is retired
    expect((await loaded(laptop)).get(id)?.title).toBe("From phone");
  });

  test("changes to different fields on two devices both survive", async () => {
    const phoneTasks = await loaded(phone);
    const id = await phoneTasks.create({ title: "Buy milk", done: false });
    const laptopTasks = await loaded(laptop);
    await laptopTasks.save();

    // Offline: the phone renames, the laptop ticks it off.
    phoneTime = 2000;
    await phoneTasks.update(id, { title: "Buy oat milk" });
    laptopTime = 2000;
    await laptopTasks.update(id, { done: true });

    expect(await laptopTasks.absorb("phone.json")).toBe(true);
    expect(await phoneTasks.absorb("laptop.json")).toBe(true);
    expect(laptopTasks.get(id)).toEqual({ id, title: "Buy oat milk", done: true });
    expect(phoneTasks.get(id)).toEqual({ id, title: "Buy oat milk", done: true });
  });

  test("for the same field the later change wins, on both devices", async () => {
    const phoneTasks = await loaded(phone);
    const id = await phoneTasks.create({ title: "first", done: false });
    const laptopTasks = await loaded(laptop);
    laptopTime = 2000;
    await laptopTasks.update(id, { title: "laptop" });
    phoneTime = 3000;
    await phoneTasks.update(id, { title: "phone" });
    await laptopTasks.absorb("phone.json");
    await phoneTasks.absorb("laptop.json");
    expect(laptopTasks.get(id)?.title).toBe("phone");
    expect(phoneTasks.get(id)?.title).toBe("phone");
  });

  test("after reading a device whose clock is ahead, a new change still wins", async () => {
    phoneTime = 9_000_000; // the phone's clock is far ahead
    const phoneTasks = await loaded(phone);
    const id = await phoneTasks.create({ title: "phone", done: false });
    const laptopTasks = await loaded(laptop);
    await laptopTasks.update(id, { title: "laptop, later" });
    await phoneTasks.absorb("laptop.json");
    expect(phoneTasks.get(id)?.title).toBe("laptop, later");
  });

  test("a delete reaches the other device", async () => {
    const phoneTasks = await loaded(phone);
    const id = await phoneTasks.create({ title: "gone soon", done: false });
    const laptopTasks = await loaded(laptop);
    laptopTime = 2000;
    await laptopTasks.remove(id);
    expect(laptopTasks.get(id)).toBeUndefined();
    await phoneTasks.absorb("laptop.json");
    expect(phoneTasks.get(id)).toBeUndefined();
    expect(phoneTasks.snapshot().records).toEqual([]);
  });

  test("an edit made after a delete on another device brings the record back", async () => {
    const phoneTasks = await loaded(phone);
    const id = await phoneTasks.create({ title: "Buy milk", done: false });
    const laptopTasks = await loaded(laptop);
    laptopTime = 2000;
    await laptopTasks.remove(id);
    phoneTime = 3000; // offline, later than the delete
    await phoneTasks.update(id, { title: "Buy oat milk" });
    await laptopTasks.absorb("phone.json");
    expect(laptopTasks.get(id)).toEqual({ id, title: "Buy oat milk", done: false });
  });

  test("an edit made before a delete does not bring it back", async () => {
    const phoneTasks = await loaded(phone);
    const id = await phoneTasks.create({ title: "Buy milk", done: false });
    const laptopTasks = await loaded(laptop);
    phoneTime = 2000;
    await phoneTasks.update(id, { title: "Buy oat milk" });
    laptopTime = 3000;
    await laptopTasks.remove(id);
    await laptopTasks.absorb("phone.json");
    expect(laptopTasks.get(id)).toBeUndefined();
  });

  test("update changes only the given fields and checks the schema", async () => {
    const tasks = await loaded(laptop);
    const id = await tasks.create({ title: "a", done: false });
    await tasks.update(id, { done: true });
    expect(tasks.get(id)).toEqual({ id, title: "a", done: true });
    await expect(tasks.update(id, { title: 5 } as never)).rejects.toThrow("title");
    expect(tasks.get(id)?.title).toBe("a");
    await expect(tasks.update("missing", { done: true })).rejects.toThrow("No record");
  });

  test("create fills in the schema's defaults and rejects invalid fields", async () => {
    const tasks = await loaded(laptop);
    const id = await tasks.create({ title: "a" } as never);
    expect(tasks.get(id)?.done).toBe(false);
    await expect(tasks.create({} as never)).rejects.toThrow("title");
  });

  test("two changes right after each other are both kept, with one write", async () => {
    const tasks = await loaded(laptop);
    let writes = 0;
    const write = fs.writeText.bind(fs);
    fs.writeText = (path, text) => {
      writes++;
      return write(path, text);
    };
    await Promise.all([tasks.create({ title: "a", done: false }), tasks.create({ title: "b", done: false })]);
    expect(tasks.snapshot().records).toHaveLength(2);
    expect(writes).toBe(1);
  });

  test("changing records before load() is refused", async () => {
    await expect(laptop().create({ title: "a", done: false })).rejects.toThrow("load()");
  });

  test("a broken device file is reported and the rest still loads", async () => {
    const phoneTasks = await loaded(phone);
    await phoneTasks.create({ title: "ok", done: false });
    await fs.writeText("tasks/devices/tablet.json", "{ nope");
    const tasks = await loaded(laptop);
    const { records, problems } = tasks.snapshot();
    expect(records.map((record) => record.title)).toEqual(["ok"]);
    expect(problems).toEqual([{ file: "tasks/devices/tablet.json", reason: "not valid JSON" }]);
  });

  test("a device file from a newer version is reported, not read", async () => {
    await fs.writeText("tasks/devices/tablet.json", JSON.stringify({ format: 99, records: {} }));
    const { problems } = (await loaded(laptop)).snapshot();
    expect(problems[0].reason).toContain("newer version");
  });

  test("a record that doesn't match the schema is reported by id", async () => {
    const other = new RecordCollection(fs, "tasks", z.object({ title: z.number() }), { deviceId: "old-app" });
    await other.load();
    const id = await other.create({ title: 5 });
    const { records, problems } = (await loaded(laptop)).snapshot();
    expect(records).toEqual([]);
    expect(problems).toEqual([{ id, reason: expect.stringContaining("title") }]);
  });

  test("leftover temp files are ignored", async () => {
    await fs.writeText("tasks/devices/phone.json.tmp", "half");
    expect((await loaded(laptop)).snapshot()).toEqual({ records: [], problems: [] });
  });

  test("put creates a record with a fixed id, then changes it", async () => {
    const tasks = await loaded(laptop);
    await tasks.put("value", { title: "fixed" });
    await tasks.put("value", { done: true });
    expect(tasks.get("value")).toEqual({ id: "value", title: "fixed", done: true });
  });
});
