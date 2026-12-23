import type { z } from "zod";
import { FileNotFoundError, type FileEntry, type FileSystem } from "./file-system.js";
import type { HybridClock } from "./hybrid-clock.js";
import { OneAtATime } from "./one-at-a-time.js";
import { startPolling } from "./polling.js";
import type { SeriesKey } from "./series-file.js";
import { SeriesStore, type LoadedSeries } from "./series-store.js";

/** Letters, digits, "-", "_" and ".", not starting with a dot: AAPL, steps-2026, BRK.B. */
const SERIES_NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/** Throws if `name` can't be a series name (it becomes a folder name). */
export function checkSeriesName(name: string): void {
  if (!SERIES_NAME.test(name)) {
    throw new Error(`Not a valid series name: "${name}" (use letters, digits, "-", "_" and ".", e.g. "AAPL" or "steps-2026")`);
  }
}

export interface LiveSeriesOptions<T> {
  deviceId: string;
  clock: HybridClock;
  schema: z.ZodType<T>;
  key: string;
  /** How often to look for changes from other devices, in ms. Default 3000. */
  intervalMs?: number;
}

/**
 * Where removed series are marked: `<collection>/.removed/<series>`, an empty file. Other devices then leave a
 * removed series out of the names without reading it. (A series name can't start with a dot, so no clash.)
 */
const REMOVED_FOLDER = ".removed";

/** What `snapshot` gives for a series that is still being read. */
const LOADING: LoadedSeries<never> & { loading: true } = { points: [], problems: [], loading: true };

/**
 * A series collection, e.g. `prices` with one series per stock in `<app>/prices/<series>/devices/`.
 * The names come from the folders, without reading them; a series is read only when it is opened (by a
 * screen or a tool), then kept up to date with the others.
 */
export class LiveSeries<T> {
  private stores = new Map<string, SeriesStore<T>>();
  private loading = new Map<string, Promise<SeriesStore<T>>>();
  private folders: string[] = [];
  // The series marked as removed (see REMOVED_FOLDER), as last listed.
  private removed = new Set<string>();
  private namesValue: string[] = [];
  private listeners = new Set<() => void>();
  private stopPolling: (() => void) | undefined;
  private checks = new OneAtATime();

  constructor(private fs: FileSystem, readonly name: string, private options: LiveSeriesOptions<T>) {}

  /** The field that tells the points apart. */
  get key(): string {
    return this.options.key;
  }

  /** Lists the series, then keeps looking for changes. Does nothing if already started. */
  async start(): Promise<void> {
    if (this.stopPolling !== undefined) return;
    this.stopPolling = startPolling(this.name, this.options.intervalMs ?? 3000, () => this.refresh());
    await this.checks.run(() => this.listFolders());
    this.publish();
  }

  stop(): void {
    this.stopPolling?.();
    this.stopPolling = undefined;
  }

  /** Looks for new series and for changes in the open ones now. */
  refresh(): Promise<void> {
    return this.checks.run(async () => {
      let changed = await this.listFolders();
      for (const store of this.stores.values()) if (await store.refresh()) changed = true;
      // A series removed on one device while another added to it: whoever sees its points takes the mark away.
      for (const [series, store] of this.stores) if (store.snapshot().points.length > 0) await this.unmark(series);
      // After the series: one emptied on another device leaves the names.
      if (this.updateNames()) changed = true;
      if (changed) this.publish();
    });
  }

  /** The names of the series, sorted; a series read and found empty (e.g. removed) is left out. Same array until it changes. */
  names(): string[] {
    return this.namesValue;
  }

  /** The points of a series read so far, or `{ loading: true }` until it is read. Same object until it changes. */
  snapshot(series: string): LoadedSeries<T> & { loading?: true } {
    return this.stores.get(series)?.snapshot() ?? LOADING;
  }

  /** Calls `listener` whenever the names or an open series change. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads a series (once) and keeps it up to date. A series that doesn't exist yet is empty. */
  open(series: string): Promise<SeriesStore<T>> {
    checkSeriesName(series);
    let loading = this.loading.get(series);
    if (!loading) {
      const store = new SeriesStore(this.fs, `${this.name}/${series}`, this.options);
      loading = this.checks.run(async () => {
        await store.load();
        this.stores.set(series, store);
        this.updateNames();
        this.publish();
        return store;
      });
      loading.catch(() => this.loading.delete(series)); // try again on the next open
      this.loading.set(series, loading);
    }
    return loading;
  }

  /** Adds points to a series, creating it if needed. A point whose key exists replaces it. */
  async add(series: string, points: T[]): Promise<void> {
    const store = await this.open(series);
    const adding = store.add(points);
    this.updated();
    await adding;
    await this.checks.run(() => this.unmark(series));
  }

  async remove(series: string, keys: SeriesKey[]): Promise<void> {
    const store = await this.open(series);
    const removing = store.remove(keys);
    this.updated();
    await removing;
  }

  /** Removes every point of a series, on every device; the series leaves the names. */
  async removeSeries(series: string): Promise<void> {
    const store = await this.open(series);
    const removing = store.removeAll();
    this.updated();
    await removing;
    await this.checks.run(async () => {
      await this.fs.writeText(this.removedPath(series), "");
      this.removed.add(series);
    });
  }

  private removedPath(series: string): string {
    return `${this.name}/${REMOVED_FOLDER}/${series}`;
  }

  /** Takes away a series' removed mark, if it has one. */
  private async unmark(series: string): Promise<void> {
    if (!this.removed.has(series)) return;
    await this.fs.remove(this.removedPath(series));
    this.removed.delete(series);
  }

  /** A change made here is in memory at once, so screens don't wait for the disk. */
  private updated(): void {
    this.updateNames();
    this.publish();
  }

  /** Reads the folder names; gives true if they changed. */
  private async listFolders(): Promise<boolean> {
    let entries: FileEntry[];
    try {
      entries = await this.fs.list(this.name);
    } catch (error) {
      if (!(error instanceof FileNotFoundError)) throw error;
      entries = []; // no series yet
    }
    const folders = entries.filter((entry) => entry.kind === "folder" && SERIES_NAME.test(entry.name)).map((entry) => entry.name);
    // The marks are listed only when there are any, so a collection without removed series costs nothing more.
    const marked = entries.some((entry) => entry.name === REMOVED_FOLDER) ? await this.fs.list(`${this.name}/${REMOVED_FOLDER}`) : [];
    const removed = new Set(marked.filter((entry) => entry.kind === "file").map((entry) => entry.name));
    const changed = folders.join("\n") !== this.folders.join("\n") || [...removed].join("\n") !== [...this.removed].join("\n");
    this.folders = folders;
    this.removed = removed;
    return this.updateNames() || changed;
  }

  /**
   * The folders plus the series made here, without those read and empty, and without those marked removed
   * that aren't read here (for a read one, its points decide). Gives true if the names changed.
   */
  private updateNames(): boolean {
    const all = new Set([...this.folders, ...this.stores.keys()]);
    const shown = (series: string) => {
      const store = this.stores.get(series);
      return store ? store.snapshot().points.length > 0 : !this.removed.has(series);
    };
    const names = [...all].filter(shown).sort();
    if (names.join("\n") === this.namesValue.join("\n")) return false;
    this.namesValue = names;
    return true;
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }
}
