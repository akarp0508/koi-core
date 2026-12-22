import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, LiveSingle } from "../src/index";

const boardSchema = z.object({ name: z.string().default("My board"), columnIds: z.array(z.string()).default([]) });
const INTERVAL = 3000;

describe("LiveSingle", () => {
  let time: number;
  let fs: InMemoryFileSystem;
  let live: LiveSingle<z.infer<typeof boardSchema>>;
  let notified: number;

  async function outsideWrite(text: string) {
    time += 1000; // a different modified time, as a real edit would have
    await fs.writeText("koiban/board.json", text);
  }
  const poll = () => vi.advanceTimersByTimeAsync(INTERVAL);

  beforeEach(() => {
    vi.useFakeTimers();
    time = 1000;
    fs = new InMemoryFileSystem(() => time);
    live = new LiveSingle(fs, boardSchema, "koiban/board.json", { intervalMs: INTERVAL });
    notified = 0;
    live.subscribe(() => notified++);
  });

  afterEach(() => {
    live.stop();
    vi.useRealTimers();
  });

  test("before start it gives the defaults", () => {
    expect(live.getSnapshot()).toEqual({ value: { name: "My board", columnIds: [] }, problem: undefined });
  });

  test("with no file, start gives the defaults and writes nothing", async () => {
    await live.start();
    expect(live.getSnapshot().value).toEqual({ name: "My board", columnIds: [] });
    expect(await fs.exists("koiban/board.json")).toBe(false);
  });

  test("start loads a saved value", async () => {
    await outsideWrite(JSON.stringify({ name: "Work", columnIds: ["a"] }));
    await live.start();
    expect(live.getSnapshot().value).toEqual({ name: "Work", columnIds: ["a"] });
  });

  test("an edit from outside shows up after the next poll", async () => {
    await outsideWrite(JSON.stringify({ name: "Old" }));
    await live.start();
    await outsideWrite(JSON.stringify({ name: "New" }));
    expect(live.getSnapshot().value.name).toBe("Old"); // not noticed yet
    await poll();
    expect(live.getSnapshot().value.name).toBe("New");
  });

  test("a file created from outside after start is noticed", async () => {
    await live.start();
    await outsideWrite(JSON.stringify({ name: "From sync" }));
    await poll();
    expect(live.getSnapshot().value.name).toBe("From sync");
  });

  test("a file deleted from outside goes back to the defaults", async () => {
    await outsideWrite(JSON.stringify({ name: "Work" }));
    await live.start();
    await fs.remove("koiban/board.json");
    await poll();
    expect(live.getSnapshot().value.name).toBe("My board");
  });

  test("a broken file gives the defaults and a problem, which goes away when it is fixed", async () => {
    await live.start();
    await outsideWrite("{ nope");
    await poll();
    expect(live.getSnapshot().problem).toContain("not valid JSON");
    await outsideWrite(JSON.stringify({ name: "Fixed" }));
    await poll();
    expect(live.getSnapshot()).toEqual({ value: { name: "Fixed", columnIds: [] }, problem: undefined });
  });

  test("with no change, the snapshot is the same object and nobody is notified", async () => {
    await outsideWrite(JSON.stringify({ name: "Work" }));
    await live.start();
    const before = live.getSnapshot();
    const count = notified;
    await poll();
    await poll();
    expect(live.getSnapshot()).toBe(before);
    expect(notified).toBe(count);
  });

  test("update shows at once and is saved, even twice in the same instant", async () => {
    await live.start();
    await live.update({ name: "One" });
    await live.update({ columnIds: ["a", "b"] }); // same instant: the modified time doesn't change
    expect(live.getSnapshot().value).toEqual({ name: "One", columnIds: ["a", "b"] });
    expect(JSON.parse(await fs.readText("koiban/board.json"))).toEqual({ name: "One", columnIds: ["a", "b"] });
  });

  test("two updates at once both survive", async () => {
    await live.start();
    await Promise.all([live.update({ name: "Both" }), live.update({ columnIds: ["x"] })]);
    expect(live.getSnapshot().value).toEqual({ name: "Both", columnIds: ["x"] });
  });

  test("an invalid update throws and changes nothing", async () => {
    await live.start();
    await expect(live.update({ name: 5 } as unknown as { name: string })).rejects.toThrow("name");
    expect(live.getSnapshot().value.name).toBe("My board");
  });

  test("update before start still works", async () => {
    await live.update({ name: "Early" });
    expect(live.getSnapshot().value.name).toBe("Early");
  });

  test("stop ends the polling, and an unsubscribed listener is not called", async () => {
    await live.start();
    live.stop();
    await outsideWrite(JSON.stringify({ name: "late" }));
    await poll();
    expect(live.getSnapshot().value.name).toBe("My board");
    const listener = vi.fn();
    live.subscribe(listener)();
    await live.update({ name: "x" });
    expect(listener).not.toHaveBeenCalled();
  });

  test("a schema that cannot produce defaults is rejected", () => {
    expect(() => new LiveSingle(fs, z.object({ name: z.string() }), "board.json")).toThrow("accept {}");
  });
});
