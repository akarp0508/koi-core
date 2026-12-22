import { records } from "koi-core";
import { createKoiApp } from "koi-core/app";
import { z } from "zod";

// The app's data: each collection is a folder in the app's part of the vault.
// Change these to what the app needs; TypeScript takes the types from the schemas.
export const noteSchema = z.object({
  text: z.string(),
  done: z.boolean().default(false),
});

export const { KoiApp, KoiShell, useCollection, useSingle } = createKoiApp({
  name: "__APP_NAME__",
  title: "__APP_TITLE__",
  collections: {
    notes: records(noteSchema),
  },
});
