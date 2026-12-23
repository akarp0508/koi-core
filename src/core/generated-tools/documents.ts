import { z } from "zod";
import type { DocumentsDefinition } from "../collections.js";
import type { StoredDocument } from "../document-collection.js";
import type { ToolContext } from "../tools.js";
import { DEFAULT_LIMIT, MAX_LIMIT, describeFields, documentsOf, matches, partialWithoutDefaults, type Generated } from "./common.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */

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
export function generatedForDocuments(name: string, definition: DocumentsDefinition<any>): Generated[] {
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
