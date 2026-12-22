# Notes example

A small app on koi-core: note lists and their notes (two related record collections) and a synced sort setting (a `single`), in the KoiShell. It uses the repo's own koi-core (`file:../..`), so it always runs the current code.

The app is only `src/data.ts`, `src/App.tsx`, `app-icon.svg` and the two config files: koi-core makes the Tauri project, page and entry in `.koi/` on every run.

```sh
npm install
npm run setup        # builds the repo's koi-core
npm run dev
```

After changing koi-core, run `npm run build` in the repo root (or `npx tsc -w` there while working), then reload the window (Ctrl+R) or restart `npm run dev`: hot reload alone can mix old and new koi-core code.
