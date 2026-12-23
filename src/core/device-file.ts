import { z } from "zod";
import type { Stamp } from "./hybrid-clock.js";

/**
 * The layout of one device's file, `<collection>/devices/<device-id>.json`:
 *
 *   {"format":1,"version":2,"device":"laptop-7f3a","records":{
 *   "abc":{"fields":{"title":{"value":"Buy milk","at":"<stamp>"},"done":{"value":false,"at":"<stamp>"}}},
 *   "def":{"fields":{...},"deleted":"<stamp>"}
 *   }}
 *
 * Every field carries the stamp of its last change, so two devices' versions of a record can be
 * merged field by field. A deleted record keeps its fields and gets a `deleted` stamp: a field
 * changed after the delete brings it back (the later change wins). `version` is the app's data version
 * the records are in (see migrations.ts); it is left out at version 1.
 */
export const DEVICE_FILE_FORMAT = 1;

/** The folder of the device files inside a collection's folder. */
export const DEVICES_FOLDER = "devices";

const fieldSchema = z.object({ value: z.unknown().optional(), at: z.string() });
const entrySchema = z.object({ fields: z.record(z.string(), fieldSchema), deleted: z.string().optional() });
const fileSchema = z.object({
  format: z.number(),
  version: z.number().int().positive().optional(),
  device: z.string().optional(),
  records: z.record(z.string(), entrySchema),
});

export interface FieldEntry {
  /** undefined when the field was cleared. */
  value?: unknown;
  at: Stamp;
}

export interface RecordEntry {
  fields: Record<string, FieldEntry>;
  deleted?: Stamp;
}

/** All records as one device knows them, by id. */
export type RecordEntries = Map<string, RecordEntry>;

/** A device file's records and the data version they are in (1 if the file names none). */
export interface DeviceFileContent {
  version: number;
  entries: RecordEntries;
}

/** Reads a device file's text. Throws an Error saying what is wrong if it isn't one we understand. */
export function parseDeviceFile(text: string): DeviceFileContent {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("not valid JSON");
  }
  const parsed = fileSchema.safeParse(json);
  if (!parsed.success) throw new Error("not a device file");
  if (parsed.data.format > DEVICE_FILE_FORMAT) {
    throw new Error(`written by a newer version (format ${parsed.data.format}; this app understands ${DEVICE_FILE_FORMAT})`);
  }
  return { version: parsed.data.version ?? 1, entries: new Map(Object.entries(parsed.data.records)) };
}

/**
 * The text of a device file: one record per line, so it stays readable and diffs well.
 * `version` is the records' data version; version 1 isn't written, so older files stay as they were.
 */
export function formatDeviceFile(deviceId: string, entries: RecordEntries, version = 1): string {
  const lines = [...entries].map(([id, entry]) => `${JSON.stringify(id)}:${JSON.stringify(entry)}`);
  const versionPart = version > 1 ? `"version":${version},` : "";
  const head = `{"format":${DEVICE_FILE_FORMAT},${versionPart}"device":${JSON.stringify(deviceId)},"records":{`;
  return lines.length === 0 ? `${head}}}\n` : `${head}\n${lines.join(",\n")}\n}}\n`;
}

/** Whether a record is there: not deleted, or a field was changed after the delete. */
export function isPresent(entry: RecordEntry): boolean {
  if (entry.deleted === undefined) return true;
  return Object.values(entry.fields).some((field) => field.at > entry.deleted!);
}

/** The plain field values of a record, e.g. { title: "Buy milk", done: false }. */
export function valuesOf(entry: RecordEntry): Record<string, unknown> {
  const values: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(entry.fields)) {
    if (field.value !== undefined) values[name] = field.value;
  }
  return values;
}

/**
 * Merges `incoming` into `target`, field by field: the newer stamp wins, and the later delete is kept.
 * Gives whether `target` changed and the newest stamp seen (for the clock).
 */
export function mergeEntries(target: RecordEntries, incoming: RecordEntries): { changed: boolean; newest: Stamp | undefined } {
  let changed = false;
  let newest: Stamp | undefined;
  const see = (stamp: Stamp) => {
    if (newest === undefined || stamp > newest) newest = stamp;
  };

  for (const [id, theirs] of incoming) {
    const ours = target.get(id);
    if (!ours) {
      target.set(id, copyEntry(theirs));
      changed = true;
      for (const field of Object.values(theirs.fields)) see(field.at);
      if (theirs.deleted !== undefined) see(theirs.deleted);
      continue;
    }
    for (const [name, field] of Object.entries(theirs.fields)) {
      see(field.at);
      const current = ours.fields[name];
      if (!current || wins(field, current)) {
        ours.fields[name] = { ...field };
        changed = true;
      }
    }
    if (theirs.deleted !== undefined) {
      see(theirs.deleted);
      if (ours.deleted === undefined || theirs.deleted > ours.deleted) {
        ours.deleted = theirs.deleted;
        changed = true;
      }
    }
  }
  return { changed, newest };
}

/**
 * Whether `theirs` beats `ours`: the newer stamp, and on equal stamps (seed data, which every device
 * writes with the same stamp) the value that sorts first as JSON text, so all devices pick the same one.
 */
function wins(theirs: FieldEntry, ours: FieldEntry): boolean {
  if (theirs.at !== ours.at) return theirs.at > ours.at;
  return JSON.stringify(theirs.value) < JSON.stringify(ours.value);
}

function copyEntry(entry: RecordEntry): RecordEntry {
  const fields: Record<string, FieldEntry> = {};
  for (const [name, field] of Object.entries(entry.fields)) fields[name] = { ...field };
  return entry.deleted === undefined ? { fields } : { fields, deleted: entry.deleted };
}
