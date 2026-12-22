# koi-core

A general-purpose core for Tauri + React apps on desktop (Linux, Windows, macOS) and Android. It handles everything an app needs for its data, so the app itself only holds its screens. It pairs with koi-ui, the shared look.

- **Vault:** the user picks a data folder once, which is synced by any tool (Syncthing, a cloud folder, ...). Several apps can share it; each has its own top-level folder.
- **Records:** collections declared with Zod schemas. Each device writes only its own file per collection, and the devices' files are merged field by field, so the sync tool never sees two devices writing the same file.
- **Live updates:** changes arriving from other devices show up without a restart.
- **Start-up flow:** choosing, checking and setting up the vault, with screens.

See [docs/planning/](docs/planning/README.md) for what is decided and why.

## A new app

```sh
npx github:akarp0508/koi-core new my-app --title "My App"   # creates and installs it
cd my-app
npm run dev                     # desktop
npm run android:init            # once, for Android (needs the Android SDK)
npm run android:dev             # on a phone connected over USB
```

An app repo holds only its own code:

```
my-app/
  package.json        dependencies, and scripts that call koi-core
  tsconfig.json       one line: extends koi-core/tsconfig.app.json
  app-icon.svg        the source of the app's icons
  src/data.ts         its data and settings (createKoiApp)
  src/App.tsx         its screens (export App)
```

```tsx
// src/data.ts
import { records, single } from "koi-core";
import { createKoiApp } from "koi-core/app";
import { z } from "zod";

export const { start, KoiShell, useCollection, useSingle } = createKoiApp({
  name: "my-app",                       // its folder in the vault
  title: "My App",
  id: "dev.example.myapp",              // the app id on the system
  window: { width: 1100, height: 720 },
  collections: {
    notes: records(z.object({ text: z.string(), done: z.boolean().default(false) })),
    settings: single(z.object({ sortBy: z.string().default("text") })),
  },
});

// src/App.tsx: the screens, inside <KoiShell nav={...} settings={...}>.
const { records: notes, create, update, remove } = useCollection("notes");
```

On every `dev`, `build` or `android ...` run, koi-core makes the rest in a git-ignored `.koi/` folder: the Tauri project (plugins, permissions, icons), the page and the entry, and it runs Vite with its own settings. So updates reach every app with `npm update`. If an app needs to change those files by hand, `npx koi-core eject` writes them into the app for good. See `examples/notes/` for a small complete app.

## Entry points

- `koi-core`: the plain logic (vault, records, live updates, settings) and the bare `createKoiApp`, which takes an opened vault and device id (for tests and custom setups).
- `koi-core/app`: `createKoiApp` with the start-up screens and the platform picked at run time. Needs koi-ui.
- `koi-core/desktop`, `koi-core/android`: the platform parts.
- `koi-core/vite`: `koiVite()`, the Vite settings for an app (used by the command, and by ejected apps).
- The `koi-core` command: `new`, `dev`, `build`, `android init|dev|build`, `prepare`, `eject`.

## Developing

- `npm run build`: compile to `dist/`.
- `npm test`: run the tests.
