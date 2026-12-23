// The small set of file operations the stores need. Desktop and Android each
// implement it, and tests use InMemoryFileSystem.
//
// Paths are plain strings inside the vault, written with "/" and no leading
// slash, e.g. "tasks/abc.json". The empty string "" is the vault root.

export type EntryKind = "file" | "folder";

export interface FileEntry {
  name: string;
  kind: EntryKind;
  /** Last modified time, in milliseconds since 1970 (what Date.now() returns). */
  modified: number;
}

export interface FileSystem {
  /** The direct children of a folder. Throws FileNotFoundError if it doesn't exist. */
  list(folder: string): Promise<FileEntry[]>;
  /** Throws FileNotFoundError if the file doesn't exist. */
  readText(path: string): Promise<string>;
  /** Creates the file (and any missing parent folders) or replaces its content. */
  writeText(path: string, text: string): Promise<void>;
  /** Adds `text` at the end of the file, creating it (and any missing parent folders) if needed. */
  appendText(path: string, text: string): Promise<void>;
  /** Deletes a file. Does nothing if it is already gone. */
  remove(path: string): Promise<void>;
  /** Creates a folder and any missing parents. Does nothing if it exists. */
  makeFolder(path: string): Promise<void>;
  /** True for an existing file or folder. */
  exists(path: string): Promise<boolean>;
  /** Moves a file, replacing the target if it exists. Throws FileNotFoundError if `from` is missing. */
  rename(from: string, to: string): Promise<void>;
}

export class FileNotFoundError extends Error {
  constructor(path: string) {
    super(`Not found: "${path}"`);
    this.name = "FileNotFoundError";
  }
}

/**
 * A temp file name next to `path` for writing it safely (write the temp file, then rename it over `path`).
 * Unique per call, so two writers of the same file (e.g. React running start-up twice in development)
 * never rename each other's temp file away. Readers skip it: it ends in `.tmp`.
 */
export function tempPathFor(path: string): string {
  return `${path}.${Math.random().toString(36).slice(2, 10)}.tmp`;
}
