import { valuesOf, type FieldEntry, type RecordEntries, type RecordEntry } from "./device-file.js";
import { SEED_STAMP, type Stamp } from "./hybrid-clock.js";

/**
 * One migration step: a record's fields as the version before stored them in, its own version's shape
 * out. E.g. version 2 renaming `title` to `name`: `(old) => ({ name: old.title })`.
 */
// `any` is deliberate: the old shape is gone from the app's types, so a step reads it untyped.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type MigrationStep = (old: Record<string, any>) => object;

/** A collection's data version and the steps that bring older data up to it, by the version each step makes. */
export interface Migrations {
  version: number;
  steps: Record<number, MigrationStep>;
}

/** The data version of a collection that declares none. */
export const FIRST_VERSION = 1;

/** Throws, saying what is wrong, if `version` isn't a whole number from 1 or a step from 2 up to it is missing. */
export function checkMigrations(migrations: Migrations): void {
  const { version, steps } = migrations;
  if (!Number.isInteger(version) || version < FIRST_VERSION) throw new Error(`A collection's version must be a whole number from 1, not ${version}`);
  for (let step = FIRST_VERSION + 1; step <= version; step++) {
    if (typeof steps[step] !== "function") throw new Error(`Version ${version} needs a migrate step for every version from 2 up: ${step} is missing`);
  }
}

/** The result of migrating one device file's records: the migrated ones, and the ids whose step failed, with why. */
export interface MigratedEntries {
  entries: RecordEntries;
  problems: Map<string, string>;
}

/**
 * Brings every record of a file written at version `from` up to `migrations.version`, deleted ones too.
 * A field whose name and value didn't change keeps its stamp; a new or changed one gets the newest stamp of
 * the record's old fields, so every device that migrates the same data gets the same result.
 * A record whose step throws is left out and named in `problems`.
 */
export function migrateEntries(entries: RecordEntries, from: number, migrations: Migrations): MigratedEntries {
  const result: MigratedEntries = { entries: new Map(), problems: new Map() };
  for (const [id, entry] of entries) {
    try {
      result.entries.set(id, migrateEntry(entry, from, migrations));
    } catch (error) {
      result.problems.set(id, `migrating from version ${from} failed: ${(error as Error).message}`);
    }
  }
  return result;
}

function migrateEntry(entry: RecordEntry, from: number, migrations: Migrations): RecordEntry {
  let values: object = valuesOf(entry);
  for (let version = from + 1; version <= migrations.version; version++) values = migrations.steps[version](values);
  const stamp = newestStamp(entry);
  const fields: Record<string, FieldEntry> = {};
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const old = entry.fields[name];
    const unchanged = old !== undefined && JSON.stringify(old.value) === JSON.stringify(value);
    fields[name] = unchanged ? { ...old } : { value, at: stamp };
  }
  return entry.deleted === undefined ? { fields } : { fields, deleted: entry.deleted };
}

/** The newest stamp of a record's fields (a record without fields: the oldest stamp, so it wins nothing). */
function newestStamp(entry: RecordEntry): Stamp {
  let newest: Stamp = SEED_STAMP;
  for (const field of Object.values(entry.fields)) if (field.at > newest) newest = field.at;
  return newest;
}
