import { z } from "zod";
import type { CollectionDefinition, DocumentsDefinition, RecordsDefinition, SeriesDefinition, SingleDefinition } from "./collections.js";
import type { StoredDocument } from "./document-collection.js";
import type { LiveDocuments } from "./live-documents.js";
import type { LiveRecords } from "./live-records.js";
import type { LiveSeries } from "./live-series.js";
import type { SeriesKey } from "./series-file.js";
import { pointsInRange, type SeriesRange } from "./series-store.js";
import type { LiveSingle } from "./live-single.js";
import type { RecordedChange, UndoLog } from "./undo-log.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */

/** The live collections of an app, by name (what the app's data layer holds once the vault is open). */
export interface LiveCollections {
  records: Map<string, LiveRecords<any>>;
  singles: Map<string, LiveSingle<any>>;
  series?: Map<string, LiveSeries<any>>;
  documents?: Map<string, LiveDocuments<any>>;
}

/** Plain functions on a records collection: the same operations as `useCollection`, usable outside components. */
export interface RecordsHandle<T> {
  /** Every record, in a fixed order (sorted by id). */
  list(): (T & { id: string })[];
  get(id: string): (T & { id: string }) | undefined;
  create(fields: T): Promise<string>;
  /** Changes only the given fields. Throws if there is no such record. */
  update(id: string, changes: Partial<T>): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Plain functions on a documents collection. A document is its fields plus `body`, the Markdown text. */
export interface DocumentsHandle<T> {
  /** Every document, sorted by id. */
  list(): StoredDocument<T>[];
  get(id: string): StoredDocument<T> | undefined;
  /** Adds a document (`id` becomes its file name; a random one if left out). Gives the id. */
  create(input: T & { id?: string; body?: string }): Promise<string>;
  /** Changes only the given fields and/or the body. Throws if there is no such document. */
  update(id: string, changes: Partial<T> & { body?: string }): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Plain functions on a single value. */
export interface SingleHandle<T> {
  get(): T;
  /** Changes only the given fields. */
  update(changes: Partial<T>): Promise<void>;
}

/**
 * Plain functions on a series collection. A series is read the first time it is used, so reading is async.
 * Adding a point whose key exists replaces it.
 */
export interface SeriesHandle<T> {
  /** The names of the series, sorted. */
  names(): string[];
  /** The points of a series (sorted by key), or those in `range`. A series that doesn't exist is empty. */
  points(series: string, range?: SeriesRange): Promise<T[]>;
  add(series: string, points: T[]): Promise<void>;
  remove(series: string, keys: SeriesKey[]): Promise<void>;
  /** Removes every point of the series. */
  removeSeries(series: string): Promise<void>;
}

/** What a tool's functions get: a handle for each of the app's collections. */
export interface ToolContext<C = Record<string, CollectionDefinition>> {
  collections: {
    [K in keyof C]: C[K] extends RecordsDefinition<infer T>
      ? RecordsHandle<T>
      : C[K] extends SingleDefinition<infer T>
        ? SingleHandle<T>
        : C[K] extends SeriesDefinition<infer T>
          ? SeriesHandle<T>
          : C[K] extends DocumentsDefinition<infer T>
            ? DocumentsHandle<T>
            : never;
  };
}

/**
 * A tool the app defines itself (not tied to a collection). `I` is its input, `C` the app's collections (for a typed `context.collections`),
 * `R` what `run` gives back (the result type of `useAction`). `toolFor` fills these in for the app.
 */
export interface ToolDefinition<I = any, C = any, R = unknown> {
  /** What the tool does, for the agent. */
  description: string;
  /** The shape of the input. Field `.describe(...)` texts reach the agent. */
  input: z.ZodType<I>;
  /** `ask` (the default) asks the user before it runs; `never` runs it at once (for tools that only read). */
  approval?: "ask" | "never";
  /** One sentence for the approval dialog, e.g. `Delete card "Write docs"`. Without it the dialog shows the input. */
  summary?: (input: I, context: ToolContext<C>) => string | Promise<string>;
  run: (input: I, context: ToolContext<C>) => R;
}

/**
 * A tool maker for one app's collections, so a tool's `context.collections` is typed and `useAction` gives
 * the type of what `run` returns:
 *   import type { collections } from "./data";   // a type-only import: no import loop at run time
 *   const tool = toolFor<typeof collections>();
 *   export const aiTools = { boards_add: tool({ description, input, run: ({ name }, { collections }) => collections.boards.create({ name }) }) };
 * (The empty call is needed because TypeScript can't be given `C` and also work out `I` and `R` in one call.)
 */
export function toolFor<C>() {
  return <I, R>(definition: ToolDefinition<I, C, R>): ToolDefinition<I, C, R> => definition;
}

/**
 * An app's tools config. Generated tools only read unless the collection's name is set to `"write"`
 * (then it also gets create, update and delete). Otherwise by name: a definition adds a tool (or replaces
 * a generated one of the same name), and `false` switches a generated tool off, or all the generated tools
 * of a collection when it is the collection's name.
 */
export type ToolsConfig<C = any> = Record<string, ToolDefinition<any, C, any> | false | "write">;

/** The names of the app's own tool definitions in a tools config (not `false` or `"write"` entries). */
export type ActionNames<T> = { [K in keyof T]: T[K] extends ToolDefinition<any, any, any> ? K : never }[keyof T] & string;

/** What an app's own tool takes as input. */
export type ActionInput<D> = D extends ToolDefinition<infer I, any, any> ? I : never;

/** What an app's own tool gives back: what its `run` returns, awaited (`unknown` for a definition typed without `R`). */
export type ActionResult<D> = D extends ToolDefinition<any, any, infer R> ? Awaited<R> : never;

export type ToolResult = { ok: true; text: string } | { ok: false; error: string };

/** A tool ready to be offered to an agent. */
export interface Tool {
  name: string;
  description: string;
  /** JSON Schema of the input. */
  inputSchema: Record<string, unknown>;
  approval: "ask" | "never";
  /** What is wrong with the input, or undefined if it is fine. */
  validate(input: unknown): string | undefined;
  /** One sentence describing what this call would do, or undefined if the tool has none (or the input is invalid). */
  summary(input: unknown): Promise<string | undefined>;
  /** Checks the input, runs the tool and returns its result as JSON text, or what went wrong. */
  call(input: unknown): Promise<ToolResult>;
  /**
   * For the app's own screens: checks the input and runs the tool like `call`, but gives the value itself and
   * throws when something is wrong. Asks for no approval (not even through `guardTools`): never offer it to agents.
   */
  run(input: unknown): Promise<unknown>;
}

/** The tools of an app. */
export interface ToolBox {
  tools: Tool[];
  call(name: string, input: unknown): Promise<ToolResult>;
  summary(name: string, input: unknown): Promise<string | undefined>;
  /** `Tool.run` by name. Throws for an unknown name. */
  run(name: string, input: unknown): Promise<unknown>;
}

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 1000;

function recordsHandle(live: LiveRecords<any>): RecordsHandle<any> {
  return {
    list: () => [...live.getSnapshot().records].sort((a, b) => a.id.localeCompare(b.id)),
    get: (id) => live.getSnapshot().records.find((record) => record.id === id),
    create: (fields) => live.create(fields),
    update: (id, changes) => live.update(id, changes),
    remove: (id) => live.remove(id),
  };
}

function singleHandle(live: LiveSingle<any>): SingleHandle<any> {
  return { get: () => live.getSnapshot().value, update: (changes) => live.update(changes) };
}

function seriesHandle(live: LiveSeries<any>): SeriesHandle<any> {
  return {
    names: () => live.names(),
    points: async (series, range) => pointsInRange((await live.open(series)).snapshot().points, live.key, range),
    add: (series, points) => live.add(series, points),
    remove: (series, keys) => live.remove(series, keys),
    removeSeries: (series) => live.removeSeries(series),
  };
}

function documentsHandle(live: LiveDocuments<any>): DocumentsHandle<any> {
  return {
    list: () => [...live.getSnapshot().documents].sort((a, b) => a.id.localeCompare(b.id)),
    get: (id) => live.get(id),
    create: (input) => live.create(input),
    update: (id, changes) => live.update(id, changes),
    remove: (id) => live.remove(id),
  };
}

/** The handles for every collection, bound to the live data. */
export function makeToolContext<C extends Record<string, CollectionDefinition>>(live: LiveCollections): ToolContext<C> {
  const collections: Record<string, unknown> = {};
  for (const [name, records] of live.records) collections[name] = recordsHandle(records);
  for (const [name, single] of live.singles) collections[name] = singleHandle(single);
  for (const [name, series] of live.series ?? []) collections[name] = seriesHandle(series);
  for (const [name, documents] of live.documents ?? []) collections[name] = documentsHandle(documents);
  return { collections } as ToolContext<C>;
}

/** The handles of a collection by name; the generated tools know which kind they were made for. */
const recordsOf = (context: ToolContext<any>, name: string) => context.collections[name] as RecordsHandle<any>;
const singleOf = (context: ToolContext<any>, name: string) => context.collections[name] as SingleHandle<any>;
const seriesOf = (context: ToolContext<any>, name: string) => context.collections[name] as SeriesHandle<any>;
const documentsOf = (context: ToolContext<any>, name: string) => context.collections[name] as DocumentsHandle<any>;

/**
 * The object's fields, all optional and with their defaults removed. Zod's own `.partial()` keeps
 * the defaults, so an update that leaves a field out would reset it to its default.
 */
function partialWithoutDefaults(schema: z.ZodObject): z.ZodObject {
  const fields = Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => [key, (field instanceof z.ZodDefault ? field.removeDefault() : field).optional()]),
  );
  return z.object(fields);
}

/** "title: Required; done: Expected boolean" */
function formatIssues(error: z.ZodError): string {
  return error.issues.map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message)).join("; ");
}

function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema, { unrepresentable: "any", io: "input" }) as Record<string, unknown>;
  return rest;
}

/** A short readable form of some fields, for approval sentences: `title: "Write docs", done: false`. */
function describeFields(fields: object): string {
  const text = Object.entries(fields)
    .filter(([key]) => key !== "id")
    .map(([key, value]) => `${key}: ${JSON.stringify(value)}`)
    .join(", ");
  return text.length > 80 ? `${text.slice(0, 77)}...` : text;
}

function matches(record: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, value]) => JSON.stringify(record[key]) === JSON.stringify(value));
}

type Generated = { name: string; definition: ToolDefinition<any, any> & { approval: "ask" | "never" } };

/** The generated tools of a records collection. Create and update need a `z.object` schema, to know the fields. */
function generatedForRecords(name: string, definition: RecordsDefinition<any>): Generated[] {
  const idInput = z.object({ id: z.string().describe("The id of the record") });
  const generated: Generated[] = [
    {
      name: `${name}_list`,
      definition: {
        description: `List the records of "${name}": up to \`limit\` of them from \`offset\`, in a fixed order, keeping only those whose fields equal \`where\`. The result includes the total count.`,
        input: z.object({
          where: z.record(z.string(), z.unknown()).optional().describe("Keep only records whose fields equal these values"),
          limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT).describe(`How many records at most (default ${DEFAULT_LIMIT}, up to ${MAX_LIMIT})`),
          offset: z.number().int().min(0).default(0).describe("How many matching records to skip"),
        }),
        approval: "never",
        run: ({ where, limit, offset }, context) => {
          const matching = recordsOf(context, name).list().filter((record: Record<string, unknown>) => !where || matches(record, where));
          return { total: matching.length, offset, limit, records: matching.slice(offset, offset + limit) };
        },
      },
    },
    {
      name: `${name}_get`,
      definition: {
        description: `Get one record of "${name}" by its id.`,
        input: idInput,
        approval: "never",
        run: ({ id }, context) => {
          const record = recordsOf(context, name).get(id);
          if (!record) throw new Error(`No record ${id} in "${name}"`);
          return record;
        },
      },
    },
    {
      name: `${name}_delete`,
      definition: {
        description: `Delete a record of "${name}" by its id.`,
        input: idInput,
        approval: "ask",
        summary: ({ id }, context) => {
          const record = recordsOf(context, name).get(id);
          return record ? `Delete from "${name}": ${describeFields(record)}` : `Delete a record from "${name}" that does not exist`;
        },
        run: async ({ id }, context) => {
          const record = recordsOf(context, name).get(id);
          if (!record) throw new Error(`No record ${id} in "${name}"`);
          await recordsOf(context, name).remove(id);
          return { deleted: record };
        },
      },
    },
  ];

  if (definition.schema instanceof z.ZodObject) {
    const fields = definition.schema;
    generated.push(
      {
        name: `${name}_create`,
        definition: {
          description: `Create a record in "${name}". Returns the new record.`,
          input: fields,
          approval: "ask",
          summary: (input) => `Create a record in "${name}" (${describeFields(input)})`,
          run: async (input, context) => {
            const id = await recordsOf(context, name).create(input);
            return recordsOf(context, name).get(id);
          },
        },
      },
      {
        name: `${name}_update`,
        definition: {
          description: `Change fields of a record in "${name}". Only the fields you give are changed; the others stay as they are. Returns the record.`,
          input: partialWithoutDefaults(fields).extend({ id: z.string().describe("The id of the record") }),
          approval: "ask",
          summary: ({ id, ...changes }, context) => {
            const record = recordsOf(context, name).get(id);
            const which = record ? ` (${describeFields(record)})` : "";
            return `Change a record in "${name}"${which}: ${describeFields(changes)}`;
          },
          run: async ({ id, ...changes }, context) => {
            await recordsOf(context, name).update(id, changes);
            return recordsOf(context, name).get(id);
          },
        },
      },
    );
  }
  return generated;
}

/** The generated tools of a single value: get and update. */
function generatedForSingle(name: string, definition: SingleDefinition<any>): Generated[] {
  const generated: Generated[] = [
    {
      name: `${name}_get`,
      definition: {
        description: `Get the value of "${name}".`,
        input: z.object({}),
        approval: "never",
        run: (_input, context) => singleOf(context, name).get(),
      },
    },
  ];
  if (definition.schema instanceof z.ZodObject) {
    generated.push({
      name: `${name}_update`,
      definition: {
        description: `Change fields of "${name}". Only the fields you give are changed. Returns the value.`,
        input: partialWithoutDefaults(definition.schema),
        approval: "ask",
        summary: (input) => `Change "${name}": ${describeFields(input)}`,
        run: async (input, context) => {
          await singleOf(context, name).update(input);
          return singleOf(context, name).get();
        },
      },
    });
  }
  return generated;
}

/** The most points `<name>_points` gives in one call. */
const MAX_POINTS = 500;

/** The generated tools of a series collection: the series, their points, and adding and removing points. */
function generatedForSeries(name: string, definition: SeriesDefinition<any>): Generated[] {
  const key = definition.key;
  const keyValue = z.union([z.string(), z.number()]);
  const seriesField = z.string().describe(`The name of the series, e.g. one from ${name}_series`);
  const generated: Generated[] = [
    {
      name: `${name}_series`,
      definition: {
        description: `List the series of "${name}": each with how many points it has and its first and last "${key}".`,
        input: z.object({}),
        approval: "never",
        run: async (_input, context) => {
          const handle = seriesOf(context, name);
          return Promise.all(
            handle.names().map(async (series) => {
              const points = await handle.points(series);
              return { series, points: points.length, first: points[0]?.[key], last: points.at(-1)?.[key] };
            }),
          );
        },
      },
    },
    {
      name: `${name}_points`,
      definition: {
        description:
          `Get the points of a series of "${name}", sorted by "${key}": those from \`from\` to \`to\` (both included), or the \`last\` few. ` +
          `At most ${MAX_POINTS} per call (the newest of the range when there are more); the result says how many the range has.`,
        input: z.object({
          series: seriesField,
          from: keyValue.optional().describe(`The first "${key}" to include`),
          to: keyValue.optional().describe(`The last "${key}" to include`),
          last: z.number().int().min(1).max(MAX_POINTS).optional().describe("Only the last this many points of the range"),
        }),
        approval: "never",
        run: async ({ series, from, to, last }, context) => {
          const points = await seriesOf(context, name).points(series, { from, to, last });
          return { series, total: points.length, points: points.slice(-MAX_POINTS) };
        },
      },
    },
    {
      name: `${name}_add`,
      definition: {
        description: `Add points to a series of "${name}" (the series is made if it doesn't exist). A point whose "${key}" is already there replaces it.`,
        input: z.object({ series: seriesField, points: z.array(definition.schema).min(1) }),
        approval: "ask",
        summary: ({ series, points }) => `Add ${points.length === 1 ? "a point" : `${points.length} points`} to "${name}" ${series}${points.length === 1 ? ` (${describeFields(points[0])})` : ""}`,
        run: async ({ series, points }, context) => {
          await seriesOf(context, name).add(series, points);
          return { series, added: points.length };
        },
      },
    },
    {
      name: `${name}_remove`,
      definition: {
        description: `Remove points from a series of "${name}" by their "${key}".`,
        input: z.object({ series: seriesField, keys: z.array(keyValue).min(1).describe(`The "${key}" of each point to remove`) }),
        approval: "ask",
        summary: ({ series, keys }) => `Remove ${keys.length === 1 ? `the point ${JSON.stringify(keys[0])}` : `${keys.length} points`} from "${name}" ${series}`,
        run: async ({ series, keys }, context) => {
          await seriesOf(context, name).remove(series, keys);
          return { series, removed: keys.length };
        },
      },
    },
  ];
  return generated;
}

/** How much of a document's body `<name>_list` shows. */
const PREVIEW_LENGTH = 200;

/** A document for a list: its fields and the start of its body. */
function listed({ body, ...fields }: StoredDocument<Record<string, unknown>>) {
  return { ...fields, preview: body.length > PREVIEW_LENGTH ? `${body.slice(0, PREVIEW_LENGTH)}…` : body };
}

/** Whether `text` is in a document's fields or body, case ignored. */
function contains(document: StoredDocument<Record<string, unknown>>, text: string): boolean {
  const wanted = text.toLowerCase();
  return Object.values(document).some((value) => value !== undefined && (typeof value === "string" ? value : JSON.stringify(value)).toLowerCase().includes(wanted));
}

/** The generated tools of a documents collection. Create and update need a `z.object` schema, to know the fields. */
function generatedForDocuments(name: string, definition: DocumentsDefinition<any>): Generated[] {
  const idField = z.string().describe("The id of the document (its file name without .md)");
  const find = (context: ToolContext<any>, id: string) => {
    const document = documentsOf(context, name).get(id);
    if (!document) throw new Error(`No document ${id} in "${name}"`);
    return document;
  };
  const generated: Generated[] = [
    {
      name: `${name}_list`,
      definition: {
        description:
          `List the documents of "${name}" (Markdown text with fields): each with its fields and the first ${PREVIEW_LENGTH} characters of its body, ` +
          `up to \`limit\` from \`offset\`, sorted by id, keeping only those whose fields equal \`where\` and that contain \`text\`. Use ${name}_get for the whole body.`,
        input: z.object({
          where: z.record(z.string(), z.unknown()).optional().describe("Keep only documents whose fields equal these values"),
          text: z.string().min(1).optional().describe("Keep only documents whose fields or body contain this (case ignored)"),
          limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT).describe(`How many documents at most (default ${DEFAULT_LIMIT}, up to ${MAX_LIMIT})`),
          offset: z.number().int().min(0).default(0).describe("How many matching documents to skip"),
        }),
        approval: "never",
        run: ({ where, text, limit, offset }, context) => {
          const matching = documentsOf(context, name)
            .list()
            .filter((document) => (!where || matches(document, where)) && (!text || contains(document, text)));
          return { total: matching.length, offset, limit, documents: matching.slice(offset, offset + limit).map(listed) };
        },
      },
    },
    {
      name: `${name}_get`,
      definition: {
        description: `Get one document of "${name}" by its id: its fields and its whole body.`,
        input: z.object({ id: idField }),
        approval: "never",
        run: ({ id }, context) => find(context, id),
      },
    },
    {
      name: `${name}_delete`,
      definition: {
        description: `Delete a document of "${name}" by its id.`,
        input: z.object({ id: idField }),
        approval: "ask",
        summary: ({ id }, context) => (documentsOf(context, name).get(id) ? `Delete document "${id}" from "${name}"` : `Delete a document from "${name}" that does not exist`),
        run: async ({ id }, context) => {
          const document = find(context, id);
          await documentsOf(context, name).remove(id);
          return { deleted: listed(document) };
        },
      },
    },
  ];

  if (definition.schema instanceof z.ZodObject) {
    const body = z.string().describe("The Markdown text under the fields");
    generated.push(
      {
        name: `${name}_create`,
        definition: {
          description: `Create a document in "${name}". \`id\` becomes its file name (letters, digits, - and _); leave it out for a random one. Returns the document.`,
          input: definition.schema.extend({ id: idField.optional(), body: body.optional() }),
          approval: "ask",
          summary: ({ id, body: _body, ...fields }) => `Create document${id ? ` "${id}"` : ""} in "${name}" (${describeFields(fields)})`,
          run: async (input, context) => documentsOf(context, name).get(await documentsOf(context, name).create(input)),
        },
      },
      {
        name: `${name}_update`,
        definition: {
          description: `Change a document in "${name}": only the fields you give change; \`body\`, if given, replaces the whole text. Returns the document.`,
          input: partialWithoutDefaults(definition.schema).extend({ id: idField, body: body.optional() }),
          approval: "ask",
          summary: ({ id, body: newBody, ...fields }) => {
            const parts = [Object.keys(fields).length > 0 ? describeFields(fields) : undefined, newBody !== undefined ? "new text" : undefined].filter(Boolean);
            return `Change document "${id}" in "${name}": ${parts.join(", ") || "nothing"}`;
          },
          run: async ({ id, ...changes }, context) => {
            find(context, id);
            await documentsOf(context, name).update(id, changes);
            return documentsOf(context, name).get(id);
          },
        },
      },
    );
  }
  return generated;
}

/** The name of the tool that undoes the newest AI step (see `undoLastTool`). */
export const UNDO_LAST_TOOL = "undo_last";

/** A tool for agents that undoes the newest AI step on this device, asking approval like any change. */
function undoLastTool(undo: UndoLog): ToolDefinition<Record<string, never>> {
  const describe = () => {
    const step = undo.newest();
    return step ? (step.summary ?? `the ${step.tool} call`) : undefined;
  };
  return {
    description: "Undo the newest change an AI agent made in this app on this device (one tool call). Fields changed again since are kept.",
    input: z.object({}),
    approval: "ask",
    summary: () => {
      const what = describe();
      return what ? `Undo: ${what}` : "Undo the newest AI change (there is none)";
    },
    run: async () => {
      const step = undo.newest();
      if (!step) throw new Error("There is no AI change to undo");
      const result = await undo.undo(step.id);
      return { undid: step.summary ?? step.tool, ...result };
    },
  };
}

/**
 * Makes a tool. With `undo`, every agent call (`call`) notes what it changes through `collections` as one
 * undo step; `run` (the app's own screens) is the user acting and isn't noted.
 */
function makeTool(name: string, definition: ToolDefinition<any, any>, context: ToolContext<any>, undo?: UndoLog): Tool {
  const parse = (input: unknown) => {
    const parsed = definition.input.safeParse(input ?? {});
    if (!parsed.success) throw new Error(formatIssues(parsed.error));
    return parsed.data;
  };
  return {
    name,
    description: definition.description,
    inputSchema: jsonSchemaOf(definition.input),
    approval: definition.approval ?? "ask",
    validate(input) {
      const parsed = definition.input.safeParse(input ?? {});
      return parsed.success ? undefined : formatIssues(parsed.error);
    },
    async summary(input) {
      const parsed = definition.input.safeParse(input);
      if (!parsed.success || !definition.summary) return undefined;
      try {
        return await definition.summary(parsed.data, context);
      } catch {
        return undefined; // the approval dialog then shows the input
      }
    },
    async call(input) {
      try {
        let value: unknown;
        if (undo && name !== UNDO_LAST_TOOL) {
          const summary = await this.summary(input); // before running, while the record is still there
          const changes: RecordedChange[] = [];
          try {
            value = await definition.run(parse(input), undo.recordingContext(context, changes));
          } finally {
            undo.add(name, input, summary, changes); // also what a failing tool changed before it failed
          }
        } else {
          value = await this.run(input);
        }
        return { ok: true, text: JSON.stringify(value ?? null, null, 2) };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    async run(input) {
      return definition.run(parse(input), context);
    },
  };
}

/**
 * The tools of an app, bound to its live data: for each collection the generated ones (`<name>_list` and
 * `_get`, plus `_create`, `_update` and `_delete` when the config says "write"; a single gets `_get`, and `_update` with "write"),
 * with the config's tools added, replacing generated ones of the same name. `false` removes a generated tool by
 * its name, or all the generated tools of a collection when it is the collection's name.
 */
export function buildToolBox<C extends Record<string, CollectionDefinition>>(
  collections: C,
  config: ToolsConfig<C> | undefined,
  live: LiveCollections,
  options: { undo?: UndoLog } = {},
): ToolBox {
  const context = makeToolContext<C>(live);
  const definitions = new Map<string, ToolDefinition<any, any>>();
  for (const [name, definition] of Object.entries(collections)) {
    const generated =
      definition.kind === "records"
        ? generatedForRecords(name, definition)
        : definition.kind === "series"
          ? generatedForSeries(name, definition)
          : definition.kind === "documents"
            ? generatedForDocuments(name, definition)
            : generatedForSingle(name, definition);
    // Reading is always generated; changing only for a collection the app opted in with "write".
    const mayWrite = config?.[name] === "write";
    for (const tool of generated) if (mayWrite || tool.definition.approval === "never") definitions.set(tool.name, tool.definition);
  }
  // Switch-offs first, so a collection's generated tools can go while the app's own `cards_add` stays.
  for (const [name, definition] of Object.entries(config ?? {})) {
    if (definition !== false) continue;
    if (name in collections) {
      for (const tool of [...definitions.keys()]) if (tool.startsWith(`${name}_`)) definitions.delete(tool);
    } else {
      definitions.delete(name);
    }
  }
  for (const [name, definition] of Object.entries(config ?? {})) {
    if (typeof definition === "object") definitions.set(name, definition);
  }

  // Agents that can change data can also undo; the app's own definition of the name wins.
  const changes = [...definitions.values()].some((definition) => (definition.approval ?? "ask") === "ask");
  if (options.undo && changes && !definitions.has(UNDO_LAST_TOOL)) definitions.set(UNDO_LAST_TOOL, undoLastTool(options.undo));

  const tools = [...definitions].map(([name, definition]) => makeTool(name, definition, context, options.undo));
  const find = (name: string) => tools.find((tool) => tool.name === name);
  return {
    tools,
    call: async (name, input) => (await find(name)?.call(input)) ?? { ok: false, error: `Unknown tool "${name}"` },
    summary: async (name, input) => find(name)?.summary(input),
    run: async (name, input) => {
      const tool = find(name);
      if (!tool) throw new Error(`Unknown tool "${name}"`);
      return tool.run(input);
    },
  };
}
