import { exists, mkdir, readDir, readTextFile, remove, rename, stat, writeTextFile } from "@tauri-apps/plugin-fs";
import { FileNotFoundError, type FileEntry, type FileSystem } from "../core/file-system.js";

/** "tasks/a.json" -> "tasks", "a.json" -> "" (the vault root). */
function parentOf(path: string): string {
  const lastSlash = path.lastIndexOf("/");
  return lastSlash === -1 ? "" : path.slice(0, lastSlash);
}

/** The FileSystem for Linux, Windows and macOS: real files below one folder, through Tauri's fs plugin. */
export class DesktopFileSystem implements FileSystem {
  private root: string;

  /** `root` is the absolute path of the vault folder, e.g. what the folder picker returned. */
  constructor(root: string) {
    this.root = root.replace(/[\\/]+$/, ""); // no trailing slash, so "root/path" never doubles it
  }

  async list(folder: string): Promise<FileEntry[]> {
    const folderPath = this.absolute(folder);
    const names = await this.orNotFound(folder, () => readDir(folderPath));
    // The plugin lists names without modified times, so ask for each one's time (all at once).
    return Promise.all(
      names.map(async (entry) => {
        const details = await stat(`${folderPath}/${entry.name}`);
        return {
          name: entry.name,
          kind: entry.isDirectory ? ("folder" as const) : ("file" as const),
          modified: details.mtime?.getTime() ?? 0,
        };
      }),
    );
  }

  readText(path: string): Promise<string> {
    return this.orNotFound(path, () => readTextFile(this.absolute(path)));
  }

  async writeText(path: string, text: string): Promise<void> {
    await this.makeFolder(parentOf(path));
    await writeTextFile(this.absolute(path), text);
  }

  async appendText(path: string, text: string): Promise<void> {
    await this.makeFolder(parentOf(path));
    await writeTextFile(this.absolute(path), text, { append: true });
  }

  async remove(path: string): Promise<void> {
    if (await exists(this.absolute(path))) await remove(this.absolute(path));
  }

  async makeFolder(path: string): Promise<void> {
    await mkdir(this.absolute(path), { recursive: true });
  }

  exists(path: string): Promise<boolean> {
    return exists(this.absolute(path));
  }

  async rename(from: string, to: string): Promise<void> {
    await this.makeFolder(parentOf(to));
    await this.orNotFound(from, () => rename(this.absolute(from), this.absolute(to)));
  }

  private absolute(path: string): string {
    return path === "" ? this.root : `${this.root}/${path}`;
  }

  /** The plugin throws a plain error for a missing path; turn that into FileNotFoundError. */
  private async orNotFound<R>(path: string, run: () => Promise<R>): Promise<R> {
    try {
      return await run();
    } catch (error) {
      if (!(await exists(this.absolute(path)))) throw new FileNotFoundError(path);
      throw error;
    }
  }
}
