import { records, single } from "koi-core";
import { createKoiApp } from "koi-core/app";
import { z } from "zod";

// A list of notes: one record per note.
export const noteSchema = z.object({
  text: z.string(),
  done: z.boolean().default(false),
});

// One value for the whole app, synced like the notes: how the list is shown.
export const viewSchema = z.object({
  sort: z.enum(["text", "open-first"]).default("open-first"),
});

export const { KoiApp, KoiShell, useCollection, useSingle } = createKoiApp({
  name: "notes",
  title: "Notes",
  collections: {
    notes: records(noteSchema),
    view: single(viewSchema),
  },
});
