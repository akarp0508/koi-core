import { beforeEach, expect, test } from "vitest";
import { z } from "zod";
import { createBareKoiApp, documents, records } from "../src/internals";
import { testApp } from "../src/testing/index";

const noteSchema = z.object({ title: z.string(), tag: z.string().optional() });
const app = createBareKoiApp({
  name: "notes",
  collections: { notes: documents(noteSchema), drafts: documents(noteSchema), lists: records(z.object({ name: z.string() })) },
  tools: { notes: "write" },
});

const setUp = () => testApp(app);
let t: Awaited<ReturnType<typeof setUp>>;
beforeEach(async () => {
  t = await setUp();
  await t.documents("notes").create({ id: "shopping", title: "Shopping", body: "Milk and eggs" });
  await t.documents("notes").create({ id: "long", title: "Long one", tag: "work", body: "x".repeat(300) });
});

/** Runs an agent's call, approving it. */
async function agent(tool: string, input: unknown) {
  const call = t.tools.call(tool, input);
  const asked = (await t.approvals.approveNext()).summary;
  const result = await call;
  if (!result.ok) throw new Error(result.error);
  return { asked, value: JSON.parse(result.text) };
}

test("documents get list and get always, and create/update/delete with write", () => {
  const names = t.tools.tools.map((tool) => tool.name);
  expect(names.filter((name) => name.startsWith("notes_")).sort()).toEqual(["notes_create", "notes_delete", "notes_get", "notes_list", "notes_update"]);
  expect(names.filter((name) => name.startsWith("drafts_")).sort()).toEqual(["drafts_get", "drafts_list"]);
});

test("list gives fields and a preview; text finds documents by their fields or body; get gives the whole body", async () => {
  const all = (await t.tools.run("notes_list", {})) as { total: number; documents: { id: string; preview: string }[] };
  expect(all.total).toBe(2);
  expect(all.documents[0]).toEqual({ id: "long", title: "Long one", tag: "work", preview: `${"x".repeat(200)}…` });
  expect(all.documents[1]).toEqual({ id: "shopping", title: "Shopping", preview: "Milk and eggs" });
  expect(((await t.tools.run("notes_list", { text: "EGGS" })) as { documents: { id: string }[] }).documents.map((note) => note.id)).toEqual(["shopping"]);
  expect(((await t.tools.run("notes_list", { text: "work" })) as { documents: { id: string }[] }).documents.map((note) => note.id)).toEqual(["long"]);
  expect(((await t.tools.run("notes_list", { where: { tag: "work" } })) as { total: number }).total).toBe(1);
  expect(await t.tools.run("notes_get", { id: "long" })).toEqual({ id: "long", title: "Long one", tag: "work", body: "x".repeat(300) });
  await expect(t.tools.run("notes_get", { id: "nope" })).rejects.toThrow('No document nope in "notes"');
});

test("an agent's create, update and delete ask first, and each can be undone", async () => {
  const created = await agent("notes_create", { id: "ideas", title: "Ideas", body: "One" });
  expect(created.asked).toBe('Create document "ideas" in "notes" (title: "Ideas")');
  expect(created.value).toEqual({ id: "ideas", title: "Ideas", body: "One" });

  const updated = await agent("notes_update", { id: "shopping", tag: "home", body: "Milk, eggs and bread" });
  expect(updated.asked).toBe('Change document "shopping" in "notes": tag: "home", new text');
  expect(t.documents("notes").get("shopping")).toEqual({ id: "shopping", title: "Shopping", tag: "home", body: "Milk, eggs and bread" });

  const deleted = await agent("notes_delete", { id: "long" });
  expect(deleted.asked).toBe('Delete document "long" from "notes"');
  expect(t.documents("notes").get("long")).toBeUndefined();

  // Newest first: the delete, then the update (the added tag goes again), then the create.
  for (let step = 0; step < 3; step++) expect((await t.undo.undo(t.undo.newest()!.id)).undone).toBe(1);
  expect(t.documents("notes").get("long")).toEqual({ id: "long", title: "Long one", tag: "work", body: "x".repeat(300) });
  expect(t.documents("notes").get("shopping")).toEqual({ id: "shopping", title: "Shopping", body: "Milk and eggs" });
  expect(t.documents("notes").get("ideas")).toBeUndefined();
  expect(await t.files.readText("notes/notes/shopping.md")).toBe("---\ntitle: Shopping\n---\nMilk and eggs");
});

test("undo keeps a document that was changed again since", async () => {
  await agent("notes_update", { id: "shopping", body: "Bread" });
  await t.documents("notes").update("shopping", { title: "Groceries" }); // the user edits it again
  expect(await t.undo.undo(t.undo.newest()!.id)).toEqual({ undone: 0, kept: ['the document "notes" shopping was changed since, kept'] });
  expect(t.documents("notes").get("shopping")).toEqual({ id: "shopping", title: "Groceries", body: "Bread" });
});
