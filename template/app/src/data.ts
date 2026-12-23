import { records } from "koi-core";
import { createKoiApp } from "koi-core/app";
import { z } from "zod";

// The app's data: each collection is a folder in the app's part of the vault.
// Change these to what the app needs; TypeScript takes the types from the schemas.
export const noteSchema = z.object({
  text: z.string(),
  done: z.boolean().default(false),
});

// The collections, on their own so tools in another file can be typed by them (toolFor<typeof collections>()).
export const collections = {
  notes: records(noteSchema),
};

export const app = createKoiApp({
  name: "__APP_NAME__", // its folder in the vault
  title: "__APP_TITLE__",
  id: "__APP_ID__", // the app id on the system and in app stores
  window: { width: 1100, height: 720 },
  collections,
});

export const { start, KoiShell, useCollection, useSingle } = app;
