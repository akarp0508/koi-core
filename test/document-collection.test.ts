import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { DocumentCollection, InMemoryFileSystem, isValidDocumentId } from "../src/internals";

const schema = z.object({ title: z.string(), tags: z.array(z.string()).default([]) });

describe("DocumentCollection", () => {
  let fs: InMemoryFileSystem;
  let notes: DocumentCollection<z.infer<typeof schema>>;

  beforeEach(async () => {
    fs = new InMemoryFileSystem();
    notes = new DocumentCollection(fs, "notes", schema);
    await notes.load();
  });

  test("an empty collection loads with nothing in it", () => {
    expect(notes.snapshot()).toEqual({ documents: [], problems: [] });
  });

  test("create writes <id>.md with the header and the body, and the document can be read back", async () => {
    const id = await notes.create({ id: "AAPL", title: "Apple", tags: ["tech"], body: "# Apple\n\nGood." });
    expect(id).toBe("AAPL");
    expect(await fs.readText("notes/AAPL.md")).toBe("---\ntitle: Apple\ntags:\n  - tech\n---\n# Apple\n\nGood.");
    expect(notes.get("AAPL")).toEqual({ id: "AAPL", title: "Apple", tags: ["tech"], body: "# Apple\n\nGood." });
  });

  test("without an id a random one is made, and the body defaults to empty", async () => {
    const id = await notes.create({ title: "Loose", tags: [] });
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(notes.get(id)).toMatchObject({ title: "Loose", body: "" });
  });

  test("create refuses a bad id, a used id and fields that don't match the schema, and writes nothing", async () => {
    await notes.create({ id: "A", title: "a", tags: [] });
    await expect(notes.create({ id: "../x", title: "x", tags: [] })).rejects.toThrow("can't be a document id");
    await expect(notes.create({ id: "A", title: "again", tags: [] })).rejects.toThrow("already a document");
    await expect(notes.create({ id: "B" } as never)).rejects.toThrow("title");
    expect((await fs.list("notes")).map((entry) => entry.name)).toEqual(["A.md"]);
  });

  test("update changes only the given fields or the body, and keeps the rest", async () => {
    await notes.create({ id: "A", title: "Old", tags: ["x"], body: "text" });
    await notes.update("A", { body: "new text" });
    expect(notes.get("A")).toEqual({ id: "A", title: "Old", tags: ["x"], body: "new text" });
    await notes.update("A", { title: "New" });
    expect(notes.get("A")).toEqual({ id: "A", title: "New", tags: ["x"], body: "new text" });
    await expect(notes.update("A", { title: 5 } as never)).rejects.toThrow();
    expect(notes.get("A")!.title).toBe("New"); // a failed update changes nothing
    await expect(notes.update("nope", { title: "x" })).rejects.toThrow("No document nope");
  });

  test("remove deletes the file and forgets the document", async () => {
    await notes.create({ id: "A", title: "a", tags: [] });
    await notes.remove("A");
    expect(notes.get("A")).toBeUndefined();
    expect(await fs.exists("notes/A.md")).toBe(false);
    await notes.remove("A"); // already gone: fine
  });

  test("load reads existing files, even hand-written ones without a header or with extra fields", async () => {
    await fs.writeText("notes/hand.md", "---\ntitle: By hand\nextra: ignored\n---\nHello\n");
    await fs.writeText("notes/other.txt", "not a document");
    await fs.writeText("notes/half.md.tmp", "left over from an interrupted save");
    const again = new DocumentCollection(fs, "notes", schema);
    await again.load();
    expect(again.snapshot().documents).toEqual([{ id: "hand", title: "By hand", tags: [], body: "Hello\n" }]);
    expect(again.snapshot().problems).toEqual([]);
  });

  test("broken files are problems, the rest keep working", async () => {
    await fs.writeText("notes/good.md", "---\ntitle: Good\n---\nok");
    await fs.writeText("notes/no-title.md", "---\ntags: [a]\n---\nbody");
    await fs.writeText("notes/bad-yaml.md", "---\ntitle: [oops\n---\n");
    await fs.writeText("notes/plain.md", "no header at all");
    const again = new DocumentCollection(fs, "notes", schema);
    await again.load();
    const { documents, problems } = again.snapshot();
    expect(documents.map((document) => document.id)).toEqual(["good"]);
    expect(problems.map((problem) => problem.file).sort()).toEqual(["notes/bad-yaml.md", "notes/no-title.md", "notes/plain.md"]);
    expect(problems.find((problem) => problem.file === "notes/no-title.md")!.reason).toContain("title");
    expect(problems.find((problem) => problem.file === "notes/bad-yaml.md")!.reason).toContain("not valid YAML");
  });

  test("a conflict copy from a sync tool is reported, never used as a document", async () => {
    await fs.writeText("notes/AAPL.md", "---\ntitle: Apple\n---\nmine");
    await fs.writeText("notes/AAPL.sync-conflict-20260101-120000-ABCDEFG.md", "---\ntitle: Apple\n---\ntheirs");
    await fs.writeText("notes/MSFT (conflicted copy 2026-01-01).md", "---\ntitle: M\n---\n");
    const again = new DocumentCollection(fs, "notes", schema);
    await again.load();
    expect(again.snapshot().documents.map((document) => document.id)).toEqual(["AAPL"]);
    const problems = again.snapshot().problems;
    expect(problems).toHaveLength(2);
    expect(problems[0].reason).toContain("sync tool");
  });

  test("reloadFile picks up another device's change, a new file and a deleted file, and says whether anything changed", async () => {
    await notes.create({ id: "A", title: "a", tags: [], body: "one" });
    expect(await notes.reloadFile("A.md")).toBe(false); // nothing changed since

    await fs.writeText("notes/A.md", "---\ntitle: a\n---\ntwo");
    expect(await notes.reloadFile("A.md")).toBe(true);
    expect(notes.get("A")!.body).toBe("two");

    await fs.writeText("notes/B.md", "---\ntitle: b\n---\n");
    expect(await notes.reloadFile("B.md")).toBe(true);
    expect(notes.get("B")).toBeDefined();

    await fs.remove("notes/A.md");
    expect(await notes.reloadFile("A.md")).toBe(true);
    expect(notes.get("A")).toBeUndefined();

    await fs.writeText("notes/B.md", "---\n---\nnow broken");
    expect(await notes.reloadFile("B.md")).toBe(true);
    expect(notes.get("B")).toBeUndefined();
    expect(notes.snapshot().problems).toHaveLength(1);
    await fs.writeText("notes/B.md", "---\ntitle: fixed\n---\n");
    expect(await notes.reloadFile("B.md")).toBe(true);
    expect(notes.snapshot().problems).toEqual([]);
  });

  test("listFiles gives only .md files with their modified times; a missing folder is empty", async () => {
    await notes.create({ id: "A", title: "a", tags: [] });
    await fs.writeText("notes/readme.txt", "x");
    expect((await notes.listFiles()).map((file) => file.name)).toEqual(["A.md"]);
    expect(await new DocumentCollection(fs, "nothing-here", schema).listFiles()).toEqual([]);
  });

  test("id and body can't be header fields", () => {
    expect(() => new DocumentCollection(fs, "x", z.object({ body: z.string() }))).toThrow('can\'t be called "body"');
    expect(() => new DocumentCollection(fs, "x", z.object({ id: z.string() }))).toThrow('can\'t be called "id"');
  });

  test("create before load is refused", async () => {
    await expect(new DocumentCollection(fs, "x", schema).create({ title: "x", tags: [] })).rejects.toThrow("load()");
  });
});

test("what can be a document id", () => {
  for (const good of ["AAPL", "BRK.B", "btc-usd", "a_1", "9", "0b3f0c2e-aaaa-bbbb-cccc-1234567890ab"]) expect(isValidDocumentId(good)).toBe(true);
  for (const bad of ["", ".hidden", "a/b", "a\\b", "a b", "a..b", "ends.", "x.sync-conflict-1", "é", "a".repeat(101)]) expect(isValidDocumentId(bad)).toBe(false);
});
