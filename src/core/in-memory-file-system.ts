import { FileNotFoundError, type FileEntry, type FileSystem } from "./file-system.js";

/** "tasks/abc.json" -> "tasks", "abc.json" -> "" (the vault root). */
function parentOf(path: string): string {
  const lastSlash = path.lastIndexOf("/");
  return lastSlash === -1 ? "" : path.slice(0, lastSlash);
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** A FileSystem that keeps everything in memory, for tests. */
export class InMemoryFileSystem implements FileSystem {
  // Folder path -> modified time. The root folder "" always exists.
  private folders = new Map<string, number>();
  private files = new Map<string, { text: string; modified: number }>();
  private now: () => number;

  /** `now` can be replaced in tests to control the modified times. */
  constructor(now: () => number = Date.now) {
    this.now = now;
    this.folders.set("", now());
  }

  async list(folder: string): Promise<FileEntry[]> {
    if (!this.folders.has(folder)) throw new FileNotFoundError(folder);
    const entries: FileEntry[] = [];
    for (const [path, { modified }] of this.files) {
      if (parentOf(path) === folder) entries.push({ name: nameOf(path), kind: "file", modified });
    }
    for (const [path, modified] of this.folders) {
      if (path !== "" && parentOf(path) === folder) entries.push({ name: nameOf(path), kind: "folder", modified });
    }
    return entries;
  }

  async readText(path: string): Promise<string> {
    const file = this.files.get(path);
    if (!file) throw new FileNotFoundError(path);
    return file.text;
  }

  async writeText(path: string, text: string): Promise<void> {
    await this.makeFolder(parentOf(path));
    this.files.set(path, { text, modified: this.now() });
  }

  async appendText(path: string, text: string): Promise<void> {
    await this.makeFolder(parentOf(path));
    this.files.set(path, { text: (this.files.get(path)?.text ?? "") + text, modified: this.now() });
  }

  async remove(path: string): Promise<void> {
    this.files.delete(path);
  }

  async makeFolder(path: string): Promise<void> {
    // Create each level in turn: "a/b/c" makes "a", then "a/b", then "a/b/c".
    let current = "";
    for (const part of path.split("/").filter(Boolean)) {
      current = current === "" ? part : `${current}/${part}`;
      if (!this.folders.has(current)) this.folders.set(current, this.now());
    }
  }

  async exists(path: string): Promise<boolean> {
    return this.files.has(path) || this.folders.has(path);
  }

  async rename(from: string, to: string): Promise<void> {
    const file = this.files.get(from);
    if (!file) throw new FileNotFoundError(from);
    await this.makeFolder(parentOf(to));
    this.files.delete(from);
    this.files.set(to, file); // a rename keeps the modified time, like a real file system
  }
}
