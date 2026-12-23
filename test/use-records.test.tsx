// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveRecords, RecordCollection, useLiveRecords } from "../src/internals";

const taskSchema = z.object({ title: z.string(), done: z.boolean() });
type Task = z.infer<typeof taskSchema>;

describe("useLiveRecords", () => {
  let time: number;
  let fs: InMemoryFileSystem;
  let live: LiveRecords<Task>;

  afterEach(() => live.stop());

  beforeEach(async () => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time);
    live = new LiveRecords(new RecordCollection(fs, "tasks", taskSchema, { deviceId: "laptop" }));
    await live.start();
  });

  test("gives the records that are loaded", async () => {
    const id = await live.create({ title: "first", done: false });
    const { result } = renderHook(() => useLiveRecords(live));
    expect(result.current.records).toEqual([{ id, title: "first", done: false }]);
  });

  test("re-renders when another device's file changes", async () => {
    const { result } = renderHook(() => useLiveRecords(live));
    expect(result.current.records).toEqual([]);
    time += 1000;
    const phone = new RecordCollection(fs, "tasks", taskSchema, { deviceId: "phone" });
    await phone.load();
    await phone.create({ title: "from sync", done: false });
    await act(() => live.refresh());
    expect(result.current.records.map((record) => record.title)).toEqual(["from sync"]);
  });

  test("create, update and remove change what the component sees", async () => {
    const { result } = renderHook(() => useLiveRecords(live));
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
    await fs.writeText("tasks/devices/bad.json", "{ nope");
    await act(() => live.refresh());
    const { result } = renderHook(() => useLiveRecords(live));
    expect(result.current.problems).toEqual([{ file: "tasks/devices/bad.json", reason: "not valid JSON" }]);
  });

  test("does not re-render when nothing changed", async () => {
    let renders = 0;
    renderHook(() => {
      renders++;
      return useLiveRecords(live);
    });
    const before = renders;
    await act(() => live.refresh());
    expect(renders).toBe(before);
  });
});
