import { beforeEach, describe, expect, test } from "vitest";
import { fileSystemContract } from "./file-system-contract";
import { FileNotFoundError, InMemoryFileSystem } from "../src/internals";

describe("InMemoryFileSystem", () => {
  let time: number;
  let fs: InMemoryFileSystem;

  beforeEach(() => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time);
  });

  test("reads back what was written, and overwrites", async () => {
    await fs.writeText("a.json", "one");
    await fs.writeText("a.json", "two");
    expect(await fs.readText("a.json")).toBe("two");
  });

  test("reading a missing file throws FileNotFoundError", async () => {
    await expect(fs.readText("missing.json")).rejects.toBeInstanceOf(FileNotFoundError);
  });

  test("writing creates the missing parent folders", async () => {
    await fs.writeText("tasks/deep/a.json", "x");
    expect(await fs.exists("tasks")).toBe(true);
    expect(await fs.exists("tasks/deep")).toBe(true);
  });

  test("list shows direct children with their kind and modified time", async () => {
    await fs.writeText("root.json", "x");
    time = 2000;
    await fs.writeText("tasks/a.json", "x");
    const root = await fs.list("");
    expect(root).toContainEqual({ name: "root.json", kind: "file", modified: 1000 });
    expect(root).toContainEqual({ name: "tasks", kind: "folder", modified: 2000 });
    expect(root).toHaveLength(2);
    expect(await fs.list("tasks")).toEqual([{ name: "a.json", kind: "file", modified: 2000 }]);
  });

  test("a rewrite changes the modified time", async () => {
    await fs.writeText("a.json", "one");
    time = 5000;
    await fs.writeText("a.json", "two");
    expect((await fs.list(""))[0].modified).toBe(5000);
  });

  test("listing a missing folder throws FileNotFoundError", async () => {
    await expect(fs.list("nope")).rejects.toBeInstanceOf(FileNotFoundError);
  });

  test("exists tells files, folders and missing paths apart", async () => {
    await fs.writeText("tasks/a.json", "x");
    expect(await fs.exists("tasks/a.json")).toBe(true);
    expect(await fs.exists("tasks")).toBe(true);
    expect(await fs.exists("other")).toBe(false);
  });

  test("remove deletes a file, and removing a missing one is fine", async () => {
    await fs.writeText("a.json", "x");
    await fs.remove("a.json");
    expect(await fs.exists("a.json")).toBe(false);
    await expect(fs.remove("a.json")).resolves.toBeUndefined();
  });

  test("makeFolder twice keeps the folder and its files", async () => {
    await fs.writeText("tasks/a.json", "x");
    await fs.makeFolder("tasks");
    expect(await fs.readText("tasks/a.json")).toBe("x");
  });
});

describe("InMemoryFileSystem.rename", () => {
  test("moves a file and replaces an existing target, keeping the modified time", async () => {
    let time = 1000;
    const fs = new InMemoryFileSystem(() => time);
    await fs.writeText("new.tmp", "new");
    time = 2000;
    await fs.writeText("a.json", "old");
    await fs.rename("new.tmp", "a.json");
    expect(await fs.readText("a.json")).toBe("new");
    expect(await fs.exists("new.tmp")).toBe(false);
    expect((await fs.list("")).find((entry) => entry.name === "a.json")?.modified).toBe(1000);
  });

  test("renaming a missing file throws FileNotFoundError", async () => {
    const fs = new InMemoryFileSystem();
    await expect(fs.rename("nope", "b")).rejects.toBeInstanceOf(FileNotFoundError);
  });
});

fileSystemContract("InMemoryFileSystem", async () => new InMemoryFileSystem());
