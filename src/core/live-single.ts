import type { z } from "zod";
import { FileNotFoundError, type FileSystem } from "./file-system.js";
import { OneAtATime } from "./one-at-a-time.js";
import { SingleValue } from "./single-value.js";

export interface SingleSnapshot<T> {
  /** The current value: the saved one, or the schema's defaults if nothing is saved yet. */
  value: T;
  /** Why the saved file was ignored (the defaults are in use), or undefined if all is well. */
  problem: string | undefined;
}

/**
 * Keeps a SingleValue in memory and notices changes made from outside (sync, hand edits)
 * by checking the file's modified time every few seconds. The same idea as LiveRecords.
 */
export class LiveSingle<T extends object> {
  private fileSystem: FileSystem;
  private schema: z.ZodType<T>;
  private file: string;
  private intervalMs: number;
  private single: SingleValue<T> | undefined;
  // The file's modified time when we last read it (undefined: the file did not exist).
  private seenModified: number | undefined;
  // Replaced (never changed in place) when something changes: React compares it by identity.
  private snapshot: SingleSnapshot<T>;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  // Checks and saves run one after another, so they never overlap.
  private queue = new OneAtATime();

  /** `file` is a path in `fileSystem`, e.g. "board.json". `intervalMs`: how often to check (default 3000). */
  constructor(fileSystem: FileSystem, schema: z.ZodType<T>, file: string, options: { intervalMs?: number } = {}) {
    this.fileSystem = fileSystem;
    this.schema = schema;
    this.file = file;
    this.intervalMs = options.intervalMs ?? 3000;
    const defaults = schema.safeParse({});
    if (!defaults.success) {
      throw new Error("The schema must accept {} (give every field a .default(...) or make it optional)");
    }
    this.snapshot = { value: defaults.data, problem: undefined }; // until start() has read the file
  }

  /** Reads the file, then keeps checking for changes. Does nothing if already started. */
  async start(): Promise<void> {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      // A failed check is not fatal: the next tick tries again.
      this.refresh().catch(() => {});
    }, this.intervalMs);
    await this.refresh();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** The value and problem as last seen. Same object until something changes. */
  getSnapshot(): SingleSnapshot<T> {
    return this.snapshot;
  }

  /** Calls `listener` whenever the snapshot changes. Returns a function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Checks the file now. */
  refresh(): Promise<void> {
    return this.queue.run(async () => {
      const modified = await this.modifiedTime();
      if (this.single && modified === this.seenModified) return; // nothing changed
      await this.load(modified);
    });
  }

  /** Changes only the given fields and saves. Throws, and changes nothing, if the result is invalid. */
  update(changes: Partial<T>): Promise<void> {
    return this.queue.run(async () => {
      if (!this.single) await this.load(await this.modifiedTime());
      await this.single!.update(changes);
      // Take our own write as it is: two saves in the same instant can get the same modified time.
      this.seenModified = await this.modifiedTime();
      this.publish();
    });
  }

  private async load(modified: number | undefined): Promise<void> {
    this.single = await SingleValue.open(this.fileSystem, this.schema, this.file);
    this.seenModified = modified;
    this.publish();
  }

  private publish(): void {
    this.snapshot = { value: this.single!.get(), problem: this.single!.problem };
    for (const listener of this.listeners) listener();
  }

  /** The file's modified time from its folder's listing, or undefined if there is no such file. */
  private async modifiedTime(): Promise<number | undefined> {
    const slash = this.file.lastIndexOf("/");
    const folder = slash === -1 ? "" : this.file.slice(0, slash);
    const name = this.file.slice(slash + 1);
    try {
      return (await this.fileSystem.list(folder)).find((entry) => entry.name === name)?.modified;
    } catch (error) {
      if (error instanceof FileNotFoundError) return undefined; // the folder doesn't exist yet
      throw error;
    }
  }
}
