import type { z } from "zod";
import { RESERVED_DOCUMENT_FIELDS } from "./document-collection.js";
import { RESERVED_SERIES_FIELDS } from "./series-file.js";
import { checkMigrations, FIRST_VERSION, type MigrationStep, type Migrations } from "./migrations.js";

// `any` below is deliberate: a record type is only known per declaration, and the helper
// types at the bottom pull it back out again.
/* eslint-disable @typescript-eslint/no-explicit-any */

/** A list of records, stored per device in the folder `<app>/<name>/devices/`. */
export interface RecordsDefinition<T extends object> {
  kind: "records";
  schema: z.ZodType<T>;
  /** How many device files are read at the same time when loading. */
  readAtOnce?: number;
  /** Starting records by fixed id, created at start for any this vault has never had (see `records`). */
  seed?: Record<string, T>;
  /** The data version and the steps from older versions (see `records`). */
  migrations?: Migrations;
}

/**
 * How a collection's stored shape changed between app versions: `version` (default 1) and a `migrate` step
 * for each version from 2 up, turning a record of the version before into its own, e.g.
 * `{ version: 2, migrate: { 2: (old) => ({ name: old.title, color: "grey" }) } }`.
 * Files written by an older version are migrated when read; one written by a newer version is skipped,
 * with a problem saying to update the app.
 */
export interface VersionOptions {
  version?: number;
  migrate?: Record<number, MigrationStep>;
}

/** The checked migrations of a declaration, or undefined for one that declares no version. */
function migrationsOf(options: VersionOptions): Migrations | undefined {
  if (options.version === undefined && options.migrate === undefined) return undefined;
  const migrations = { version: options.version ?? FIRST_VERSION, steps: options.migrate ?? {} };
  checkMigrations(migrations);
  return migrations;
}

/** Exactly one value, stored per device like a collection with one record, in `<app>/<name>/devices/`. */
export interface SingleDefinition<T extends object> {
  kind: "single";
  schema: z.ZodType<T>;
  migrations?: Migrations;
}

/** Markdown documents, one file each in `<app>/<name>/`; the schema describes the header fields. */
export interface DocumentsDefinition<T extends object> {
  kind: "documents";
  schema: z.ZodType<T>;
}

/** Named series of points, each kept per device in `<app>/<name>/<series>/devices/` (see `series`). */
export interface SeriesDefinition<T extends object> {
  kind: "series";
  schema: z.ZodType<T>;
  /** The field that tells the points of a series apart, e.g. "at". */
  key: string;
}

export type CollectionDefinition = RecordsDefinition<any> | SingleDefinition<any> | DocumentsDefinition<any> | SeriesDefinition<any>;

/**
 * Declares a list of records, e.g. `cards: records(z.object({ title: z.string() }))`.
 *
 * `seed` gives starting records by fixed id, e.g. `{ todo: { title: "To do" }, doing: { title: "Doing" } }`.
 * At every start the ones this vault has never had are created, so a later version of the app can add more.
 * Two devices that start before they have synced write the same records, which merge instead of doubling,
 * and a seed the user deleted stays deleted (it is older than any real change, so it never wins).
 *
 * `version` and `migrate` describe changes to the stored shape between app versions (see `VersionOptions`).
 */
export function records<T extends object>(
  schema: z.ZodType<T>,
  options: { readAtOnce?: number; seed?: Record<string, T> } & VersionOptions = {},
): RecordsDefinition<T> {
  return { kind: "records", schema, readAtOnce: options.readAtOnce, seed: options.seed, migrations: migrationsOf(options) };
}

/**
 * Declares exactly one value, e.g. `board: single(z.object({ name: z.string().default("My board") }))`.
 * `version` and `migrate` work as for `records`.
 */
export function single<T extends object>(schema: z.ZodType<T>, options: VersionOptions = {}): SingleDefinition<T> {
  return { kind: "single", schema, migrations: migrationsOf(options) };
}

/**
 * Declares Markdown documents, e.g. `notes: documents(z.object({ title: z.string(), tags: z.array(z.string()).default([]) }))`.
 * Each document is a `.md` file: the fields are its YAML header and the text under it is the `body`.
 * The schema can't use the names `id` and `body`.
 */
export function documents<T extends object>(schema: z.ZodType<T>): DocumentsDefinition<T> {
  if ("shape" in schema) {
    const clash = RESERVED_DOCUMENT_FIELDS.find((name) => name in (schema as unknown as { shape: object }).shape);
    if (clash) throw new Error(`A document's fields can't be called "${clash}": the file name is the id and the text under the header is the body`);
  }
  return { kind: "documents", schema };
}

/**
 * Declares named series of points, for big histories, e.g. daily prices with one series per stock:
 * `prices: series(z.object({ at: z.string(), close: z.number() }), { key: "at" })`.
 * The `key` field tells the points apart (a point added with a key that exists replaces it) and orders them.
 * A series is read only when a screen or tool opens it. The schema can't use the names `stamp` and `deleted`.
 */
export function series<T extends object>(schema: z.ZodType<T>, options: { key: keyof T & string }): SeriesDefinition<T> {
  if ("shape" in schema) {
    const shape = (schema as unknown as { shape: object }).shape;
    const clash = RESERVED_SERIES_FIELDS.find((name) => name in shape);
    if (clash) throw new Error(`A series point's fields can't be called "${clash}": koi-core uses that name in the files`);
    if (!(options.key in shape)) throw new Error(`The series key "${options.key}" is not a field of the schema`);
  }
  return { kind: "series", schema, key: options.key };
}

/** Throws if a declared name can't be a plain folder or file name inside the app's folder. */
export function checkDeclaredName(name: string): void {
  if (name === "" || name.startsWith(".") || name.includes("/") || name.includes("\\") ) {
    throw new Error(`Not a valid collection name: "${name}" (use a plain name such as "cards")`);
  }
}

// Helpers that give the hooks their types from the declaration.
export type RecordNames<C> = { [K in keyof C]: C[K] extends RecordsDefinition<any> ? K : never }[keyof C] & string;
export type SingleNames<C> = { [K in keyof C]: C[K] extends SingleDefinition<any> ? K : never }[keyof C] & string;
export type DocumentNames<C> = { [K in keyof C]: C[K] extends DocumentsDefinition<any> ? K : never }[keyof C] & string;
export type SeriesNames<C> = { [K in keyof C]: C[K] extends SeriesDefinition<any> ? K : never }[keyof C] & string;
export type ValueOf<D> = D extends RecordsDefinition<infer T>
  ? T
  : D extends SingleDefinition<infer T>
    ? T
    : D extends DocumentsDefinition<infer T>
      ? T
      : D extends SeriesDefinition<infer T>
        ? T
        : never;
