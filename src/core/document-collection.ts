import { z } from "zod";
import { formatDocument, parseDocument } from "./document-file.js";
import { FileNotFoundError, tempPathFor, type FileSystem } from "./file-system.js";
import { mapAtOnce } from "./map-at-once.js";
import { OneAtATime } from "./one-at-a-time.js";
import { describeIssues } from "./record-collection.js";

/** A document as the app sees it: its id, its header fields and its Markdown body. */
export type StoredDocument<T> = { id: string; body: string } & T;

/** A file that could not be used as a document, and why. */
export interface DocumentProblem {
  file: string;
  reason: string;
}

export interface LoadedDocuments<T> {
  documents: StoredDocument<T>[];
  problems: DocumentProblem[];
}

/** A document file found in the collection, with its modified time. */
export interface DocumentFileInfo {
  name: string;
  modified: number;
}

/** Names that are not header fields: the file name is the id and the text under the header is the body. */
export const RESERVED_DOCUMENT_FIELDS = ["id", "body"];

const ID_PATTERN = /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}$/;
// What sync tools name the copy they keep when two devices changed a file (Syncthing, Dropbox).
const CONFLICT_PATTERN = /\.sync-conflict-|conflicted copy/i;

/** Whether `id` can be a document id: safe in a file name on every system. */
export function isValidDocumentId(id: string): boolean {
  return ID_PATTERN.test(id) && !id.endsWith(".") && !id.includes("..") && !CONFLICT_PATTERN.test(id);
}

/**
 * The documents of one collection: one Markdown file each, `<folder>/<id>.md`, with the fields in a YAML
 * header and the text under it as the body. The file is the document: the newest save wins, and a
 * conflict copy left by a sync tool is never used as data but reported as a problem.
 *
 * The documents are kept in memory: call `load()` first. Polling for changes is done by the live layer on
 * top of this. T is the shape of the header fields, described by the app's Zod schema (it must not use the
 * names `id` or `body`).
 */
export class DocumentCollection<T extends object> {
  private documents = new Map<string, { fields: T; body: string }>();
  // Unusable files by file name.
  private fileProblems = new Map<string, string>();
  private loaded = false;
  // Writes run one at a time: two saves of one document would share a temp file.
  private writes = new OneAtATime();

  constructor(
    private fileSystem: FileSystem,
    /** The collection's folder, e.g. "notes". */
    readonly folder: string,
    private schema: z.ZodType<T>,
    private readAtOnce = 8,
  ) {
    if (schema instanceof z.ZodObject) {
      const clash = RESERVED_DOCUMENT_FIELDS.find((name) => name in schema.shape);
      if (clash) throw new Error(`A document's fields can't be called "${clash}": the file name is the id and the text under the header is the body`);
    }
  }

  /** Reads every document file. Call once before anything else. */
  async load(): Promise<void> {
    const files = await this.listFiles();
    await mapAtOnce(files, this.readAtOnce, (file) => this.reloadFile(file.name));
    this.loaded = true;
  }

  /** The document files (`.md`, not conflict copies or leftover temp files) and their modified times, without reading them. */
  async listFiles(): Promise<DocumentFileInfo[]> {
    let entries;
    try {
      entries = await this.fileSystem.list(this.folder);
    } catch (error) {
      if (error instanceof FileNotFoundError) return []; // nothing saved yet
      throw error;
    }
    return entries.filter((entry) => entry.kind === "file" && entry.name.endsWith(".md")).map((entry) => ({ name: entry.name, modified: entry.modified }));
  }

  /**
   * Reads one document file again (after another device changed it) and replaces what was known.
   * A file that is gone removes its document. Gives whether anything changed.
   */
  async reloadFile(name: string): Promise<boolean> {
    const before = this.stateOf(name);
    const id = name.slice(0, -".md".length);
    this.fileProblems.delete(name);
    if (CONFLICT_PATTERN.test(name)) {
      this.fileProblems.set(name, "a copy that a sync tool made because two devices changed the document; compare it with the original and delete one");
      return before !== this.stateOf(name);
    }
    if (!isValidDocumentId(id)) {
      this.documents.delete(id);
      this.fileProblems.set(name, "the file name can't be an id (use letters, digits, - and _)");
      return before !== this.stateOf(name);
    }
    let text: string;
    try {
      text = await this.fileSystem.readText(this.path(name));
    } catch (error) {
      if (error instanceof FileNotFoundError) {
        this.documents.delete(id);
        return before !== this.stateOf(name);
      }
      throw error;
    }
    try {
      const { fields, body } = parseDocument(text);
      const parsed = this.schema.safeParse(fields);
      if (parsed.success) this.documents.set(id, { fields: parsed.data, body });
      else {
        this.documents.delete(id);
        this.fileProblems.set(name, describeIssues(parsed.error));
      }
    } catch (error) {
      this.documents.delete(id);
      this.fileProblems.set(name, error instanceof Error ? error.message : String(error));
    }
    return before !== this.stateOf(name);
  }

  /** Forgets a file that is gone: its document, or its problem. Gives whether anything changed. */
  forgetFile(name: string): boolean {
    const before = this.stateOf(name);
    this.documents.delete(name.slice(0, -".md".length));
    this.fileProblems.delete(name);
    return before !== this.stateOf(name);
  }

  /** The usable documents (in a fixed order, by id) and the unusable files. */
  snapshot(): LoadedDocuments<T> {
    const documents = [...this.documents]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, { fields, body }]) => ({ id, ...fields, body }) as StoredDocument<T>);
    const problems = [...this.fileProblems].map(([name, reason]) => ({ file: this.path(name), reason }));
    return { documents, problems };
  }

  get(id: string): StoredDocument<T> | undefined {
    const found = this.documents.get(id);
    return found && ({ id, ...found.fields, body: found.body } as StoredDocument<T>);
  }

  /**
   * Adds a document and saves. `id` may be given (it becomes the file name); otherwise a random one is made.
   * Gives the id. Throws if the id is not allowed or already used, or the fields don't match the schema.
   */
  async create(input: T & { id?: string; body?: string }): Promise<string> {
    this.requireLoaded();
    const { id: given, body = "", ...rest } = input as { id?: string; body?: string };
    const id = given ?? crypto.randomUUID();
    if (!isValidDocumentId(id)) throw new Error(`"${id}" can't be a document id: use letters, digits, - and _ (a . inside is fine)`);
    if (this.documents.has(id) || this.fileProblems.has(`${id}.md`)) throw new Error(`There is already a document "${id}"`);
    const fields = this.schema.parse(rest);
    await this.write(id, fields, body);
    return id;
  }

  /** Changes only the given fields (and/or the body) and saves. Throws if the document is missing or the result is invalid. */
  async update(id: string, changes: Partial<T> & { body?: string }): Promise<void> {
    this.requireLoaded();
    const current = this.documents.get(id);
    if (!current) throw new Error(`No document ${id}`);
    const { body = current.body, ...fieldChanges } = changes as { body?: string };
    const fields = this.schema.parse({ ...current.fields, ...fieldChanges });
    await this.write(id, fields, body);
  }

  /** Deletes the document's file. Does nothing if it is not there. */
  async remove(id: string): Promise<void> {
    this.requireLoaded();
    if (!this.documents.delete(id)) return;
    await this.writes.run(() => this.fileSystem.remove(this.path(`${id}.md`)));
  }

  /** Saves carefully (temp file, then rename) and then remembers the document. */
  private write(id: string, fields: T, body: string): Promise<void> {
    return this.writes.run(async () => {
      const path = this.path(`${id}.md`);
      const tempPath = tempPathFor(path);
      await this.fileSystem.writeText(tempPath, formatDocument(fields as Record<string, unknown>, body));
      await this.fileSystem.rename(tempPath, path);
      this.documents.set(id, { fields, body });
    });
  }

  private path(name: string): string {
    return this.folder === "" ? name : `${this.folder}/${name}`;
  }

  /** What is known about a file, to tell whether reloading it changed anything. */
  private stateOf(name: string): string {
    const id = name.slice(0, -".md".length);
    return JSON.stringify([this.documents.get(id) ?? null, this.fileProblems.get(name) ?? null]);
  }

  private requireLoaded(): void {
    if (!this.loaded) throw new Error("Call load() first");
  }
}
