import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { fileSystemContract } from "./file-system-contract";

// Stand-in for Tauri's fs plugin: the same calls, answered by Node's own fs.
// (The real plugin is checked by hand in a Tauri app.)
vi.mock("@tauri-apps/plugin-fs", async () => {
  const node = await import("node:fs/promises");
  return {
    exists: (path: string) => node.access(path).then(() => true, () => false),
    mkdir: (path: string, options?: { recursive?: boolean }) => node.mkdir(path, { recursive: options?.recursive }),
    readDir: async (path: string) =>
      (await node.readdir(path, { withFileTypes: true })).map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory(),
        isFile: entry.isFile(),
        isSymlink: entry.isSymbolicLink(),
      })),
    readTextFile: (path: string) => node.readFile(path, "utf8"),
    remove: (path: string) => node.rm(path, { recursive: true }),
    rename: (from: string, to: string) => node.rename(from, to),
    stat: async (path: string) => ({ mtime: (await node.stat(path)).mtime }),
    writeTextFile: (path: string, text: string, options?: { append?: boolean }) => (options?.append ? node.appendFile(path, text) : node.writeFile(path, text)),
  };
});

const { DesktopFileSystem } = await import("../src/desktop/index");

const folders: string[] = [];
async function freshFolder() {
  const folder = await mkdtemp(join(tmpdir(), "koi-core-"));
  folders.push(folder);
  return folder;
}
afterAll(() => Promise.all(folders.map((folder) => rm(folder, { recursive: true, force: true }))));

fileSystemContract("DesktopFileSystem", async () => new DesktopFileSystem(await freshFolder()));

describe("DesktopFileSystem", () => {
  test("a trailing slash on the root makes no difference", async () => {
    const folder = await freshFolder();
    const fs = new DesktopFileSystem(`${folder}/`);
    await fs.writeText("a.json", "x");
    expect(await new DesktopFileSystem(folder).readText("a.json")).toBe("x");
  });
});
