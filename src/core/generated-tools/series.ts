import { z } from "zod";
import type { SeriesDefinition } from "../collections.js";
import { describeFields, seriesOf, type Generated } from "./common.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */

/** The most points `<name>_points` gives in one call. */
const MAX_POINTS = 500;

/** The generated tools of a series collection: the series, their points, and adding and removing points. */
export function generatedForSeries(name: string, definition: SeriesDefinition<any>): Generated[] {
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
