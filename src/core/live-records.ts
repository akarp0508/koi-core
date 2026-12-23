import { mapAtOnce } from "./map-at-once.js";
import { OneAtATime } from "./one-at-a-time.js";
import type { LoadedRecords, RecordCollection } from "./record-collection.js";

export interface LiveRecordsOptions<T extends object = object> {
  /** How often to check the other devices' files, in ms. Default 3000. */
  intervalMs?: number;
  /** How long to wait before writing merged-in changes to this device's file, in ms. Default 5000. */
  writeBackMs?: number;
  /** Device files read at the same time. Default 8. */
  readAtOnce?: number;
  /** Starting records with fixed ids, created at start if missing (see RecordCollection.seed). */
  seed?: Record<string, T>;
}

/**
 * Keeps a collection's records in memory and notices changes from other devices (arriving through
 * the sync tool) by checking the modified times of their files every few seconds.
 * Changes merged in from others are written to this device's file a little later, bundled.
 */
export class LiveRecords<T extends object> {
  private collection: RecordCollection<T>;
  private intervalMs: number;
  private writeBackMs: number;
  private readAtOnce: number;
  private seedRecords: Record<string, T> | undefined;
  // The modified time of every other device's file at the last check, so only changed files are read.
  private seen = new Map<string, number>();
  // Replaced (never changed in place) when something changes: React compares it by identity.
  private snapshot: LoadedRecords<T> = { records: [], problems: [] };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private writeBack: ReturnType<typeof setTimeout> | undefined;
  // Checks run one after another.
  private checks = new OneAtATime();

  constructor(collection: RecordCollection<T>, options: LiveRecordsOptions<T> = {}) {
    this.collection = collection;
    this.intervalMs = options.intervalMs ?? 3000;
    this.writeBackMs = options.writeBackMs ?? 5000;
    this.readAtOnce = options.readAtOnce ?? 8;
    this.seedRecords = options.seed;
  }

  /** Loads the records, then keeps checking for changes. Does nothing if already started. */
  async start(): Promise<void> {
    if (this.timer !== undefined) return;
    this.timer = setInterval(() => {
      // A failed check is not fatal: the next tick tries again.
      this.refresh().catch(() => {});
    }, this.intervalMs);
    try {
      await this.checks.run(async () => {
        const files = await this.collection.listDeviceFiles();
        await this.collection.load();
        for (const file of files) this.seen.set(file.name, file.modified);
        if (this.seedRecords) await this.collection.seed(this.seedRecords);
        this.publish();
      });
    } catch (error) {
      this.stop();
      throw error;
    }
    this.scheduleWriteBack();
  }

  /** Stops checking. Merged-in changes not written yet are written now. */
  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    if (this.writeBack !== undefined) {
      clearTimeout(this.writeBack);
      this.writeBack = undefined;
      this.collection.save().catch(() => {}); // best effort; they are in the other device's file anyway
    }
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

  /** Checks the other devices' files now. */
  refresh(): Promise<void> {
    return this.checks.run(() => this.check());
  }

  async create(fields: T): Promise<string> {
    const saving = this.collection.create(fields);
    this.publish(); // the record is in memory at once, so the screen doesn't wait for the disk
    return saving;
  }

  update(id: string, changes: Partial<T>): Promise<void> {
    const saving = this.collection.update(id, changes);
    this.publish();
    return saving;
  }

  /** Sets fields of the record with this id, creating it if needed (records with a fixed id). */
  put(id: string, changes: Partial<T>): Promise<void> {
    const saving = this.collection.put(id, changes);
    this.publish();
    return saving;
  }

  remove(id: string): Promise<void> {
    const saving = this.collection.remove(id);
    this.publish();
    return saving;
  }

  private async check(): Promise<void> {
    const files = (await this.collection.listDeviceFiles()).filter((file) => file.name !== this.collection.ownFile);
    let changed = false;

    // A device file that is gone (a retired device): its records stay, only its problem goes.
    const present = new Set(files.map((file) => file.name));
    for (const name of [...this.seen.keys()]) {
      if (present.has(name)) continue;
      this.seen.delete(name);
      if (this.collection.forgetFile(name)) changed = true;
    }

    const stale = files.filter((file) => this.seen.get(file.name) !== file.modified);
    const results = await mapAtOnce(stale, this.readAtOnce, async (file) => ({
      file,
      changed: await this.collection.absorb(file.name),
    }));
    for (const result of results) {
      this.seen.set(result.file.name, result.file.modified);
      if (result.changed) changed = true;
    }

    if (changed) this.publish();
    this.scheduleWriteBack();
  }

  /** Writes merged-in changes to this device's file after a pause, so several arrivals share one write. */
  private scheduleWriteBack(): void {
    if (!this.collection.hasUnsavedChanges || this.writeBack !== undefined || this.timer === undefined) return;
    this.writeBack = setTimeout(() => {
      this.writeBack = undefined;
      this.collection.save().catch(() => {}); // tried again after the next check
    }, this.writeBackMs);
  }

  private publish(): void {
    this.snapshot = this.collection.snapshot();
    for (const listener of this.listeners) listener();
  }
}
