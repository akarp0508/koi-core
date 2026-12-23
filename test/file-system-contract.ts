// The rules every FileSystem must follow. Each implementation's test file calls
// this with a function that makes a fresh, empty file system.
import { describe, expect, test } from "vitest";
import { FileNotFoundError, type FileSystem } from "../src/internals";

export function fileSystemContract(name: string, create: () => Promise<FileSystem>) {
  describe(`${name} follows the FileSystem contract`, () => {
    test("reads back what was written, and overwrites", async () => {
      const fs = await create();
      await fs.writeText("a.json", "one");
      await fs.writeText("a.json", "two");
      expect(await fs.readText("a.json")).toBe("two");
    });

    test("appending adds to the end, and creates the file and its folders", async () => {
      const fs = await create();
      await fs.appendText("prices/AAPL/a.jsonl", "one\n");
      await fs.appendText("prices/AAPL/a.jsonl", "two\n");
      expect(await fs.readText("prices/AAPL/a.jsonl")).toBe("one\ntwo\n");
    });

    test("reading a missing file throws FileNotFoundError", async () => {
      const fs = await create();
      await expect(fs.readText("missing.json")).rejects.toBeInstanceOf(FileNotFoundError);
    });

    test("writing creates the missing parent folders", async () => {
      const fs = await create();
      await fs.writeText("tasks/deep/a.json", "x");
      expect(await fs.exists("tasks")).toBe(true);
      expect(await fs.exists("tasks/deep")).toBe(true);
    });

    test("list shows the direct children and their kinds", async () => {
      const fs = await create();
      await fs.writeText("root.json", "x");
      await fs.writeText("tasks/a.json", "x");
      const root = await fs.list("");
      expect(root.map((entry) => [entry.name, entry.kind]).sort()).toEqual([
        ["root.json", "file"],
        ["tasks", "folder"],
      ]);
      expect((await fs.list("tasks")).map((entry) => entry.name)).toEqual(["a.json"]);
    });

    test("list gives a modified time that moves forward after a rewrite", async () => {
      const fs = await create();
      await fs.writeText("a.json", "one");
      const first = (await fs.list(""))[0].modified;
      await new Promise((resolve) => setTimeout(resolve, 20));
      await fs.writeText("a.json", "two");
      expect((await fs.list(""))[0].modified).toBeGreaterThan(first);
    });

    test("listing a missing folder throws FileNotFoundError", async () => {
      const fs = await create();
      await expect(fs.list("nope")).rejects.toBeInstanceOf(FileNotFoundError);
    });

    test("exists tells files, folders and missing paths apart", async () => {
      const fs = await create();
      await fs.writeText("tasks/a.json", "x");
      expect(await fs.exists("tasks/a.json")).toBe(true);
      expect(await fs.exists("tasks")).toBe(true);
      expect(await fs.exists("other")).toBe(false);
    });

    test("remove deletes a file, and removing a missing one is fine", async () => {
      const fs = await create();
      await fs.writeText("a.json", "x");
      await fs.remove("a.json");
      expect(await fs.exists("a.json")).toBe(false);
      await expect(fs.remove("a.json")).resolves.toBeUndefined();
    });

    test("makeFolder creates nested folders and is fine to repeat", async () => {
      const fs = await create();
      await fs.makeFolder("a/b/c");
      await fs.writeText("a/b/c/x.json", "x");
      await fs.makeFolder("a/b");
      expect(await fs.readText("a/b/c/x.json")).toBe("x");
    });

    test("rename moves a file and replaces an existing target", async () => {
      const fs = await create();
      await fs.writeText("new.tmp", "new");
      await fs.writeText("a.json", "old");
      await fs.rename("new.tmp", "a.json");
      expect(await fs.readText("a.json")).toBe("new");
      expect(await fs.exists("new.tmp")).toBe(false);
    });

    test("rename creates the target's missing parent folders", async () => {
      const fs = await create();
      await fs.writeText("a.tmp", "x");
      await fs.rename("a.tmp", "deep/er/a.json");
      expect(await fs.readText("deep/er/a.json")).toBe("x");
    });

    test("renaming a missing file throws FileNotFoundError", async () => {
      const fs = await create();
      await expect(fs.rename("nope", "b")).rejects.toBeInstanceOf(FileNotFoundError);
    });
  });
}
