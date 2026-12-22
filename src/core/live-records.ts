import { mapAtOnce } from "./map-at-once.js";
import type { LoadedRecords, ReadResult, RecordCollection, StoredRecord } from "./record-collection.js";

interface SeenFile<T> {
  modified: number;
  result: ReadResult<T>;
}

/**
 * Keeps a collection's records in memory and notices changes made from
 * outside (sync, hand edits) by polling the folder every few seconds.
 */
export class LiveRecords<T extends object> {
  private collection: RecordCollection<T>;
  private intervalMs: number;
  private readAtOnce: number;
  // Every file seen at the last check, by id, so only changed files are re-read.
  private seen = new Map<string, SeenFile<T>>();
  // Replaced (never changed in place) when something changes: React compares it by identity.
  private snapshot: LoadedRecords<T> = { records: [], problems: [] };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  // Checks run one after another, so a poll and a save never overlap.
  private queue: Promise<void> = Promise.resolve();

  /** `intervalMs`: how often to check for changes (default 3000). `readAtOnce`: files read at the same time (default 8). */
  constructor(collection: RecordCollection<T>, options: { intervalMs?: number; readAtOnce?: number } = {}) {
    this.collection = collection;
    this.intervalMs = options.intervalMs ?? 3000;
    this.readAtOnce = options.readAtOnce ?? 8;
  }

  /** Loads the records, then keeps checking for changes. Does nothing if already started. */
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

  /** The records and problems as last seen. Same object until something changes. */
  getSnapshot(): LoadedRecords<T> {
    return this.snapshot;
  }

  /** Calls `listener` whenever the snapshot changes. Returns a function that stops it. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Checks the folder now. Pass `rereadId` after saving that record yourself:
   * two saves in the same instant can get the same modified time, so its
   * time alone can't be trusted to show that the file changed.
   */
  refresh(rereadId?: string): Promise<void> {
    const check = this.queue.then(() => {
      if (rereadId !== undefined) this.seen.delete(rereadId);
      return this.check();
    });
    this.queue = check.catch(() => {}); // a failed check must not block the ones after it
    return check;
  }

  async create(fields: T): Promise<string> {
    const id = await this.collection.create(fields);
    await this.refresh(id);
    return id;
  }

  async update(id: string, changes: Partial<T>): Promise<void> {
    await this.collection.update(id, changes);
    await this.refresh(id);
  }

  async remove(id: string): Promise<void> {
    await this.collection.remove(id);
    await this.refresh();
  }

  private async check(): Promise<void> {
    const files = await this.collection.listFiles();
    let changed = false;

    // Forget files that are gone.
    const present = new Set(files.map((file) => file.id));
    for (const id of [...this.seen.keys()]) {
      if (!present.has(id)) {
        this.seen.delete(id);
        changed = true;
      }
    }

    // Read the files that are new or have a different modified time, several at once.
    const stale = files.filter(({ id, modified }) => this.seen.get(id)?.modified !== modified);
    const results = await mapAtOnce(stale, this.readAtOnce, async ({ id, modified }) => ({
      id,
      modified,
      result: await this.collection.read(id),
    }));
    for (const { id, modified, result } of results) {
      if (result) {
        this.seen.set(id, { modified, result });
        changed = true;
      } else if (this.seen.delete(id)) {
        changed = true; // deleted while we were checking
      }
    }

    if (!changed) return;
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) listener();
  }

  private buildSnapshot(): LoadedRecords<T> {
    const records: StoredRecord<T>[] = [];
    const problems: LoadedRecords<T>["problems"] = [];
    for (const { result } of this.seen.values()) {
      if ("record" in result) records.push(result.record);
      else problems.push(result.problem);
    }
    return { records, problems };
  }
}
