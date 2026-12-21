// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveRecords, RecordCollection, useRecords } from "../src/index";

const taskSchema = z.object({ title: z.string(), done: z.boolean() });
type Task = z.infer<typeof taskSchema>;

describe("useRecords", () => {
  let time: number;
  let fs: InMemoryFileSystem;
  let live: LiveRecords<Task>;

  beforeEach(async () => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time);
    live = new LiveRecords(new RecordCollection(fs, "tasks", taskSchema));
    await live.start();
  });

  test("gives the records that are loaded", async () => {
    const id = await live.create({ title: "first", done: false });
    const { result } = renderHook(() => useRecords(live));
    expect(result.current.records).toEqual([{ id, title: "first", done: false }]);
  });

  test("re-renders when a file changes from outside", async () => {
    const { result } = renderHook(() => useRecords(live));
    expect(result.current.records).toEqual([]);
    time += 1000;
    await fs.writeText("tasks/a.json", JSON.stringify({ title: "from sync", done: false }));
    await act(() => live.refresh());
    expect(result.current.records.map((record) => record.title)).toEqual(["from sync"]);
  });

  test("create, update and remove change what the component sees", async () => {
    const { result } = renderHook(() => useRecords(live));
    let id = "";
    await act(async () => {
      id = await result.current.create({ title: "Buy milk", done: false });
    });
    expect(result.current.records).toEqual([{ id, title: "Buy milk", done: false }]);
    await act(() => result.current.update(id, { done: true }));
    expect(result.current.records[0].done).toBe(true);
    await act(() => result.current.remove(id));
    expect(result.current.records).toEqual([]);
  });

  test("reports broken files as problems", async () => {
    await fs.writeText("tasks/bad.json", "{ nope");
    await act(() => live.refresh());
    const { result } = renderHook(() => useRecords(live));
    expect(result.current.problems).toEqual([{ file: "tasks/bad.json", reason: "not valid JSON" }]);
  });

  test("does not re-render when nothing changed", async () => {
    let renders = 0;
    renderHook(() => {
      renders++;
      return useRecords(live);
    });
    const before = renders;
    await act(() => live.refresh());
    expect(renders).toBe(before);
  });
});
