# Notes example

A small app on koi-core: note lists and their notes (two related record collections) and a synced sort setting (a `single`), in the KoiShell. It uses the repo's own koi-core (`file:../..`), so it always runs the current code.

```sh
npm install
npm run setup        # builds koi-core and makes the app icons
cargo tauri dev
```

After changing koi-core, run `npm run build` in the repo root (or `npx tsc -w` there while working) and the example picks it up.
