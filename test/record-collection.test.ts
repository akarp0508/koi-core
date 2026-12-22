import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, RecordCollection } from "../src/index";

const taskSchema = z.object({ title: z.string(), done: z.boolean() });
type Task = z.infer<typeof taskSchema>;

describe("RecordCollection", () => {
  let fs: InMemoryFileSystem;
  let tasks: RecordCollection<Task>;

  beforeEach(() => {
    fs = new InMemoryFileSystem();
    tasks = new RecordCollection(fs, "tasks", taskSchema);
  });

  test("create saves one JSON file named after the id, and leaves no temp file", async () => {
    const id = await tasks.create({ title: "Buy milk", done: false });
    expect(JSON.parse(await fs.readText(`tasks/${id}.json`))).toEqual({ title: "Buy milk", done: false });
    expect((await fs.list("tasks")).map((entry) => entry.name)).toEqual([`${id}.json`]);
  });

  test("create gives each record its own id", async () => {
    const first = await tasks.create({ title: "a", done: false });
    const second = await tasks.create({ title: "a", done: false });
    expect(first).not.toBe(second);
  });

  test("create rejects fields that do not match the schema", async () => {
    await expect(tasks.create({ title: 5 } as unknown as Task)).rejects.toThrow("title");
    expect((await tasks.list()).records).toEqual([]);
  });

  test("get returns the record with its id, or undefined", async () => {
    const id = await tasks.create({ title: "Buy milk", done: false });
    expect(await tasks.get(id)).toEqual({ id, title: "Buy milk", done: false });
    expect(await tasks.get("missing")).toBeUndefined();
  });

  test("list returns all records, and is empty before anything is saved", async () => {
    expect(await tasks.list()).toEqual({ records: [], problems: [] });
    const id = await tasks.create({ title: "a", done: true });
    expect((await tasks.list()).records).toEqual([{ id, title: "a", done: true }]);
  });

  test("list skips broken files and reports them", async () => {
    const id = await tasks.create({ title: "good", done: false });
    await fs.writeText("tasks/bad-json.json", "{ not json");
    await fs.writeText("tasks/no-title.json", JSON.stringify({ done: false }));
    const { records, problems } = await tasks.list();
    expect(records).toEqual([{ id, title: "good", done: false }]);
    expect(problems).toHaveLength(2);
    expect(problems).toContainEqual({ file: "tasks/bad-json.json", reason: "not valid JSON" });
    expect(problems.find((problem) => problem.file === "tasks/no-title.json")?.reason).toContain("title");
  });

  test("list ignores leftover temp files and folders", async () => {
    await fs.writeText("tasks/abc.json.tmp", "half");
    await fs.makeFolder("tasks/sub");
    expect(await tasks.list()).toEqual({ records: [], problems: [] });
  });

  test("update changes only the given fields", async () => {
    const id = await tasks.create({ title: "Buy milk", done: false });
    await tasks.update(id, { done: true });
    expect(await tasks.get(id)).toEqual({ id, title: "Buy milk", done: true });
  });

  test("update of a missing record throws", async () => {
    await expect(tasks.update("missing", { done: true })).rejects.toThrow("Not found");
  });

  test("update with an invalid value throws and leaves the file unchanged", async () => {
    const id = await tasks.create({ title: "Buy milk", done: false });
    await expect(tasks.update(id, { done: "yes" } as unknown as Partial<Task>)).rejects.toThrow("done");
    expect(await tasks.get(id)).toEqual({ id, title: "Buy milk", done: false });
  });

  test("remove deletes the record", async () => {
    const id = await tasks.create({ title: "a", done: false });
    await tasks.remove(id);
    expect(await tasks.get(id)).toBeUndefined();
  });

  test("two updates at once to different fields both survive", async () => {
    const id = await tasks.create({ title: "Buy milk", done: false });
    await Promise.all([tasks.update(id, { done: true }), tasks.update(id, { title: "Buy oat milk" })]);
    expect(await tasks.get(id)).toEqual({ id, title: "Buy oat milk", done: true });
  });

  test("many updates at once all apply and leave no temp file", async () => {
    const id = await tasks.create({ title: "0", done: false });
    await Promise.all(Array.from({ length: 10 }, (_, i) => tasks.update(id, { title: String(i + 1) })));
    expect((await tasks.get(id))?.title).toBe("10"); // the last one asked for wins
    expect((await fs.list("tasks")).map((entry) => entry.name)).toEqual([`${id}.json`]);
  });
});
