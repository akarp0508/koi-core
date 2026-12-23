import { beforeEach, describe, expect, test } from "vitest";
import { InMemoryFileSystem, ScopedFileSystem } from "../src/internals";

describe("ScopedFileSystem", () => {
  let base: InMemoryFileSystem;
  let kanban: ScopedFileSystem;

  beforeEach(() => {
    base = new InMemoryFileSystem();
    kanban = new ScopedFileSystem(base, "kanban");
  });

  test("works inside its folder of the underlying file system", async () => {
    await kanban.writeText("tasks/a.json", "x");
    expect(await base.readText("kanban/tasks/a.json")).toBe("x");
    expect(await kanban.readText("tasks/a.json")).toBe("x");
    expect(await kanban.exists("tasks")).toBe(true);
  });

  test("its root is the folder itself", async () => {
    await base.writeText("kanban/a.json", "x");
    await base.writeText("other/b.json", "y");
    expect((await kanban.list("")).map((entry) => entry.name)).toEqual(["a.json"]);
  });

  test("remove, makeFolder and rename work inside the folder", async () => {
    await kanban.makeFolder("sub");
    await kanban.writeText("sub/a.tmp", "x");
    await kanban.rename("sub/a.tmp", "sub/a.json");
    expect(await base.exists("kanban/sub/a.json")).toBe(true);
    await kanban.remove("sub/a.json");
    expect(await base.exists("kanban/sub/a.json")).toBe(false);
  });

  test("two scopes cannot see each other's files", async () => {
    const notes = new ScopedFileSystem(base, "notes");
    await kanban.writeText("a.json", "x");
    expect(await notes.exists("a.json")).toBe(false);
  });

  test.each(["../notes/a.json", "a/../../b.json", "/kanban/a.json", ".", "a/./b"])(
    "rejects the path %s",
    async (path) => {
      await expect(kanban.readText(path)).rejects.toThrow("leaves its folder");
      await expect(kanban.writeText(path, "x")).rejects.toThrow("leaves its folder");
    },
  );

  test("rejects a rename that leaves the folder", async () => {
    await kanban.writeText("a.json", "x");
    await expect(kanban.rename("a.json", "../a.json")).rejects.toThrow("leaves its folder");
  });
});
