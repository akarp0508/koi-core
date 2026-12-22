# koi-core

A general-purpose core for Tauri + React apps on desktop (Linux, Windows, macOS) and Android. It handles everything an app needs for its data, so the app itself only holds its screens. It pairs with koi-ui, the shared look.

- **Vault:** the user picks a data folder once, which is synced by any tool (Syncthing, a cloud folder, ...). Several apps can share it; each has its own top-level folder.
- **Records:** collections declared with Zod schemas. Each device writes only its own file per collection, and the devices' files are merged field by field, so the sync tool never sees two devices writing the same file.
- **Live updates:** changes arriving from other devices show up without a restart.
- **Start-up flow:** choosing, checking and setting up the vault, with screens.

See [docs/planning/](docs/planning/README.md) for what is decided and why.

## A new app

From a checkout of this repo:

```sh
node scripts/new-app.mjs ../my-app --title "My App"
cd ../my-app
npm install
npm run setup                   # makes the app icons
cargo tauri dev                 # desktop
cargo tauri android init        # once, for Android (needs the Android SDK)
cargo tauri android dev
```

The template sets up the Tauri plugins (fs, dialog, os, persisted-scope on desktop, android-fs on Android) and their permissions. An app then is:

```tsx
// data.ts
import { records, single } from "koi-core";
import { createKoiApp } from "koi-core/app";
import { z } from "zod";

export const { KoiApp, useCollection, useSingle } = createKoiApp({
  name: "my-app",       // its folder in the vault
  title: "My App",
  collections: {
    notes: records(z.object({ text: z.string(), done: z.boolean().default(false) })),
    settings: single(z.object({ sortBy: z.string().default("text") })),
  },
});

// main.tsx: <KoiApp><App /></KoiApp>
// in a screen:
const { records: notes, create, update, remove } = useCollection("notes");
```

## Entry points

- `koi-core`: the plain logic (vault, records, live updates, settings) and the bare `createKoiApp`, which takes an opened vault and device id (for tests and custom setups).
- `koi-core/app`: `createKoiApp` with the start-up screens and the platform picked at run time. Needs koi-ui.
- `koi-core/desktop`, `koi-core/android`: the platform parts.

## Developing

- `npm run build`: compile to `dist/`.
- `npm test`: run the tests.
