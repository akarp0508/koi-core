import { records, single } from "koi-core";
import { createKoiApp } from "koi-core/app";
import { z } from "zod";

// Note lists, shown in the navigation.
export const listSchema = z.object({
  name: z.string().trim().min(1, "Give the list a name"),
});

// Notes: each belongs to one list (by its id).
export const noteSchema = z.object({
  listId: z.string(),
  text: z.string(),
  done: z.boolean().default(false),
});

// One value for the whole app, synced like the rest: how notes are sorted.
export const viewSchema = z.object({
  sort: z.enum(["text", "open-first"]).default("open-first"),
});

export const app = createKoiApp({
  name: "notes",
  title: "Notes",
  id: "dev.koi.notesexample",
  window: { width: 1000, height: 700 },
  collections: {
    lists: records(listSchema),
    notes: records(noteSchema),
    view: single(viewSchema),
  },
});

export const { start, KoiShell, RecordModal, useCollection, useSingle } = app;
