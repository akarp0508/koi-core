import type { z } from "zod";
import type { LiveRecords } from "./live-records.js";
import type { LoadedRecords } from "./record-collection.js";

/** The fixed id of a single's one record. */
export const SINGLE_ID = "value";

export interface SingleSnapshot<T> {
  /** The current value: the saved one, or the schema's defaults if nothing is saved yet. */
  value: T;
  /** Why the saved value was ignored (the defaults are in use), or undefined if all is well. */
  problem: string | undefined;
}

/**
 * Exactly one value, e.g. an app's board settings. It is a record collection with one record
 * (id "value"), so it is stored per device and merged field by field like any collection.
 * Before anything is saved it gives the schema's defaults and writes nothing.
 */
export class LiveSingle<T extends object> {
  private live: LiveRecords<T>;
  private defaults: T;
  private seen: LoadedRecords<T> | undefined;
  private snapshot: SingleSnapshot<T>;

  /** `schema` must accept `{}` (every field has a `.default(...)` or is optional). */
  constructor(live: LiveRecords<T>, schema: z.ZodType<T>) {
    this.live = live;
    const defaults = schema.safeParse({});
    if (!defaults.success) {
      throw new Error("The schema must accept {} (give every field a .default(...) or make it optional)");
    }
    this.defaults = defaults.data;
    this.snapshot = { value: this.defaults, problem: undefined };
  }

  start(): Promise<void> {
    return this.live.start();
  }

  stop(): void {
    this.live.stop();
  }

  refresh(): Promise<void> {
    return this.live.refresh();
  }

  /** The value and problem as last seen. Same object until something changes. */
  getSnapshot(): SingleSnapshot<T> {
    const records = this.live.getSnapshot();
    if (records !== this.seen) {
      this.seen = records;
      this.snapshot = this.read(records);
    }
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    return this.live.subscribe(listener);
  }

  /** Changes only the given fields and saves. Throws, and changes nothing, if the result is invalid. */
  update(changes: Partial<T>): Promise<void> {
    return this.live.put(SINGLE_ID, changes);
  }

  private read(records: LoadedRecords<T>): SingleSnapshot<T> {
    const record = records.records.find((candidate) => candidate.id === SINGLE_ID);
    const problems = records.problems.map((problem) => `${problem.file ?? problem.id}: ${problem.reason}`);
    const problem = problems.length > 0 ? problems.join("; ") : undefined;
    if (!record) return { value: this.defaults, problem };
    const { id: _id, ...value } = record;
    return { value: value as T, problem };
  }
}
