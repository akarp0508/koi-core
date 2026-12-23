import { z } from "zod";
import type { RecordsDefinition } from "../collections.js";
import { DEFAULT_LIMIT, MAX_LIMIT, describeFields, matches, partialWithoutDefaults, recordsOf, type Generated } from "./common.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */

/** The generated tools of a records collection. Create and update need a `z.object` schema, to know the fields. */
export function generatedForRecords(name: string, definition: RecordsDefinition<any>): Generated[] {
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
