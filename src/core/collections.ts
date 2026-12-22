import type { z } from "zod";

// `any` below is deliberate: a record type is only known per declaration, and the helper
// types at the bottom pull it back out again.
/* eslint-disable @typescript-eslint/no-explicit-any */

/** A list of records, one JSON file per record, in the folder `<app>/<name>/`. */
export interface RecordsDefinition<T extends object> {
  kind: "records";
  schema: z.ZodType<T>;
  /** How many record files are read at the same time when loading. */
  readAtOnce?: number;
}

/** Exactly one value, one JSON file, `<app>/<name>.json`. */
export interface SingleDefinition<T extends object> {
  kind: "single";
  schema: z.ZodType<T>;
}

export type CollectionDefinition = RecordsDefinition<any> | SingleDefinition<any>;

/** Declares a list of records, e.g. `cards: records(z.object({ title: z.string() }))`. */
export function records<T extends object>(
  schema: z.ZodType<T>,
  options: { readAtOnce?: number } = {},
): RecordsDefinition<T> {
  return { kind: "records", schema, readAtOnce: options.readAtOnce };
}

/** Declares exactly one value, e.g. `board: single(z.object({ name: z.string().default("My board") }))`. */
export function single<T extends object>(schema: z.ZodType<T>): SingleDefinition<T> {
  return { kind: "single", schema };
}

/** Throws if a declared name can't be a plain folder or file name inside the app's folder. */
export function checkDeclaredName(name: string): void {
  if (name === "" || name.startsWith(".") || name.includes("/") || name.includes("\\") || name.endsWith(".json")) {
    throw new Error(`Not a valid collection name: "${name}" (use a plain name such as "cards")`);
  }
}

// Helpers that give the hooks their types from the declaration.
export type RecordNames<C> = { [K in keyof C]: C[K] extends RecordsDefinition<any> ? K : never }[keyof C] & string;
export type SingleNames<C> = { [K in keyof C]: C[K] extends SingleDefinition<any> ? K : never }[keyof C] & string;
export type ValueOf<D> = D extends RecordsDefinition<infer T> ? T : D extends SingleDefinition<infer T> ? T : never;
