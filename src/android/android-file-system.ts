import {
  copyFile, createDir, createNewFile, readDir, readTextFile, removeFile, writeTextFile, type FsUri,
} from "tauri-plugin-android-fs-api";
import { FileNotFoundError, type EntryKind, type FileEntry, type FileSystem } from "../core/file-system.js";
import { OneAtATime } from "../core/one-at-a-time.js";

/** "tasks/a.json" -> "tasks", "a.json" -> "" (the vault root). */
function parentOf(path: string): string {
  const lastSlash = path.lastIndexOf("/");
  return lastSlash === -1 ? "" : path.slice(0, lastSlash);
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

interface Known {
  uri: FsUri;
  kind: EntryKind;
}

/**
 * The FileSystem for Android: the folder the user picked, reached through Android's
 * folder access. Android names every file by an address (a content URI) instead of a
 * path, so we find a file by walking from the picked folder and remember what we found.
 */
export class AndroidFileSystem implements FileSystem {
  // Addresses found so far, by vault path. "" is the picked folder itself.
  private known = new Map<string, Known>();
  // Changes run one after another. Two writes at once to the same new file would each ask Android
  // to create it, and Android would keep both as "a.json" and "a.json (1)".
  private changes = new OneAtATime();
  // Whether Android really appends in this folder: found out once, on a scratch file (see appendText).
  private appendWorks: Promise<boolean> | undefined;

  constructor(root: FsUri) {
    this.known.set("", { uri: root, kind: "folder" });
  }

  async list(folder: string): Promise<FileEntry[]> {
    const entry = await this.find(folder);
    if (!entry || entry.kind !== "folder") throw new FileNotFoundError(folder);
    try {
      return await this.load(folder, entry.uri);
    } catch {
      const fresh = await this.find(folder, true); // the address may be stale: look it up again
      if (!fresh || fresh.kind !== "folder") throw new FileNotFoundError(folder);
      return this.load(folder, fresh.uri);
    }
  }

  readText(path: string): Promise<string> {
    return this.onFile(path, (uri) => readTextFile(uri));
  }

  writeText(path: string, text: string): Promise<void> {
    return this.changes.run(async () => {
      const existing = await this.find(path);
      if (existing?.kind === "file") {
        await this.onFile(path, (uri) => writeTextFile(uri, text)); // overwrites the content
        return;
      }
      await this.createFile(path, text);
    });
  }

  remove(path: string): Promise<void> {
    return this.changes.run(async () => {
      const entry = await this.find(path);
      if (!entry || entry.kind !== "file") return;
      await this.onFile(path, (uri) => removeFile(uri));
      this.forget(path);
    });
  }

  makeFolder(path: string): Promise<void> {
    return this.changes.run(async () => {
      await this.ensureFolder(path);
    });
  }

  async exists(path: string): Promise<boolean> {
    return (await this.find(path)) !== undefined;
  }

  /**
   * Android's own rename never replaces an existing file, so this copies the content
   * over the target and then deletes the source.
   */
  rename(from: string, to: string): Promise<void> {
    return this.changes.run(async () => {
      const source = await this.find(from);
      if (!source || source.kind !== "file") throw new FileNotFoundError(from);
      const target = await this.find(to);
      if (target?.kind === "file") {
        await this.onFile(from, (sourceUri) => this.onFile(to, (targetUri) => copyFile(sourceUri, targetUri)));
      } else {
        const created = await this.createFile(to, "");
        await this.onFile(from, (sourceUri) => copyFile(sourceUri, created));
      }
      await this.onFile(from, (uri) => removeFile(uri));
      this.forget(from);
    });
  }

  /**
   * Android's own append fails in some folders the user picks, and some storage providers even overwrite the
   * file instead. So it is used only once a scratch file showed it works (`checkAppend`); otherwise this reads
   * the file and writes it back with the text added (one change at a time, so nothing is lost in between).
   */
  appendText(path: string, text: string): Promise<void> {
    return this.changes.run(async () => {
      const existing = await this.find(path);
      if (existing?.kind !== "file") {
        await this.createFile(path, text);
        return;
      }
      this.appendWorks ??= this.checkAppend();
      if (await this.appendWorks) {
        await this.onFile(path, (uri) => writeTextFile(uri, text, { append: true }));
        return;
      }
      const old = await this.onFile(path, (uri) => readTextFile(uri));
      await this.onFile(path, (uri) => writeTextFile(uri, old + text));
    });
  }

  /** Appends to a scratch file and reads it back: true only if the text really was added at the end. */
  private async checkAppend(): Promise<boolean> {
    const path = `.koi-core/append-check.${Math.random().toString(36).slice(2, 10)}.tmp`;
    let uri: FsUri | undefined;
    try {
      uri = await this.createFile(path, "a");
      await writeTextFile(uri, "b", { append: true });
      return (await readTextFile(uri)) === "ab";
    } catch {
      return false;
    } finally {
      this.known.delete(path);
      if (uri) await removeFile(uri).catch(() => {}); // a left-over scratch file is harmless
    }
  }

  /** Creates a new file with this content, and remembers its address. Returns the address. */
  private async createFile(path: string, text: string): Promise<FsUri> {
    const folder = await this.ensureFolder(parentOf(path));
    // The name is free (we checked), so Android won't add a number to it.
    const uri = await createNewFile(folder, nameOf(path), null);
    if (text !== "") await writeTextFile(uri, text);
    this.known.set(path, { uri, kind: "file" });
    return uri;
  }

  /** The address of a folder, creating it (and its parents) if missing. */
  private async ensureFolder(path: string): Promise<FsUri> {
    const entry = await this.find(path);
    if (entry?.kind === "folder") return entry.uri;
    const root = this.known.get("")!.uri;
    const uri = await createDir(root, path);
    this.known.set(path, { uri, kind: "folder" });
    return uri;
  }

  /** Reads a folder from Android and refreshes what we know about its direct children. */
  private async load(folder: string, uri: FsUri): Promise<FileEntry[]> {
    const children = await readDir(uri);
    for (const path of [...this.known.keys()]) {
      if (path !== "" && parentOf(path) === folder) this.forget(path);
    }
    return children.map((child) => {
      const kind: EntryKind = child.type === "Dir" ? "folder" : "file";
      const path = folder === "" ? child.name : `${folder}/${child.name}`;
      this.known.set(path, { uri: child.uri, kind });
      return { name: child.name, kind, modified: child.lastModified.getTime() };
    });
  }

  /** The address for a path: from memory, or by listing the folder it is in. */
  private async find(path: string, fresh = false): Promise<Known | undefined> {
    if (path === "") return this.known.get("");
    if (!fresh) {
      const hit = this.known.get(path);
      if (hit) return hit;
    }
    const parentPath = parentOf(path);
    const parent = await this.find(parentPath, fresh);
    if (!parent || parent.kind !== "folder") return undefined;
    try {
      await this.load(parentPath, parent.uri);
    } catch (error) {
      // The folder's address may be stale: look the whole chain up again once. If the folder
      // still can't be read, say so. Treating it as "file missing" would make a write create a duplicate.
      if (fresh) throw error;
      return this.find(path, true);
    }
    return this.known.get(path);
  }

  /** Runs `use` with a file's address. If that fails (the address may be stale), looks it up again and tries once more. */
  private async onFile<R>(path: string, use: (uri: FsUri) => Promise<R>): Promise<R> {
    const entry = await this.find(path);
    if (!entry || entry.kind !== "file") throw new FileNotFoundError(path);
    try {
      return await use(entry.uri);
    } catch (error) {
      if (error instanceof FileNotFoundError) throw error;
      const fresh = await this.find(path, true);
      if (!fresh || fresh.kind !== "file") throw new FileNotFoundError(path);
      return use(fresh.uri);
    }
  }

  /** Forgets a path and everything below it. */
  private forget(path: string): void {
    for (const key of [...this.known.keys()]) {
      if (key === path || key.startsWith(`${path}/`)) this.known.delete(key);
    }
  }
}
