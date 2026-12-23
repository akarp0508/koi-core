import { z } from "zod";
import type { SingleDefinition } from "../collections.js";
import { describeFields, partialWithoutDefaults, singleOf, type Generated } from "./common.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */

/** The generated tools of a single value: get and update. */
export function generatedForSingle(name: string, definition: SingleDefinition<any>): Generated[] {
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
