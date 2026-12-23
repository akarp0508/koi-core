// The lines of a series device file (JSON Lines: one JSON object per line). A point is its fields plus
// `stamp`; a removed point is `{ "<key>": ..., "deleted": true, "stamp": ... }`. Later lines for the
// same key replace earlier ones by stamp, not by their place in the file.
import type { Stamp } from "./hybrid-clock.js";

/** A point's key: the value of the series' key field. */
export type SeriesKey = string | number;

/** The field names a series point can't use: koi-core keeps its own data in them. */
export const RESERVED_SERIES_FIELDS = ["stamp", "deleted"];

/** One line: a point, or the removal of the point with this key. */
export interface SeriesLine {
  key: SeriesKey;
  stamp: Stamp;
  /** The point's fields; undefined for a removal. */
  fields?: Record<string, unknown>;
}

/** Map key for a point key: 1 and "1" are different keys. */
export const keyId = (key: SeriesKey) => JSON.stringify(key);

/** Orders keys: numbers by value, text as text (so ISO dates are in time order). */
export function compareKeys(a: SeriesKey, b: SeriesKey): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  const left = String(a);
  const right = String(b);
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Whether line `a` wins over line `b` for the same key: the newer stamp, or on a tie the smaller JSON (as records do). */
export function lineWins(a: SeriesLine, b: SeriesLine): boolean {
  if (a.stamp !== b.stamp) return a.stamp > b.stamp;
  return JSON.stringify(a.fields ?? null) < JSON.stringify(b.fields ?? null);
}

export function formatSeriesLine(line: SeriesLine, keyField: string): string {
  const object = line.fields ? { ...line.fields, stamp: line.stamp } : { [keyField]: line.key, deleted: true, stamp: line.stamp };
  return JSON.stringify(object) + "\n";
}

export interface ParsedSeriesFile {
  lines: SeriesLine[];
  /** Lines that are not a point or removal (e.g. cut off by an interrupted write). */
  broken: number;
}

/** Reads the lines of a file; empty lines are skipped, unreadable ones counted. */
export function parseSeriesFile(text: string, keyField: string): ParsedSeriesFile {
  const parsed: ParsedSeriesFile = { lines: [], broken: 0 };
  for (const raw of text.split("\n")) {
    if (raw.trim() === "") continue;
    const line = parseLine(raw, keyField);
    if (line) parsed.lines.push(line);
    else parsed.broken++;
  }
  return parsed;
}

function parseLine(raw: string, keyField: string): SeriesLine | undefined {
  let object: unknown;
  try {
    object = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof object !== "object" || object === null || Array.isArray(object)) return undefined;
  const { stamp, deleted, ...fields } = object as Record<string, unknown>;
  const key = fields[keyField];
  if (typeof stamp !== "string" || (typeof key !== "string" && typeof key !== "number")) return undefined;
  return deleted === true ? { key, stamp } : { key, stamp, fields };
}
