# Notes example

A small app on koi-core: a synced list of notes and a synced view setting (a `single`). It uses the repo's own koi-core (`file:../..`), so it always runs the current code.

```sh
npm install
npm run setup        # builds koi-core and makes the app icons
cargo tauri dev
```

After changing koi-core, run `npm run build` in the repo root (or `npx tsc -w` there while working) and the example picks it up.
