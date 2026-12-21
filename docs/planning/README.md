# Plan

Only what the user has agreed. Built up step by step.

## Agreed

- koi-core is its own repo, next to koiui (the shared look).
- It is the bare framework for apps: libraries that apps install, not an app itself.
- **Targets:** desktop (Linux, Windows, macOS) and Android. iOS is dropped.
- **Device-local settings are per app,** stored in the OS's per-app config folder (outside the vault, so sync never touches them). Nothing is shared between apps: each app picks and remembers its own vault folder.
- AI is out of scope for now. It will come later as a separate layer.
- On its own, koi-core does four things:
  - **Vault:** choose or create the data folder, mark it as KoiCenter's, ask before using a folder it hasn't set up, and remember the choice.
  - **Store:** read and write the app's data, kept apart per app.
  - **Live updates:** the app notices changes to the files (from sync or hand edits) without a restart.
  - **Device-local settings:** a place for things that must not sync.
- **Expected data sizes:** a few thousand items for most things, maybe tens of thousands for prices. Large histories such as prices could be one file per ticker.
- **Ways to store data:** one JSON file per record for ordinary data, and for big histories (like the prices of one ticker) one file with one line of JSON per entry (JSON Lines, e.g. `prices/AAPL.jsonl`). Documents are a third kind (below).
- **Documents are a third kind of data:** one Markdown (`.md`) file per document, with a small header block of fields (front matter, e.g. title, tags, date) between `---` markers.
- **Collections are declared in the app's code.** At startup the app passes a list like `{ name: "tasks", kind: "records" }`. Each collection is one folder in the vault.
- **The app also lists the fields of its records.** koi-core skips a broken file (e.g. a task missing its title), keeps the rest working and reports which file is wrong.
- **TypeScript only at first.** koi-core has no Rust of its own and calls Tauri's official plugins (files, folder dialog, settings). Own Rust is added only if a small Android test shows those plugins aren't enough.
- **Two packages in one repo:** a core package with no React in it (vault, store, live updates), and a small React package with hooks (e.g. one that gives a component the live list of a collection and re-renders when a file changes).
- **Apps install koi-core as a git dependency** (from the GitHub repo). Where releases live later (a registry or not) is decided when needed.
- **No local index in the first version.** The app reads its files once, keeps them in memory and updates on file changes. An index can be added later if it gets slow.

## Open

- How choosing and reading the vault folder works on Android (it handles folders differently from desktop), and whether file watching works there.
- How a git dependency works when one repo holds two packages and they must be built on install. This needs a small test before we rely on it.
