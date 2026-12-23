// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveRecords, LiveSingle, RecordCollection, useLiveSingle } from "../src/internals";

const schema = z.object({ name: z.string().default("My board") });

describe("useLiveSingle", () => {
  let time: number;
  let fs: InMemoryFileSystem;
  let live: LiveSingle<z.infer<typeof schema>>;
  let phone: LiveSingle<z.infer<typeof schema>>;

  beforeEach(async () => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time);
    const forDevice = (deviceId: string) => new RecordCollection(fs, "board", schema, { deviceId });
    live = new LiveSingle(new LiveRecords(forDevice("laptop")), schema);
    phone = new LiveSingle(new LiveRecords(forDevice("phone")), schema);
    await live.start();
    live.stop();
    await phone.start();
    phone.stop();
  });

  test("gives the value, and the defaults when nothing is saved", () => {
    const { result } = renderHook(() => useLiveSingle(live));
    expect(result.current.value).toEqual({ name: "My board" });
  });

  test("re-renders when another device changes it", async () => {
    const { result } = renderHook(() => useLiveSingle(live));
    time += 1000;
    await phone.update({ name: "From sync" });
    await act(() => live.refresh());
    expect(result.current.value.name).toBe("From sync");
  });

  test("update changes what the component sees", async () => {
    const { result } = renderHook(() => useLiveSingle(live));
    await act(() => result.current.update({ name: "Renamed" }));
    expect(result.current.value.name).toBe("Renamed");
  });

  test("does not re-render when nothing changed", async () => {
    let renders = 0;
    renderHook(() => {
      renders++;
      return useLiveSingle(live);
    });
    const before = renders;
    await act(() => live.refresh());
    expect(renders).toBe(before);
  });
});
