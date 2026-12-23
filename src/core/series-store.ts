import type { z } from "zod";
import { FileNotFoundError, tempPathFor, type FileSystem } from "./file-system.js";
import type { HybridClock } from "./hybrid-clock.js";
import { OneAtATime } from "./one-at-a-time.js";
import { describeIssues } from "./record-collection.js";
import { compareKeys, formatSeriesLine, keyId, lineWins, parseSeriesFile, type SeriesKey, type SeriesLine } from "./series-file.js";

/** Picks some points of a series: by key (`from` and `to` included), then the `last` few of those. */
export interface SeriesRange {
  from?: SeriesKey;
  to?: SeriesKey;
  last?: number;
}

export interface SeriesProblem {
  file: string;
  reason: string;
}

export interface LoadedSeries<T> {
  /** The points, sorted by key. */
  points: T[];
  problems: SeriesProblem[];
}

export interface SeriesStoreOptions<T> {
  deviceId: string;
  clock: HybridClock;
  schema: z.ZodType<T>;
  /** The field that tells points apart, e.g. "at". */
  key: string;
}

/** A device file as last read: the newest line per key, and how many lines it has. */
interface DeviceFile {
  modified: number;
  lines: Map<string, SeriesLine>;
  lineCount: number;
  /** Lines that couldn't be read, and points that don't match the schema. */
  problems: string[];
}

/** Below this many lines a file is never rewritten, so small series don't rewrite on every change. */
const COMPACT_FROM_LINES = 16;

/**
 * One series of a series collection, e.g. `prices/AAPL`: a file per device in `<folder>/devices/`,
 * `<device>.jsonl`. This device only appends its own changes to its own file; the points are the newest line
 * per key over all the files. When more than half of this device's lines are replaced ones, its file is
 * rewritten without them.
 */
export class SeriesStore<T> {
  private files = new Map<string, DeviceFile>();
  private merged = new Map<string, SeriesLine>();
  private snapshotValue: LoadedSeries<T> = { points: [], problems: [] };
  private writes = new OneAtATime();
  private loaded = false;

  constructor(private fs: FileSystem, readonly folder: string, private options: SeriesStoreOptions<T>) {}

  private get devicesFolder() {
    return `${this.folder}/devices`;
  }

  private get ownFile() {
    return `${this.options.deviceId}.jsonl`;
  }

  /** Reads every device's file. */
  async load(): Promise<void> {
    for (const entry of await this.deviceFiles()) this.files.set(entry.name, await this.readFile(entry.name, entry.modified));
    this.loaded = true;
    this.rebuild();
  }

  /** Reads the other devices' files that changed since the last look. Gives true if the points changed. */
  async refresh(): Promise<boolean> {
    const entries = (await this.deviceFiles()).filter((entry) => entry.name !== this.ownFile);
    const present = new Set(entries.map((entry) => entry.name));
    let changed = false;
    for (const name of [...this.files.keys()]) {
      if (name === this.ownFile || present.has(name)) continue;
      this.files.delete(name); // a removed device file takes its points with it
      changed = true;
    }
    for (const entry of entries) {
      if (this.files.get(entry.name)?.modified === entry.modified) continue;
      this.files.set(entry.name, await this.readFile(entry.name, entry.modified));
      changed = true;
    }
    if (changed) this.rebuild();
    return changed;
  }

  /** The points and problems; the same object until something changes. */
  snapshot(): LoadedSeries<T> {
    return this.snapshotValue;
  }

  /** Whether `load` has finished. */
  get isLoaded(): boolean {
    return this.loaded;
  }

  /** The point with this key, or undefined. */
  get(key: SeriesKey): T | undefined {
    return this.merged.get(keyId(key))?.fields as T | undefined;
  }

  /**
   * Adds points (a point whose key exists replaces it). All are checked first: if one doesn't match the
   * schema, nothing is added and it throws.
   */
  async add(points: T[]): Promise<void> {
    const lines = points.map((point) => {
      const parsed = this.options.schema.safeParse(point);
      if (!parsed.success) throw new Error(`Point ${JSON.stringify(point)}: ${describeIssues(parsed.error)}`);
      const fields = parsed.data as Record<string, unknown>;
      const key = fields[this.options.key];
      if (typeof key !== "string" && typeof key !== "number") throw new Error(`A point needs "${this.options.key}" as text or a number`);
      return { key, fields } as Omit<SeriesLine, "stamp">;
    });
    await this.write(lines.map((line) => ({ ...line, stamp: this.options.clock.next() })));
  }

  /** Removes the points with these keys (from every device). Keys that aren't there are skipped. */
  async remove(keys: SeriesKey[]): Promise<void> {
    const present = keys.filter((key) => this.merged.get(keyId(key))?.fields);
    await this.write(present.map((key) => ({ key, stamp: this.options.clock.next() })));
  }

  /** Removes every point. */
  async removeAll(): Promise<void> {
    await this.remove([...this.merged.values()].filter((line) => line.fields).map((line) => line.key));
  }

  /** Appends the lines to this device's file (in memory at once), then rewrites the file if it is mostly replaced lines. */
  private async write(lines: SeriesLine[]): Promise<void> {
    if (lines.length === 0) return;
    if (!this.loaded) throw new Error(`The series ${this.folder} is not loaded yet`);
    const own = this.files.get(this.ownFile) ?? { modified: 0, lines: new Map(), lineCount: 0, problems: [] };
    this.files.set(this.ownFile, own);
    for (const line of lines) own.lines.set(keyId(line.key), line);
    own.lineCount += lines.length;
    this.rebuild();

    const path = `${this.devicesFolder}/${this.ownFile}`;
    const text = lines.map((line) => formatSeriesLine(line, this.options.key)).join("");
    await this.writes.run(async () => {
      if (own.lineCount >= COMPACT_FROM_LINES && own.lineCount > 2 * own.lines.size) {
        // Only this device's newest line per key: removals stay, they also hide other devices' points.
        const kept = [...own.lines.values()].sort((a, b) => compareKeys(a.key, b.key));
        const temp = tempPathFor(path);
        await this.fs.writeText(temp, kept.map((line) => formatSeriesLine(line, this.options.key)).join(""));
        await this.fs.rename(temp, path);
        own.lineCount = kept.length;
      } else {
        await this.fs.appendText(path, text);
      }
    });
  }

  private async deviceFiles() {
    try {
      const entries = await this.fs.list(this.devicesFolder);
      return entries.filter((entry) => entry.kind === "file" && entry.name.endsWith(".jsonl"));
    } catch (error) {
      if (error instanceof FileNotFoundError) return []; // nothing written yet
      throw error;
    }
  }

  private async readFile(name: string, modified: number): Promise<DeviceFile> {
    const text = await this.fs.readText(`${this.devicesFolder}/${name}`);
    const parsed = parseSeriesFile(text, this.options.key);
    const file: DeviceFile = { modified, lines: new Map(), lineCount: parsed.lines.length + parsed.broken, problems: [] };
    if (parsed.broken > 0) file.problems.push(`${parsed.broken} ${parsed.broken === 1 ? "line" : "lines"} could not be read`);
    for (const line of parsed.lines) {
      this.options.clock.observe(line.stamp);
      if (line.fields) {
        const checked = this.options.schema.safeParse(line.fields);
        if (!checked.success) {
          file.problems.push(`point ${JSON.stringify(line.key)}: ${describeIssues(checked.error)}`);
          continue;
        }
        line.fields = checked.data as Record<string, unknown>;
      }
      const known = file.lines.get(keyId(line.key));
      if (!known || lineWins(line, known)) file.lines.set(keyId(line.key), line);
    }
    // A text file appended to by hand may lack its last line break; the next append must not join onto it.
    if (name === this.ownFile && text !== "" && !text.endsWith("\n")) await this.fs.appendText(`${this.devicesFolder}/${name}`, "\n");
    return file;
  }

  /** The newest line per key over all files, and the snapshot from it. */
  private rebuild(): void {
    this.merged = new Map();
    const problems: SeriesProblem[] = [];
    for (const [name, file] of this.files) {
      for (const reason of file.problems) problems.push({ file: `${this.devicesFolder}/${name}`, reason });
      for (const [id, line] of file.lines) {
        const known = this.merged.get(id);
        if (!known || lineWins(line, known)) this.merged.set(id, line);
      }
    }
    const points = [...this.merged.values()].filter((line) => line.fields).sort((a, b) => compareKeys(a.key, b.key));
    this.snapshotValue = { points: points.map((line) => line.fields as T), problems };
  }
}

/** The points of `points` (sorted by key) within `range`. */
export function pointsInRange<T>(points: T[], keyField: string, range: SeriesRange = {}): T[] {
  const keyOf = (point: T) => (point as Record<string, SeriesKey>)[keyField];
  let picked = points;
  if (range.from !== undefined) picked = picked.filter((point) => compareKeys(keyOf(point), range.from!) >= 0);
  if (range.to !== undefined) picked = picked.filter((point) => compareKeys(keyOf(point), range.to!) <= 0);
  if (range.last !== undefined) picked = picked.slice(Math.max(0, picked.length - range.last));
  return picked;
}
