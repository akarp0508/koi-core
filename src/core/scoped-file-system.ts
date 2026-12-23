import type { FileEntry, FileSystem } from "./file-system.js";

/**
 * A view of one folder of another FileSystem. The code using it sees that
 * folder as its root ("") and cannot reach anything outside it.
 */
export class ScopedFileSystem implements FileSystem {
  private inner: FileSystem;
  private folder: string;

  constructor(inner: FileSystem, folder: string) {
    this.inner = inner;
    this.folder = folder;
  }

  async list(folder: string): Promise<FileEntry[]> {
    return this.inner.list(this.inside(folder));
  }

  async readText(path: string): Promise<string> {
    return this.inner.readText(this.inside(path));
  }

  async writeText(path: string, text: string): Promise<void> {
    return this.inner.writeText(this.inside(path), text);
  }

  async appendText(path: string, text: string): Promise<void> {
    return this.inner.appendText(this.inside(path), text);
  }

  async remove(path: string): Promise<void> {
    return this.inner.remove(this.inside(path));
  }

  async makeFolder(path: string): Promise<void> {
    return this.inner.makeFolder(this.inside(path));
  }

  async exists(path: string): Promise<boolean> {
    return this.inner.exists(this.inside(path));
  }

  async rename(from: string, to: string): Promise<void> {
    return this.inner.rename(this.inside(from), this.inside(to));
  }

  /** "tasks/a.json" -> "kanban/tasks/a.json". Rejects paths that would leave the folder. */
  private inside(path: string): string {
    const parts = path.split("/");
    // "" is allowed (the folder itself), but "..", "." and a leading "/" are not.
    if (path.startsWith("/") || parts.some((part) => part === ".." || part === ".")) {
      throw new Error(`Path leaves its folder: "${path}"`);
    }
    return path === "" ? this.folder : `${this.folder}/${path}`;
  }
}
