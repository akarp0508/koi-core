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
- **TypeScript only, no Rust of our own.** On desktop koi-core calls Tauri's official plugins (files, folder dialog, settings). On Android the official dialog cannot pick folders (tested), so koi-core uses the community plugin `tauri-plugin-android-fs` (npm: `tauri-plugin-android-fs-api`), which wraps Android's folder picker. Each app only adds one line to register it. Its API changes often, so the version is pinned.
- **Android vault folder, tested on a real phone (Android 16):** the user picks the folder, the app asks Android to remember it, and after a restart it still reads and writes it without asking again. Hidden entries such as `.koicenter` show up in listings. There is no folder-watch call, so live updates on Android work by re-reading the folder listing (checked every few seconds while the app is open).
- **One package, React included.** koi-core is for React apps, so it has a single entry point with the vault, store and live updates, plus React hooks (e.g. one that gives a component the live list of a collection and re-renders when a file changes). React is a peer dependency (the app supplies it). Inside the repo the plain logic stays in its own folder, separate from the hooks.
- **Apps install koi-core as a git dependency** (from the GitHub repo). Where releases live later (a registry or not) is decided when needed. Tested with npm: the package builds itself on install (a `prepare` script), the build output stays git-ignored but must be listed under `"files": ["dist"]` in `package.json`, or npm drops it and the install contains no code. npm prints a warning that the install script isn't approved, but the build still runs. `npm update` picks up new commits.
- **No local index in the first version.** The app reads its files once, keeps them in memory and updates on file changes. An index can be added later if it gets slow.

## Open

- How koi-core hides the difference between desktop and Android folder access behind one interface, so apps don't care which platform they run on.
- Whether polling every few seconds is fast enough and cheap enough on Android (battery), and what happens with thousands of files.
