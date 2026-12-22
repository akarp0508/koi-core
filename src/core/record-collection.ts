import type { z } from "zod";
import { FileNotFoundError, type FileSystem } from "./file-system.js";
import { mapAtOnce } from "./map-at-once.js";
import { OneAtATime } from "./one-at-a-time.js";

/** A record as the app sees it: its fields plus the id (which is the file name). */
export type StoredRecord<T> = { id: string } & T;

/** A file that could not be loaded, and why. */
export interface RecordProblem {
  file: string;
  reason: string;
}

/** A record file found in the folder, with its modified time. */
export interface RecordFile {
  id: string;
  modified: number;
}

/** What reading one file gives: the record, or what is wrong with the file. */
export type ReadResult<T> = { record: StoredRecord<T> } | { problem: RecordProblem };

export interface RecordCollectionOptions {
  /** How many record files are read at the same time when loading. Default 8. */
  readAtOnce?: number;
}

export interface LoadedRecords<T> {
  records: StoredRecord<T>[];
  problems: RecordProblem[];
}

/** Turns a failed schema check into one readable line, e.g. "title: expected string". */
function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

/**
 * One folder of records, one JSON file per record (`<folder>/<id>.json`).
 * T is the shape of a record's fields, described by the app's Zod schema.
 */
export class RecordCollection<T extends object> {
  private fileSystem: FileSystem;
  private folder: string;
  private schema: z.ZodType<T>;
  // Changes run one at a time: two saves of one record would share a temp file, and two updates
  // would each start from the old record so that one change got lost.
  private changes = new OneAtATime();
  private readAtOnce: number;

  constructor(fileSystem: FileSystem, folder: string, schema: z.ZodType<T>, options: RecordCollectionOptions = {}) {
    this.fileSystem = fileSystem;
    this.folder = folder;
    this.schema = schema;
    this.readAtOnce = options.readAtOnce ?? 8;
  }

  /** Saves a new record and returns its generated id. Throws if the fields don't match the schema. */
  create(fields: T): Promise<string> {
    return this.changes.run(async () => {
      const valid = this.check(fields);
      const id = crypto.randomUUID();
      await this.save(id, valid);
      return id;
    });
  }

  /** The record with this id, or undefined if there is none. Throws if its file is broken. */
  async get(id: string): Promise<StoredRecord<T> | undefined> {
    try {
      return { id, ...(await this.load(id)) };
    } catch (error) {
      if (error instanceof FileNotFoundError) return undefined;
      throw error;
    }
  }

  /** The id and modified time of every record file, without reading the files. */
  async listFiles(): Promise<RecordFile[]> {
    let entries;
    try {
      entries = await this.fileSystem.list(this.folder);
    } catch (error) {
      if (error instanceof FileNotFoundError) return []; // nothing saved yet
      throw error;
    }
    const files: RecordFile[] = [];
    for (const entry of entries) {
      // Only "<id>.json": this also skips leftover "<id>.json.tmp" files from an interrupted save.
      if (entry.kind !== "file" || !entry.name.endsWith(".json")) continue;
      files.push({ id: entry.name.slice(0, -".json".length), modified: entry.modified });
    }
    return files;
  }

  /** Reads one record file. Gives the record or what is wrong with the file; undefined if it is gone. */
  async read(id: string): Promise<ReadResult<T> | undefined> {
    try {
      return { record: { id, ...(await this.load(id)) } };
    } catch (error) {
      if (error instanceof FileNotFoundError) return undefined;
      return { problem: { file: this.pathOf(id), reason: (error as Error).message } };
    }
  }

  /** All records, plus the files that were skipped because they are broken. */
  async list(): Promise<LoadedRecords<T>> {
    const result: LoadedRecords<T> = { records: [], problems: [] };
    const files = await this.listFiles();
    const reads = await mapAtOnce(files, this.readAtOnce, (file) => this.read(file.id));
    for (const read of reads) {
      if (!read) continue; // deleted while we were listing
      if ("record" in read) result.records.push(read.record);
      else result.problems.push(read.problem);
    }
    return result;
  }

  /** Changes only the given fields. Throws if the record is missing or the result is invalid. */
  update(id: string, changes: Partial<T>): Promise<void> {
    return this.changes.run(async () => {
      const current = await this.load(id); // read inside our turn, so it includes the previous change
      await this.save(id, this.check({ ...current, ...changes }));
    });
  }

  remove(id: string): Promise<void> {
    return this.changes.run(() => this.fileSystem.remove(this.pathOf(id)));
  }

  private pathOf(id: string): string {
    return `${this.folder}/${id}.json`;
  }

  /** Reads and checks one record file. Throws FileNotFoundError, or an Error saying what is wrong. */
  private async load(id: string): Promise<T> {
    const text = await this.fileSystem.readText(this.pathOf(id));
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error("not valid JSON");
    }
    return this.check(json);
  }

  private check(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (!result.success) throw new Error(describeIssues(result.error));
    return result.data;
  }

  /** Writes to a temp file and renames it, so nobody ever sees a half-written record. */
  private async save(id: string, fields: T): Promise<void> {
    const path = this.pathOf(id);
    const tempPath = `${path}.tmp`;
    await this.fileSystem.writeText(tempPath, JSON.stringify(fields, null, 2) + "\n");
    await this.fileSystem.rename(tempPath, path);
  }
}
