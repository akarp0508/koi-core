import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import {
  InMemoryFileSystem, LiveRecords, LiveSingle, RecordCollection, buildToolBox, records, single,
  type LiveCollections, type ToolBox,
} from "../src/index";

const cardSchema = z.object({ title: z.string().describe("What the card says"), done: z.boolean().default(false) });
const settingsSchema = z.object({ sortBy: z.string().default("title"), compact: z.boolean().default(false) });
const collections = { cards: records(cardSchema), settings: single(settingsSchema) };

async function openLive(): Promise<LiveCollections> {
  const fs = new InMemoryFileSystem();
  const make = <T extends object>(name: string, schema: z.ZodType<T>) =>
    new LiveRecords(new RecordCollection(fs, name, schema, { deviceId: "laptop" }));
  const cards = make("cards", cardSchema);
  const settings = make("settings", settingsSchema);
  await cards.start();
  await settings.start();
  return { records: new Map([["cards", cards]]), singles: new Map([["settings", new LiveSingle(settings, settingsSchema)]]) };
}

const names = (box: ToolBox) => box.tools.map((tool) => tool.name).sort();
const parse = (result: { ok: boolean; text?: string }) => JSON.parse((result as { text: string }).text);

describe("generated tools", () => {
  let box: ToolBox;
  beforeEach(async () => {
    box = buildToolBox(collections, undefined, await openLive());
  });

  test("a records collection gets list, get, create, update and delete; a single gets get and update", () => {
    expect(names(box)).toEqual([
      "cards_create", "cards_delete", "cards_get", "cards_list", "cards_update", "settings_get", "settings_update",
    ]);
  });

  test("reads run at once and changes ask first", () => {
    const approval = Object.fromEntries(box.tools.map((tool) => [tool.name, tool.approval]));
    expect(approval).toMatchObject({ cards_list: "never", cards_get: "never", settings_get: "never", cards_create: "ask", cards_update: "ask", cards_delete: "ask", settings_update: "ask" });
  });

  test("the input schema is JSON Schema with the field descriptions", () => {
    const create = box.tools.find((tool) => tool.name === "cards_create")!;
    expect(create.inputSchema).toMatchObject({ type: "object", properties: { title: { type: "string", description: "What the card says" } } });
    expect(create.inputSchema).not.toHaveProperty("$schema");
    expect((create.inputSchema.required as string[])).toEqual(["title"]); // done has a default, so it is optional
  });

  test("create returns the new record with its id, and bad input says which field is wrong", async () => {
    const created = parse(await box.call("cards_create", { title: "Write docs" }));
    expect(created).toMatchObject({ title: "Write docs", done: false });
    expect(typeof created.id).toBe("string");

    const bad = await box.call("cards_create", { done: true });
    expect(bad).toEqual({ ok: false, error: expect.stringContaining("title") });
  });

  test("update changes only the fields it is given", async () => {
    const { id } = parse(await box.call("cards_create", { title: "A", done: true }));
    const updated = parse(await box.call("cards_update", { id, title: "B" }));
    expect(updated).toMatchObject({ id, title: "B", done: true });
  });

  test("get and update say so when there is no such record", async () => {
    expect(await box.call("cards_get", { id: "nope" })).toEqual({ ok: false, error: 'No record nope in "cards"' });
    expect(await box.call("cards_update", { id: "nope", title: "x" })).toEqual({ ok: false, error: expect.stringContaining("nope") });
  });

  test("delete removes the record and says what it deleted", async () => {
    const { id } = parse(await box.call("cards_create", { title: "Gone soon" }));
    expect(parse(await box.call("cards_delete", { id }))).toEqual({ deleted: { id, title: "Gone soon", done: false } });
    expect((await box.call("cards_get", { id })).ok).toBe(false);
  });

  test("list pages through the records in a fixed order and says the total", async () => {
    for (const title of ["a", "b", "c", "d", "e"]) await box.call("cards_create", { title });
    const all = parse(await box.call("cards_list", {}));
    expect(all).toMatchObject({ total: 5, offset: 0, limit: 100 });
    const ids = all.records.map((record: { id: string }) => record.id);
    expect(ids).toEqual([...ids].sort());

    const page = parse(await box.call("cards_list", { limit: 2, offset: 1 }));
    expect(page.total).toBe(5);
    expect(page.records.map((record: { id: string }) => record.id)).toEqual(ids.slice(1, 3));
  });

  test("list keeps only records whose fields equal where, and refuses a bad limit", async () => {
    await box.call("cards_create", { title: "x", done: true });
    await box.call("cards_create", { title: "y" });
    const done = parse(await box.call("cards_list", { where: { done: true } }));
    expect(done.total).toBe(1);
    expect(done.records[0].title).toBe("x");
    expect(await box.call("cards_list", { limit: 0 })).toEqual({ ok: false, error: expect.stringContaining("limit") });
  });

  test("a single's get gives the defaults and update changes only what it is given", async () => {
    expect(parse(await box.call("settings_get", {}))).toEqual({ sortBy: "title", compact: false });
    expect(parse(await box.call("settings_update", { compact: true }))).toEqual({ sortBy: "title", compact: true });
    // A field that is left out keeps its saved value, not its default.
    await box.call("settings_update", { sortBy: "done" });
    expect(parse(await box.call("settings_update", { compact: false }))).toEqual({ sortBy: "done", compact: false });
  });

  test("an unknown tool is an error", async () => {
    expect(await box.call("nope", {})).toEqual({ ok: false, error: 'Unknown tool "nope"' });
  });

  test("generated tools describe themselves for the approval dialog", async () => {
    const { id } = parse(await box.call("cards_create", { title: "Write docs" }));
    expect(await box.summary("cards_create", { title: "New" })).toBe('Create a record in "cards" (title: "New", done: false)');
    expect(await box.summary("cards_update", { id, title: "Renamed" })).toBe(`Change record ${id} in "cards" (title: "Write docs", done: false): title: "Renamed"`);
    expect(await box.summary("cards_delete", { id })).toBe(`Delete record ${id} from "cards" (title: "Write docs", done: false)`);
    expect(await box.summary("cards_list", {})).toBeUndefined();
    expect(await box.summary("cards_update", { title: "no id" })).toBeUndefined(); // invalid input has no summary
  });
});

describe("the app's own tools", () => {
  test("false switches a generated tool off", async () => {
    const box = buildToolBox(collections, { cards_delete: false }, await openLive());
    expect(names(box)).not.toContain("cards_delete");
    expect(names(box)).toContain("cards_update");
  });

  test("a tool with a generated tool's name replaces it", async () => {
    const box = buildToolBox(
      collections,
      { cards_delete: { description: "Custom delete", input: z.object({ id: z.string() }), run: () => "custom" } },
      await openLive(),
    );
    expect(box.tools.find((tool) => tool.name === "cards_delete")!.description).toBe("Custom delete");
    expect(parse(await box.call("cards_delete", { id: "x" }))).toBe("custom");
  });

  test("a custom tool uses the collections through ctx, asks by default, and has its own summary", async () => {
    const box = buildToolBox(
      collections,
      {
        finish_card: {
          description: "Mark a card as done.",
          input: z.object({ id: z.string() }),
          summary: ({ id }, context) => `Finish card "${context.collections.cards.get(id)?.title}"`,
          run: async ({ id }, context) => {
            await context.collections.cards.update(id, { done: true });
            return context.collections.cards.get(id);
          },
        },
        count_cards: { description: "How many cards.", input: z.object({}), approval: "never", run: (_input, context) => context.collections.cards.list().length },
      },
      await openLive(),
    );
    const { id } = parse(await box.call("cards_create", { title: "Ship it" }));
    expect(box.tools.find((tool) => tool.name === "finish_card")!.approval).toBe("ask");
    expect(box.tools.find((tool) => tool.name === "count_cards")!.approval).toBe("never");
    expect(await box.summary("finish_card", { id })).toBe('Finish card "Ship it"');
    expect(parse(await box.call("finish_card", { id }))).toMatchObject({ id, done: true });
    expect(parse(await box.call("count_cards", {}))).toBe(1);
  });

  test("an error thrown by a tool comes back as an error result, and a failing summary as no summary", async () => {
    const box = buildToolBox(
      collections,
      { boom: { description: "Fails.", input: z.object({}), summary: () => { throw new Error("no"); }, run: () => { throw new Error("it broke"); } } },
      await openLive(),
    );
    expect(await box.call("boom", {})).toEqual({ ok: false, error: "it broke" });
    expect(await box.summary("boom", {})).toBeUndefined();
  });
});
