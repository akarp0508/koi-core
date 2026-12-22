// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveSingle, useSingle } from "../src/index";

const schema = z.object({ name: z.string().default("My board") });

describe("useSingle", () => {
  let time: number;
  let fs: InMemoryFileSystem;
  let live: LiveSingle<z.infer<typeof schema>>;

  beforeEach(async () => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time);
    live = new LiveSingle(fs, schema, "board.json");
    await live.start();
    live.stop();
  });

  test("gives the value, and the defaults when nothing is saved", () => {
    const { result } = renderHook(() => useSingle(live));
    expect(result.current.value).toEqual({ name: "My board" });
  });

  test("re-renders when the file changes from outside", async () => {
    const { result } = renderHook(() => useSingle(live));
    time += 1000;
    await fs.writeText("board.json", JSON.stringify({ name: "From sync" }));
    await act(() => live.refresh());
    expect(result.current.value.name).toBe("From sync");
  });

  test("update changes what the component sees", async () => {
    const { result } = renderHook(() => useSingle(live));
    await act(() => result.current.update({ name: "Renamed" }));
    expect(result.current.value.name).toBe("Renamed");
  });

  test("does not re-render when nothing changed", async () => {
    let renders = 0;
    renderHook(() => {
      renders++;
      return useSingle(live);
    });
    const before = renders;
    await act(() => live.refresh());
    expect(renders).toBe(before);
  });
});
