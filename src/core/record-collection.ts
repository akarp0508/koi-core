import type { z } from "zod";
import { FileNotFoundError, type FileSystem } from "./file-system.js";

/** A record as the app sees it: its fields plus the id (which is the file name). */
export type StoredRecord<T> = { id: string } & T;

/** A file that could not be loaded, and why. */
export interface RecordProblem {
  file: string;
  reason: string;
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

  constructor(fileSystem: FileSystem, folder: string, schema: z.ZodType<T>) {
    this.fileSystem = fileSystem;
    this.folder = folder;
    this.schema = schema;
  }

  /** Saves a new record and returns its generated id. Throws if the fields don't match the schema. */
  async create(fields: T): Promise<string> {
    const valid = this.check(fields);
    const id = crypto.randomUUID();
    await this.save(id, valid);
    return id;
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

  /** All records, plus the files that were skipped because they are broken. */
  async list(): Promise<LoadedRecords<T>> {
    const result: LoadedRecords<T> = { records: [], problems: [] };
    let entries;
    try {
      entries = await this.fileSystem.list(this.folder);
    } catch (error) {
      if (error instanceof FileNotFoundError) return result; // nothing saved yet
      throw error;
    }
    for (const entry of entries) {
      // Only "<id>.json": this also skips leftover "<id>.json.tmp" files from an interrupted save.
      if (entry.kind !== "file" || !entry.name.endsWith(".json")) continue;
      const id = entry.name.slice(0, -".json".length);
      try {
        result.records.push({ id, ...(await this.load(id)) });
      } catch (error) {
        result.problems.push({ file: this.pathOf(id), reason: (error as Error).message });
      }
    }
    return result;
  }

  /** Changes only the given fields. Throws if the record is missing or the result is invalid. */
  async update(id: string, changes: Partial<T>): Promise<void> {
    const current = await this.load(id);
    await this.save(id, this.check({ ...current, ...changes }));
  }

  async remove(id: string): Promise<void> {
    await this.fileSystem.remove(this.pathOf(id));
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
