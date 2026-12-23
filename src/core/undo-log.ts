import { keyId, type SeriesKey } from "./series-file.js";
import type { DocumentsHandle, LiveCollections, RecordsHandle, SeriesHandle, SingleHandle, ToolContext } from "./tools.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */

type Fields = Record<string, unknown>;

/** One change a tool made through its `collections` handles, with what was there before. */
export type RecordedChange =
  | { collection: string; kind: "create"; id: string; after: Fields }
  | { collection: string; kind: "update"; id: string; before: Fields; after: Fields }
  | { collection: string; kind: "remove"; id: string; before: Fields }
  | { collection: string; kind: "single"; before: Fields; after: Fields }
  /** A point of a series added, replaced or removed: `before` or `after` is undefined when there was none. */
  | { collection: string; kind: "series"; series: string; key: SeriesKey; before?: Fields; after?: Fields }
  /** A whole document (fields and body) before and after: undefined when it didn't exist. */
  | { collection: string; kind: "document"; id: string; before?: Fields; after?: Fields };

/** One agent tool call that changed data: one undo step. */
export interface UndoStep {
  id: number;
  tool: string;
  input: unknown;
  /** The tool's sentence for it (as in the approval dialog), or undefined. */
  summary: string | undefined;
  /** When it ran, in ms since 1970. */
  at: number;
  changes: RecordedChange[];
}

/** What undoing gave: how many changes were put back, and what was kept because it changed again since. */
export interface UndoResult {
  undone: number;
  /** E.g. `title of "cards" abc was changed since, kept`. */
  kept: string[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const withoutId = ({ id: _id, ...fields }: Fields) => fields;

/**
 * The changes AI agents made on this device, until the app closes: one step per tool call that changed
 * something. Undo puts the values from before back as normal edits, but leaves any field that was changed
 * again since (by the user or another device) and says so.
 */
export class UndoLog {
  private steps: UndoStep[] = [];
  private nextId = 1;
  private listeners = new Set<() => void>();

  constructor(private live: LiveCollections, private now: () => number = Date.now) {}

  /**
   * Handles like a tool's `collections` that note every change into `changes`. A tool call gets its own,
   * so two calls at the same time never mix their changes.
   */
  recordingContext(base: ToolContext<any>, changes: RecordedChange[]): ToolContext<any> {
    const collections: Record<string, unknown> = {};
    for (const [name, handle] of Object.entries(base.collections as Record<string, RecordsHandle<any> | SingleHandle<any>>)) {
      collections[name] = this.live.singles.has(name)
        ? recordingSingle(name, handle as SingleHandle<any>, changes)
        : this.live.series?.has(name)
          ? recordingSeries(name, handle as unknown as SeriesHandle<any>, this.live.series.get(name)!.key, changes)
          : this.live.documents?.has(name)
            ? recordingDocuments(name, handle as unknown as DocumentsHandle<any>, changes)
            : recordingRecords(name, handle as RecordsHandle<any>, changes);
    }
    return { collections } as ToolContext<any>;
  }

  /** Adds a tool call's changes as one step (nothing when it changed nothing). */
  add(tool: string, input: unknown, summary: string | undefined, changes: RecordedChange[]): void {
    if (changes.length === 0) return;
    this.steps = [{ id: this.nextId++, tool, input, summary, at: this.now(), changes }, ...this.steps];
    this.publish();
  }

  /** The steps, newest first. Same array until something changes. */
  getSnapshot(): UndoStep[] {
    return this.steps;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Undoes one step and takes it off the list. */
  async undo(stepId: number): Promise<UndoResult> {
    const step = this.steps.find((candidate) => candidate.id === stepId);
    if (!step) return { undone: 0, kept: [] };
    this.steps = this.steps.filter((candidate) => candidate !== step);
    this.publish();
    const result: UndoResult = { undone: 0, kept: [] };
    // Newest change first, so a record a tool created and then changed is handled in the right order.
    for (const change of [...step.changes].reverse()) await this.undoChange(change, result);
    return result;
  }

  /** Undoes the step `stepId` and every newer one, newest first. */
  async undoSince(stepId: number): Promise<UndoResult> {
    const newer = this.steps.filter((step) => step.id >= stepId); // newest first
    const total: UndoResult = { undone: 0, kept: [] };
    for (const step of newer) {
      const result = await this.undo(step.id);
      total.undone += result.undone;
      total.kept.push(...result.kept);
    }
    return total;
  }

  /** The newest step, or undefined. */
  newest(): UndoStep | undefined {
    return this.steps[0];
  }

  private async undoChange(change: RecordedChange, result: UndoResult): Promise<void> {
    if (change.kind === "series") {
      const live = this.live.series?.get(change.collection);
      if (!live) return;
      const current = (await live.open(change.series)).get(change.key);
      if (!same(current, change.after)) {
        result.kept.push(`the point ${JSON.stringify(change.key)} of "${change.collection}" ${change.series} was changed since, kept`);
        return;
      }
      if (change.before) await live.add(change.series, [change.before]);
      else await live.remove(change.series, [change.key]);
      result.undone++;
      return;
    }
    if (change.kind === "document") {
      const documents = this.live.documents?.get(change.collection);
      if (!documents) return;
      const current = documents.get(change.id);
      // A document is put back whole, so only if it is still exactly what the tool left.
      if (!same(current && withoutId(current), change.after)) {
        result.kept.push(`the document "${change.collection}" ${change.id} was changed since, kept`);
        return;
      }
      if (!change.before) await documents.remove(change.id);
      else if (current) await documents.update(change.id, { ...cleared(change.after), ...change.before });
      else await documents.create({ ...change.before, id: change.id });
      result.undone++;
      return;
    }
    if (change.kind === "single") {
      const single = this.live.singles.get(change.collection);
      if (!single) return;
      const current = single.getSnapshot().value as Fields;
      const back = this.restorable(change.after, change.before, current, `"${change.collection}"`, result);
      if (Object.keys(back).length > 0) await single.update(back);
      return;
    }
    const records = this.live.records.get(change.collection);
    if (!records) return;
    const record = records.getSnapshot().records.find((candidate) => candidate.id === change.id) as Fields | undefined;
    const where = `"${change.collection}" ${change.id}`;

    if (change.kind === "create") {
      if (!record) return; // deleted since: nothing to undo
      if (!same(withoutId(record), change.after)) {
        result.kept.push(`the record ${where} was edited since, kept`);
        return;
      }
      await records.remove(change.id);
      result.undone++;
    } else if (change.kind === "remove") {
      if (record) {
        result.kept.push(`the record ${where} is back already, kept`);
        return;
      }
      await records.put(change.id, change.before);
      result.undone++;
    } else {
      if (!record) {
        result.kept.push(`the record ${where} was deleted since, kept`);
        return;
      }
      const back = this.restorable(change.after, change.before, record, where, result);
      if (Object.keys(back).length > 0) await records.update(change.id, back);
    }
  }

  /** The `before` values of the fields that still hold what the tool wrote; notes the others as kept. */
  private restorable(after: Fields, before: Fields, current: Fields, where: string, result: UndoResult): Fields {
    const back: Fields = {};
    for (const [field, written] of Object.entries(after)) {
      if (same(current[field], written)) {
        back[field] = before[field];
        result.undone++;
      } else {
        result.kept.push(`${field} of ${where} was changed since, kept`);
      }
    }
    return back;
  }

  private publish(): void {
    for (const listener of this.listeners) listener();
  }
}

function recordingRecords(name: string, handle: RecordsHandle<any>, changes: RecordedChange[]): RecordsHandle<any> {
  return {
    list: () => handle.list(),
    get: (id) => handle.get(id),
    async create(fields) {
      const id = await handle.create(fields);
      changes.push({ collection: name, kind: "create", id, after: withoutId(handle.get(id) ?? fields) });
      return id;
    },
    async update(id, update) {
      const old = handle.get(id);
      await handle.update(id, update);
      if (!old) return;
      const now = handle.get(id) ?? old;
      const before: Fields = {};
      const after: Fields = {};
      for (const field of Object.keys(update)) {
        if (same(old[field], now[field])) continue; // not really changed
        before[field] = old[field];
        after[field] = now[field];
      }
      if (Object.keys(after).length > 0) changes.push({ collection: name, kind: "update", id, before, after });
    },
    async remove(id) {
      const old = handle.get(id);
      await handle.remove(id);
      if (old) changes.push({ collection: name, kind: "remove", id, before: withoutId(old) });
    },
  };
}

function recordingSingle(name: string, handle: SingleHandle<any>, changes: RecordedChange[]): SingleHandle<any> {
  return {
    get: () => handle.get(),
    async update(update) {
      const old = handle.get() as Fields;
      await handle.update(update);
      const now = handle.get() as Fields;
      const before: Fields = {};
      const after: Fields = {};
      for (const field of Object.keys(update)) {
        if (same(old[field], now[field])) continue;
        before[field] = old[field];
        after[field] = now[field];
      }
      if (Object.keys(after).length > 0) changes.push({ collection: name, kind: "single", before, after });
    },
  };
}

/** Every field of `fields` set to undefined: so fields a tool added are taken away again when undoing. */
const cleared = (fields: Fields = {}) => Object.fromEntries(Object.keys(fields).map((key) => [key, undefined]));

/** Notes each document a change touches, whole, before and after. */
function recordingDocuments(name: string, handle: DocumentsHandle<any>, changes: RecordedChange[]): DocumentsHandle<any> {
  const state = (id: string) => {
    const document = handle.get(id);
    return document && withoutId(document);
  };
  const noting = async (id: string, change: () => Promise<void>) => {
    const before = state(id);
    await change();
    const after = state(id);
    if (!same(before, after)) changes.push({ collection: name, kind: "document", id, before, after });
  };
  return {
    list: () => handle.list(),
    get: (id) => handle.get(id),
    async create(input) {
      const id = await handle.create(input);
      changes.push({ collection: name, kind: "document", id, after: state(id) });
      return id;
    },
    update: (id, update) => noting(id, () => handle.update(id, update)),
    remove: (id) => noting(id, () => handle.remove(id)),
  };
}

/** Notes, for every point a series change touches, what it was before and after. */
function recordingSeries(name: string, handle: SeriesHandle<any>, key: string, changes: RecordedChange[]): SeriesHandle<any> {
  const byKey = (points: Fields[]) => new Map(points.map((point) => [keyId(point[key] as SeriesKey), point]));
  // Runs `change`, then notes each of `keys` whose point it changed.
  const noting = async (series: string, keys: SeriesKey[], change: () => Promise<void>) => {
    const old = byKey(await handle.points(series));
    await change();
    const now = byKey(await handle.points(series));
    for (const pointKey of new Map(keys.map((each) => [keyId(each), each])).values()) {
      const before = old.get(keyId(pointKey));
      const after = now.get(keyId(pointKey));
      if (!same(before, after)) changes.push({ collection: name, kind: "series", series, key: pointKey, before, after });
    }
  };
  return {
    names: () => handle.names(),
    points: (series, range) => handle.points(series, range),
    add: (series, points) => noting(series, points.map((point: Fields) => point[key] as SeriesKey), () => handle.add(series, points)),
    remove: (series, keys) => noting(series, keys, () => handle.remove(series, keys)),
    async removeSeries(series) {
      const keys = (await handle.points(series)).map((point: Fields) => point[key] as SeriesKey);
      await noting(series, keys, () => handle.removeSeries(series));
    },
  };
}

/**
 * Which undo step each chat tool line made, by message id. A line matches the oldest step not matched yet
 * with the same tool and input (the chat and the agent server see the same call, but share no id).
 */
export function undoStepsOfLines(lines: { id: string; tool?: { name: string; input?: unknown } }[], steps: UndoStep[]): Map<string, UndoStep> {
  const left = [...steps].reverse(); // oldest first, like the chat
  const found = new Map<string, UndoStep>();
  for (const line of lines) {
    if (!line.tool || line.tool.input === undefined) continue;
    const index = left.findIndex((step) => step.tool === line.tool!.name && same(step.input, line.tool!.input));
    if (index === -1) continue;
    found.set(line.id, left[index]);
    left.splice(index, 1);
  }
  return found;
}

/** A step in one line for the user: its sentence, or the tool's name. */
export function describeStep(step: UndoStep): string {
  return step.summary ?? `Used ${step.tool}`;
}

/** "just now", "2 min ago", "3 h ago". */
export function timeAgo(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  return `${Math.floor(minutes / 60)} h ago`;
}

/** What an undo kept, in one sentence for the user, or undefined when everything was put back. */
export function describeKept(result: UndoResult): string | undefined {
  return result.kept.length === 0 ? undefined : `Undone, except: ${result.kept.join("; ")}.`;
}
