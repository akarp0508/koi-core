// Helpers the generated tools of every collection kind share.
import { z } from "zod";
import type { DocumentsHandle, RecordsHandle, SeriesHandle, SingleHandle, ToolContext, ToolDefinition } from "../tools.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */

export const DEFAULT_LIMIT = 100;
export const MAX_LIMIT = 1000;

/** The handles of a collection by name; the generated tools know which kind they were made for. */
export const recordsOf = (context: ToolContext<any>, name: string) => context.collections[name] as RecordsHandle<any>;
export const singleOf = (context: ToolContext<any>, name: string) => context.collections[name] as SingleHandle<any>;
export const seriesOf = (context: ToolContext<any>, name: string) => context.collections[name] as SeriesHandle<any>;
export const documentsOf = (context: ToolContext<any>, name: string) => context.collections[name] as DocumentsHandle<any>;

/**
 * The object's fields, all optional and with their defaults removed. Zod's own `.partial()` keeps
 * the defaults, so an update that leaves a field out would reset it to its default.
 */
export function partialWithoutDefaults(schema: z.ZodObject): z.ZodObject {
  const fields = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => [key, (field instanceof z.ZodDefault ? field.removeDefault() : field).optional()]),
  );
  return z.object(fields);
}

/** A short readable form of some fields, for approval sentences: `title: "Write docs", done: false`. */
export function describeFields(fields: object): string {
  const text = Object.entries(fields)
    .filter(([key]) => key !== "id")
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join(", ");
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

export function matches(record: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, value]) => JSON.stringify(record[key]) === JSON.stringify(value));
}

export type Generated = { name: string; definition: ToolDefinition<any, any> & { approval: "ask" | "never" } };
