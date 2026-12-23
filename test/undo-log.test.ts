import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { createBareKoiApp } from "../src/react/create-koi-app";
import { records, single, undoStepsOfLines, type RecordsHandle, type ToolContext } from "../src/internals";
import { testApp, type TestApp } from "../src/testing/index";

const collections = {
  cards: records(z.object({ title: z.string(), columnId: z.string(), notes: z.string().optional() })),
  view: single(z.object({ compact: z.boolean().default(false) })),
};
const app = createBareKoiApp({
  name: "board",
  collections,
  tools: {
    cards: "write",
    view: "write",
    // An app's own tool that changes two records: one undo step.
    cards_move_all: {
      description: "Move every card to a column",
      input: z.object({ columnId: z.string() }),
      summary: ({ columnId }: { columnId: string }) => `Move every card to ${columnId}`,
      run: async ({ columnId }: { columnId: string }, { collections }: ToolContext) => {
        const cards = collections.cards as RecordsHandle<{ columnId: string }>;
        for (const card of cards.list()) await cards.update(card.id, { columnId });
      },
    },
  },
});

describe("undo of AI changes", () => {
  let t: TestApp<typeof collections>;
  const cards = () => t.records("cards").getSnapshot().records.map(({ title, columnId }) => `${title}@${columnId}`).sort();
  const steps = () => t.undo.getSnapshot();

  beforeEach(async () => {
    t = await testApp(app);
    t.approvals.approveAll();
  });

  test("an agent's update is one step, and undo puts the old values back", async () => {
    const id = await t.records("cards").create({ title: "Draft", columnId: "todo" });
    await t.tools.call("cards_update", { id, title: "Final" });
    expect(steps().map((step) => step.tool)).toEqual(["cards_update"]);
    expect(await t.undo.undo(steps()[0].id)).toEqual({ undone: 1, kept: [] });
    expect(cards()).toEqual(["Draft@todo"]);
    expect(steps()).toEqual([]);
  });

  test("a field changed again since is kept, and undo says so", async () => {
    const id = await t.records("cards").create({ title: "Draft", columnId: "todo" });
    await t.tools.call("cards_update", { id, title: "Final", columnId: "done" });
    await t.records("cards").update(id, { title: "Final v2" }); // the user, after the agent
    const result = await t.undo.undo(steps()[0].id);
    expect(result.kept).toEqual([`title of "cards" ${id} was changed since, kept`]);
    expect(cards()).toEqual(["Final v2@todo"]);
  });

  test("an app's own tool that changes several records is one step", async () => {
    await t.records("cards").create({ title: "A", columnId: "todo" });
    await t.records("cards").create({ title: "B", columnId: "doing" });
    await t.tools.call("cards_move_all", { columnId: "done" });
    expect(steps()).toHaveLength(1);
    expect(steps()[0].summary).toBe("Move every card to done");
    await t.undo.undo(steps()[0].id);
    expect(cards()).toEqual(["A@todo", "B@doing"]);
  });

  test("undoing a create deletes the record, unless it was edited since", async () => {
    await t.tools.call("cards_create", { title: "New", columnId: "todo" });
    await t.tools.call("cards_create", { title: "Kept", columnId: "todo" });
    const kept = t.records("cards").getSnapshot().records.find((card) => card.title === "Kept")!;
    await t.records("cards").update(kept.id, { notes: "mine now" });
    await t.undo.undoSince(steps()[1].id);
    expect(cards()).toEqual(["Kept@todo"]);
  });

  test("undoing a delete brings the record back with its fields", async () => {
    const id = await t.records("cards").create({ title: "Gone", columnId: "todo", notes: "keep me" });
    await t.tools.call("cards_delete", { id });
    expect(cards()).toEqual([]);
    await t.undo.undo(steps()[0].id);
    expect(t.records("cards").getSnapshot().records).toEqual([{ id, title: "Gone", columnId: "todo", notes: "keep me" }]);
  });

  test("a single's change is undone too", async () => {
    await t.tools.call("view_update", { compact: true });
    await t.undo.undo(steps()[0].id);
    expect(t.single("view").getSnapshot().value).toEqual({ compact: false });
  });

  test("undo all since a step undoes it and every newer one, newest first", async () => {
    const id = await t.records("cards").create({ title: "One", columnId: "todo" });
    await t.tools.call("cards_update", { id, title: "Two" });
    await t.tools.call("cards_update", { id, title: "Three" });
    await t.tools.call("cards_update", { id, title: "Four" });
    const second = steps()[1]; // "Three"
    await t.undo.undoSince(second.id);
    expect(cards()).toEqual(["Two@todo"]);
    expect(steps().map((step) => step.tool)).toEqual(["cards_update"]);
  });

  test("reading tools, rejected calls and the screens' own actions leave no step", async () => {
    const id = await t.records("cards").create({ title: "A", columnId: "todo" });
    await t.tools.call("cards_list", {});
    await t.tools.run("cards_update", { id, title: "From a screen" });
    expect(steps()).toEqual([]);
  });

  test("undo_last undoes the newest AI step and asks first", async () => {
    const fresh = await testApp(app);
    const id = await fresh.records("cards").create({ title: "Draft", columnId: "todo" });
    const updating = fresh.tools.call("cards_update", { id, title: "Final" });
    await fresh.approvals.approveNext();
    await updating;
    const undoing = fresh.tools.call("undo_last", {});
    const asked = await fresh.approvals.approveNext();
    expect(asked.summary).toMatch(/^Undo: Change a record in "cards"/);
    expect((await undoing).ok).toBe(true);
    expect(fresh.records("cards").getSnapshot().records[0].title).toBe("Draft");
    expect(fresh.undo.getSnapshot()).toEqual([]); // undo_last itself is no step
  });

  test("an app that only reads gets no undo_last", async () => {
    const reader = createBareKoiApp({ name: "reader", collections, tools: {} });
    expect((await testApp(reader)).tools.tools.map((tool) => tool.name)).not.toContain("undo_last");
  });
});

test("chat lines match their undo steps by tool and input, in order", () => {
  const step = (id: number, tool: string, input: unknown) => ({ id, tool, input, summary: undefined, at: 0, changes: [] });
  const steps = [step(3, "cards_update", { id: "a" }), step(2, "cards_update", { id: "a" }), step(1, "cards_create", { title: "x" })]; // newest first
  const lines = [
    { id: "m1", tool: { name: "cards_create", input: { title: "x" } } },
    { id: "m2", tool: { name: "cards_list", input: {} } }, // read only: no step
    { id: "m3", tool: { name: "cards_update", input: { id: "a" } } },
    { id: "m4", tool: { name: "cards_update", input: { id: "a" } } },
    { id: "m5", tool: { name: "cards_update" } }, // input not arrived yet
  ];
  const found = undoStepsOfLines(lines, steps);
  expect([...found].map(([line, matched]) => `${line}:${matched.id}`)).toEqual(["m1:1", "m3:2", "m4:3"]);
});
