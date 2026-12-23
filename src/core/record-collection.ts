import type { z } from "zod";
import {
  DEVICES_FOLDER,
  formatDeviceFile,
  isPresent,
  mergeEntries,
  parseDeviceFile,
  valuesOf,
  type RecordEntries,
  type RecordEntry,
} from "./device-file.js";
import { FileNotFoundError, type FileSystem } from "./file-system.js";
import { HybridClock, SEED_STAMP } from "./hybrid-clock.js";
import { mapAtOnce } from "./map-at-once.js";
import { OneAtATime } from "./one-at-a-time.js";

/** A record as the app sees it: its fields plus its id. */
export type StoredRecord<T> = { id: string } & T;

/** Something that could not be loaded: a device file (`file`) or one record (`id`), and why. */
export interface RecordProblem {
  file?: string;
  id?: string;
  reason: string;
}

/** A device file found in the collection, with its modified time. */
export interface DeviceFileInfo {
  name: string;
  modified: number;
}

export interface LoadedRecords<T> {
  records: StoredRecord<T>[];
  problems: RecordProblem[];
}

export interface RecordCollectionOptions {
  /** Names this device's own file, e.g. "laptop-7f3a". */
  deviceId: string;
  /** Gives the change stamps. Default: a HybridClock for `deviceId`. */
  clock?: HybridClock;
  /** How many device files are read at the same time when loading. Default 8. */
  readAtOnce?: number;
}

/** Turns a failed schema check into one readable line, e.g. "title: expected string". */
export function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The records of one collection, stored as one file per device in `<folder>/devices/`.
 * This device only ever writes its own file, which holds everything it knows (its own changes and
 * those merged in from the other devices' files), so the sync tool never sees two writers.
 *
 * The records are kept in memory: call `load()` first. Polling other devices' files is done by
 * LiveRecords on top of this. T is the shape of a record's fields, described by the app's Zod schema.
 */
export class RecordCollection<T extends object> {
  private fileSystem: FileSystem;
  private folder: string;
  private schema: z.ZodType<T>;
  private deviceId: string;
  private clock: HybridClock;
  private readAtOnce: number;
  private entries: RecordEntries = new Map();
  // Broken device files, by file name.
  private fileProblems = new Map<string, string>();
  private loaded = false;
  // Whether `entries` holds something this device's file doesn't have yet.
  private unsaved = false;
  // Writes run one at a time: two saves would share a temp file.
  private writes = new OneAtATime();

  constructor(fileSystem: FileSystem, folder: string, schema: z.ZodType<T>, options: RecordCollectionOptions) {
    this.fileSystem = fileSystem;
    this.folder = folder;
    this.schema = schema;
    this.deviceId = options.deviceId;
    this.clock = options.clock ?? new HybridClock(options.deviceId);
    this.readAtOnce = options.readAtOnce ?? 8;
  }

  /** The file name of this device's own file. */
  get ownFile(): string {
    return `${this.deviceId}.json`;
  }

  /** Whether there are merged-in changes not yet written to this device's file. */
  get hasUnsavedChanges(): boolean {
    return this.unsaved;
  }

  /** Reads every device file and merges them. Call once before anything else. */
  async load(): Promise<void> {
    const files = await this.listDeviceFiles();
    const reads = await mapAtOnce(files, this.readAtOnce, (file) => this.readDeviceFile(file.name));
    for (let i = 0; i < files.length; i++) this.merge(files[i].name, reads[i]);
    this.loaded = true;
  }

  /** The device files and their modified times, without reading them. */
  async listDeviceFiles(): Promise<DeviceFileInfo[]> {
    let entries;
    try {
      entries = await this.fileSystem.list(this.devicesFolder());
    } catch (error) {
      if (error instanceof FileNotFoundError) return []; // nothing saved yet
      throw error;
    }
    // Only "<device>.json": this also skips leftover ".tmp" files from an interrupted save.
    return entries
      .filter((entry) => entry.kind === "file" && entry.name.endsWith(".json"))
      .map((entry) => ({ name: entry.name, modified: entry.modified }));
  }

  /**
   * Reads another device's file (by name) and merges it in. Gives whether anything changed.
   * A file that is gone is not an error: what it held stays, since this device's file has it too.
   */
  async absorb(name: string): Promise<boolean> {
    return this.merge(name, await this.readDeviceFile(name));
  }

  /** Forgets the problem of a device file that is gone. Gives whether there was one. */
  forgetFile(name: string): boolean {
    return this.fileProblems.delete(name);
  }

  /** The present records, plus the broken device files and records. */
  snapshot(): LoadedRecords<T> {
    const result: LoadedRecords<T> = { records: [], problems: [] };
    for (const [file, reason] of this.fileProblems) result.problems.push({ file: this.pathOf(file), reason });
    for (const [id, entry] of this.entries) {
      if (!isPresent(entry)) continue;
      const parsed = this.schema.safeParse(valuesOf(entry));
      if (parsed.success) result.records.push({ id, ...parsed.data });
      else result.problems.push({ id, reason: describeIssues(parsed.error) });
    }
    return result;
  }

  /** The record with this id, or undefined if there is none (or it is broken). */
  get(id: string): StoredRecord<T> | undefined {
    const entry = this.entries.get(id);
    if (!entry || !isPresent(entry)) return undefined;
    const parsed = this.schema.safeParse(valuesOf(entry));
    return parsed.success ? { id, ...parsed.data } : undefined;
  }

  /**
   * Creates the seed records (starting data with fixed ids) that this device has never heard of, and saves.
   * A record that exists, or existed and was deleted, on any device read so far is left alone. The seed's
   * fields carry the oldest possible stamp, so even a device that seeds before another device's delete has
   * reached it cannot bring a deleted seed back, and a seed never wins over a real edit. Throws, naming the
   * id, if a seed doesn't match the schema.
   */
  async seed(seeds: Record<string, T>): Promise<boolean> {
    this.requireLoaded();
    let added = false;
    for (const [id, fields] of Object.entries(seeds)) {
      if (this.entries.has(id)) continue;
      const parsed = this.schema.safeParse(fields);
      if (!parsed.success) throw new Error(`Seed "${id}": ${describeIssues(parsed.error)}`);
      const entry: RecordEntry = { fields: {} };
      for (const [name, value] of Object.entries(parsed.data as Record<string, unknown>)) {
        if (value !== undefined) entry.fields[name] = { value, at: SEED_STAMP };
      }
      this.entries.set(id, entry);
      added = true;
    }
    if (added) {
      this.unsaved = true;
      await this.save();
    }
    return added;
  }

  /** Adds a record and saves. Gives its new id. Throws if the fields don't match the schema. */
  async create(fields: T): Promise<string> {
    this.requireLoaded();
    const id = crypto.randomUUID();
    // A new id: every field is stored, including the schema's defaults.
    this.applyChanges(id, {}, fields, true);
    await this.save();
    return id;
  }

  /**
   * Sets the given fields of the record with this id, creating it if needed, and saves.
   * Used for records with a fixed id (a single). Throws if the result doesn't match the schema.
   */
  async put(id: string, changes: Partial<T>): Promise<void> {
    this.requireLoaded();
    const entry = this.entries.get(id);
    const current = entry && isPresent(entry) ? valuesOf(entry) : {};
    this.applyChanges(id, current, changes, false);
    await this.save();
  }

  /** Changes only the given fields and saves. Throws if the record is missing or the result is invalid. */
  async update(id: string, changes: Partial<T>): Promise<void> {
    this.requireLoaded();
    const entry = this.entries.get(id);
    if (!entry || !isPresent(entry)) throw new Error(`No record ${id}`);
    this.applyChanges(id, valuesOf(entry), changes, false);
    await this.save();
  }

  /** Deletes a record and saves. Does nothing if it is not there. */
  async remove(id: string): Promise<void> {
    this.requireLoaded();
    const entry = this.entries.get(id);
    if (!entry || !isPresent(entry)) return;
    entry.deleted = this.clock.next();
    this.unsaved = true;
    await this.save();
  }

  /** Writes this device's file if it lacks anything. The changes above call it themselves. */
  save(): Promise<void> {
    return this.writes.run(async () => {
      if (!this.unsaved) return; // an earlier save already wrote everything
      // Taken before the write: a change made meanwhile sets it again, so it is saved next time.
      this.unsaved = false;
      const path = this.pathOf(this.ownFile);
      const tempPath = `${path}.tmp`;
      try {
        await this.fileSystem.writeText(tempPath, formatDeviceFile(this.deviceId, this.entries));
        await this.fileSystem.rename(tempPath, path);
      } catch (error) {
        this.unsaved = true;
        throw error;
      }
    });
  }

  /**
   * Checks `{ ...current, ...changes }` against the schema, then stamps the fields that changed.
   * Only the fields named in `changes` are stamped (unless `allFields`): the schema's defaults for
   * the others are not a change, and must not win over another device's real value.
   * Done at once, in memory, so two changes right after each other build on each other.
   */
  private applyChanges(id: string, current: Record<string, unknown>, changes: Partial<T>, allFields: boolean): void {
    const parsed = this.schema.safeParse({ ...current, ...changes });
    if (!parsed.success) throw new Error(describeIssues(parsed.error));
    const next = parsed.data as Record<string, unknown>;
    const entry = this.entries.get(id) ?? { fields: {} };
    const names = allFields ? Object.keys(next) : Object.keys(changes);
    for (const name of names) {
      const field = entry.fields[name];
      const present = field !== undefined && field.value !== undefined && isPresent(entry);
      if (present && sameValue(field.value, next[name])) continue;
      if (!present && next[name] === undefined) continue;
      entry.fields[name] = next[name] === undefined ? { at: this.clock.next() } : { value: next[name], at: this.clock.next() };
    }
    this.entries.set(id, entry);
    this.unsaved = true;
  }

  /** Merges the result of reading one device file. Gives whether the records or problems changed. */
  private merge(name: string, read: RecordEntries | { problem: string } | undefined): boolean {
    if (read === undefined) return this.forgetFile(name);
    if ("problem" in read) {
      const changed = this.fileProblems.get(name) !== read.problem;
      this.fileProblems.set(name, read.problem);
      return changed;
    }
    const hadProblem = this.forgetFile(name);
    const { changed, newest } = mergeEntries(this.entries, read);
    if (newest !== undefined) this.clock.observe(newest);
    // Something new from another device: our own file should hold it too. (Our own file at load
    // is what we wrote, so merging it changes nothing.)
    if (changed && name !== this.ownFile) this.unsaved = true;
    return changed || hadProblem;
  }

  /** Reads one device file: its records, what is wrong with it, or undefined if it is gone. */
  private async readDeviceFile(name: string): Promise<RecordEntries | { problem: string } | undefined> {
    let text: string;
    try {
      text = await this.fileSystem.readText(this.pathOf(name));
    } catch (error) {
      if (error instanceof FileNotFoundError) return undefined;
      throw error;
    }
    try {
      return parseDeviceFile(text);
    } catch (error) {
      return { problem: (error as Error).message };
    }
  }

  private requireLoaded(): void {
    if (!this.loaded) throw new Error("Call load() before changing records");
  }

  private devicesFolder(): string {
    return this.folder === "" ? DEVICES_FOLDER : `${this.folder}/${DEVICES_FOLDER}`;
  }

  private pathOf(name: string): string {
    return `${this.devicesFolder()}/${name}`;
  }
}
