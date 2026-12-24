import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import {
  ApprovalQueue, InMemoryFileSystem, LiveRecords, RecordCollection, buildToolBox, guardTools, records,
  type LiveCollections, type ToolBox,
} from "../src/internals";

describe("ApprovalQueue", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test("a request waits, shows up in the snapshot, and is approved by the answer", async () => {
    const queue = new ApprovalQueue();
    const seen: number[] = [];
    queue.subscribe(() => seen.push(queue.getSnapshot().length));
    const answer = queue.request("cards_delete", { id: "1" }, "Delete card");
    expect(queue.getSnapshot()).toEqual([{ id: 1, tool: "cards_delete", summary: "Delete card", input: { id: "1" } }]);
    queue.answer(1, true);
    expect(await answer).toEqual({ approved: true });
    expect(queue.getSnapshot()).toEqual([]);
    expect(seen).toEqual([1, 0]);
  });

  test("a rejection says so, and requests are kept oldest first", async () => {
    const queue = new ApprovalQueue();
    const first = queue.request("a", {}, undefined);
    queue.request("b", {}, undefined);
    expect(queue.getSnapshot().map((request) => request.tool)).toEqual(["a", "b"]);
    queue.answer(1, false);
    expect(await first).toEqual({ approved: false, reason: "rejected" });
    expect(queue.getSnapshot().map((request) => request.tool)).toEqual(["b"]);
  });

  test("an unanswered request fails after the timeout (5 minutes by default)", async () => {
    const queue = new ApprovalQueue();
    const answer = queue.request("a", {}, undefined);
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 - 1);
    expect(queue.getSnapshot()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await answer).toEqual({ approved: false, reason: "no answer" });
    expect(queue.getSnapshot()).toEqual([]);
  });

  test("cancelAll fails every waiting request", async () => {
    const queue = new ApprovalQueue();
    const first = queue.request("a", {}, undefined);
    const second = queue.request("b", {}, undefined);
    queue.cancelAll();
    expect(await first).toEqual({ approved: false, reason: "closed" });
    expect(await second).toEqual({ approved: false, reason: "closed" });
  });

  test("answering twice, or an unknown id, changes nothing", async () => {
    const queue = new ApprovalQueue();
    const answer = queue.request("a", {}, undefined);
    queue.answer(1, true);
    queue.answer(1, false);
    queue.answer(99, true);
    expect(await answer).toEqual({ approved: true });
  });

  test("'session' remembers the tool until the app closes, and approves its other waiting requests", async () => {
    const queue = new ApprovalQueue();
    const first = queue.request("a", {}, undefined);
    const second = queue.request("a", {}, undefined);
    const other = queue.request("b", {}, undefined);
    queue.answer(1, true, "session");
    expect(await first).toEqual({ approved: true });
    expect(await second).toEqual({ approved: true });
    expect(queue.getSnapshot().map((request) => request.tool)).toEqual(["b"]);
    expect(await queue.request("a", {}, undefined)).toEqual({ approved: true }); // no waiting
    queue.cancelAll();
    await other;
    expect(queue.rememberedAlways()).toEqual([]); // not saved for good
  });

  test("'always' is reported to the app to save, and a new queue starts with the saved names", async () => {
    const saved: string[][] = [];
    const queue = new ApprovalQueue({ onAlwaysChange: (names) => saved.push(names) });
    const answer = queue.request("a", {}, undefined);
    queue.answer(1, true, "always");
    await answer;
    expect(saved).toEqual([["a"]]);

    const later = new ApprovalQueue({ always: ["a"] });
    expect(await later.request("a", {}, undefined)).toEqual({ approved: true });
  });

  test("'all' approves every waiting request and every later one, of any tool, until stopped or reset", async () => {
    const queue = new ApprovalQueue();
    let changes = 0;
    queue.subscribe(() => changes++);
    const first = queue.request("a", {}, undefined);
    const other = queue.request("b", {}, undefined);
    queue.answer(1, true, "all");
    expect(await first).toEqual({ approved: true });
    expect(await other).toEqual({ approved: true });
    expect(queue.isAllowingAll()).toBe(true);
    expect(await queue.request("c", {}, undefined)).toEqual({ approved: true }); // no waiting
    expect(queue.getSnapshot()).toEqual([]);
    expect(changes).toBeGreaterThan(0);

    queue.stopAllowingAll();
    expect(queue.isAllowingAll()).toBe(false);
    const asked = queue.request("c", {}, undefined);
    expect(queue.getSnapshot()).toHaveLength(1);
    queue.cancelAll();
    await asked;
  });

  test("'all' is never saved, and stopping it keeps what was remembered tool by tool", async () => {
    const saved: string[][] = [];
    const queue = new ApprovalQueue({ always: ["kept"], onAlwaysChange: (names) => saved.push(names) });
    const answer = queue.request("a", {}, undefined);
    queue.answer(1, true, "all");
    await answer;
    expect(saved).toEqual([]);
    queue.stopAllowingAll();
    expect(await queue.request("kept", {}, undefined)).toEqual({ approved: true });
    queue.answer(99, true, "all"); // an unknown id changes nothing
    expect(queue.isAllowingAll()).toBe(false);
  });

  test("'all-always' approves every tool, is reported to the app to save, and a new queue starts with it", async () => {
    const saved: boolean[] = [];
    const queue = new ApprovalQueue({ onAllAlwaysChange: (on) => saved.push(on) });
    const first = queue.request("a", {}, undefined);
    const other = queue.request("b", {}, undefined);
    queue.answer(1, true, "all-always");
    expect(await first).toEqual({ approved: true });
    expect(await other).toEqual({ approved: true });
    expect(saved).toEqual([true]);
    expect(queue.isAllowingAll()).toBe(true);
    expect(queue.isAllowingAllForGood()).toBe(true);

    const later = new ApprovalQueue({ allAlways: true, onAllAlwaysChange: (on) => saved.push(on) });
    expect(await later.request("c", {}, undefined)).toEqual({ approved: true });
    later.stopAllowingAll(); // "Ask again" in the settings
    expect(saved).toEqual([true, false]);
    expect(later.isAllowingAll()).toBe(false);
    const asked = later.request("c", {}, undefined);
    expect(later.getSnapshot()).toHaveLength(1);
    later.cancelAll();
    await asked;
  });

  test("reset also stops allowing all tools for good", async () => {
    const saved: boolean[] = [];
    const queue = new ApprovalQueue({ allAlways: true, onAllAlwaysChange: (on) => saved.push(on) });
    queue.reset();
    expect(saved).toEqual([false]);
    expect(queue.isAllowingAll()).toBe(false);
  });

  test("reset also stops allowing all tools", async () => {
    const queue = new ApprovalQueue();
    const answer = queue.request("a", {}, undefined);
    queue.answer(1, true, "all");
    await answer;
    queue.reset();
    expect(queue.isAllowingAll()).toBe(false);
  });

  test("a rejection never remembers anything", async () => {
    const queue = new ApprovalQueue();
    const first = queue.request("a", {}, undefined);
    queue.answer(1, false, "always");
    await first;
    const second = queue.request("a", {}, undefined);
    expect(queue.getSnapshot()).toHaveLength(1);
    queue.cancelAll();
    await second;
  });

  test("reset forgets what was remembered, for the session and for good", async () => {
    const saved: string[][] = [];
    const queue = new ApprovalQueue({ always: ["a"], onAlwaysChange: (names) => saved.push(names) });
    queue.reset();
    expect(saved).toEqual([[]]);
    const answer = queue.request("a", {}, undefined);
    expect(queue.getSnapshot()).toHaveLength(1);
    queue.cancelAll();
    await answer;
  });
});

describe("guardTools", () => {
  const cardSchema = z.object({ title: z.string() });
  const collections = { cards: records(cardSchema) };
  let box: ToolBox;
  let queue: ApprovalQueue;

  beforeEach(async () => {
    const live = new LiveRecords(new RecordCollection(new InMemoryFileSystem(), "cards", cardSchema, { deviceId: "laptop" }));
    await live.start();
    const data: LiveCollections = { records: new Map([["cards", live]]), singles: new Map(), series: new Map(), documents: new Map() };
    queue = new ApprovalQueue();
    box = guardTools(buildToolBox(collections, { cards: "write" }, data), queue);
  });

  test("a tool that only reads runs at once", async () => {
    expect(await box.call("cards_list", {})).toMatchObject({ ok: true });
    expect(queue.getSnapshot()).toEqual([]);
  });

  test("a tool that changes data waits for approval, with its summary, and then runs", async () => {
    const result = box.call("cards_create", { title: "Via agent" });
    await vi.waitFor(() => expect(queue.getSnapshot()).toHaveLength(1));
    expect(queue.getSnapshot()[0]).toMatchObject({ tool: "cards_create", summary: 'Create a record in "cards" (title: "Via agent")' });
    queue.answer(queue.getSnapshot()[0].id, true);
    expect(await result).toMatchObject({ ok: true });
    expect(JSON.parse((await box.call("cards_list", {}) as { text: string }).text).total).toBe(1);
  });

  test("a rejected tool does not run and tells the agent so", async () => {
    const result = box.call("cards_create", { title: "No" });
    await vi.waitFor(() => expect(queue.getSnapshot()).toHaveLength(1));
    queue.answer(queue.getSnapshot()[0].id, false);
    expect(await result).toEqual({ ok: false, error: "The user rejected this. Nothing was changed." });
    expect(JSON.parse((await box.call("cards_list", {}) as { text: string }).text).total).toBe(0);
  });

  test("an invalid input is refused at once, without asking the user", async () => {
    expect(await box.call("cards_create", {})).toEqual({ ok: false, error: expect.stringContaining("title") });
    expect(queue.getSnapshot()).toEqual([]);
  });

  test("after 'session', the same tool runs without asking", async () => {
    const first = box.call("cards_create", { title: "One" });
    await vi.waitFor(() => expect(queue.getSnapshot()).toHaveLength(1));
    queue.answer(queue.getSnapshot()[0].id, true, "session");
    await first;
    expect(await box.call("cards_create", { title: "Two" })).toMatchObject({ ok: true });
    expect(queue.getSnapshot()).toEqual([]);
  });

  test("an unknown tool is still an error", async () => {
    expect(await box.call("nope", {})).toEqual({ ok: false, error: 'Unknown tool "nope"' });
  });
});
