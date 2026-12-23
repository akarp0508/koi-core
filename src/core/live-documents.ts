import type { DocumentCollection, LoadedDocuments, StoredDocument } from "./document-collection.js";
import { mapAtOnce } from "./map-at-once.js";
import { OneAtATime } from "./one-at-a-time.js";

export interface LiveDocumentsOptions {
  /** How often to look for changed files, in ms. Default 3000. */
  intervalMs?: number;
  /** Files read at the same time. Default 8. */
  readAtOnce?: number;
}

/**
 * Keeps a collection's documents in memory and notices changes made elsewhere (another device through the
 * sync tool, or an editor) by checking the modified times of the files every few seconds. Only changed
 * files are read again. Unlike records there is nothing to write back: a document file is the document.
 */
export class LiveDocuments<T extends object> {
  private intervalMs: number;
  private readAtOnce: number;
  // The modified time of every file at the last check, so only changed files are read.
  private seen = new Map<string, number>();
  // Replaced (never changed in place) when something changes: React compares it by identity.
  private snapshot: LoadedDocuments<T> = { documents: [], problems: [] };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  // Checks run one after another.
  private checks = new OneAtATime();

  constructor(private collection: DocumentCollection<T>, options: LiveDocumentsOptions = {}) {
    this.intervalMs = options.intervalMs ?? 3000;
    this.readAtOnce = options.readAtOnce ?? 8;
  }

  /** Loads the documents, then keeps checking for changes. Does nothing if already started. */
  async start(): Promise<void> {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      // A failed check is not fatal: the next tick tries again.
      this.refresh().catch(() => {});
    }, this.intervalMs);
    try {
      await this.checks.run(async () => {
        const files = await this.collection.listFiles();
        await this.collection.load();
        for (const file of files) this.seen.set(file.name, file.modified);
        this.publish();
      });
    } catch (error) {
      this.stop();
      throw error;
    }
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  /** The documents and problems as last seen. Same object until something changes. */
  getSnapshot(): LoadedDocuments<T> {
    return this.snapshot;
  }

  /** Calls `listener` whenever the snapshot changes. Returns a function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Checks the files now. */
  refresh(): Promise<void> {
    return this.checks.run(() => this.check());
  }

  async create(input: T & { id?: string; body?: string }): Promise<string> {
    const id = await this.collection.create(input);
    this.publish();
    return id;
  }

  async update(id: string, changes: Partial<T> & { body?: string }): Promise<void> {
    await this.collection.update(id, changes);
    this.publish();
  }

  async remove(id: string): Promise<void> {
    await this.collection.remove(id);
    this.publish();
  }

  get(id: string): StoredDocument<T> | undefined {
    return this.collection.get(id);
  }

  private async check(): Promise<void> {
    const files = await this.collection.listFiles();
    let changed = false;

    const present = new Set(files.map((file) => file.name));
    for (const name of [...this.seen.keys()]) {
      if (present.has(name)) continue;
      this.seen.delete(name);
      if (this.collection.forgetFile(name)) changed = true;
    }

    const stale = files.filter((file) => this.seen.get(file.name) !== file.modified);
    const results = await mapAtOnce(stale, this.readAtOnce, async (file) => ({
      file,
      changed: await this.collection.reloadFile(file.name),
    }));
    for (const result of results) {
      this.seen.set(result.file.name, result.file.modified);
      if (result.changed) changed = true;
    }

    if (changed) this.publish();
  }

  private publish(): void {
    this.snapshot = this.collection.snapshot();
    for (const listener of this.listeners) listener();
  }
}
