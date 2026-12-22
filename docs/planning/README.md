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
- **The app describes its records with a Zod schema** (e.g. `z.object({ title: z.string(), done: z.boolean() })`), which gives both the check and the TypeScript type. koi-core skips a broken file (e.g. a task missing its title), keeps the rest working and reports which file is wrong.
- **TypeScript only, no Rust of our own.** On desktop koi-core calls Tauri's official plugins (files, folder dialog, settings). On Android the official dialog cannot pick folders (tested), so koi-core uses the community plugin `tauri-plugin-android-fs` (npm: `tauri-plugin-android-fs-api`), which wraps Android's folder picker. Each app only adds one line to register it. Its API changes often, so the version is pinned.
- **Android vault folder, tested on a real phone (Android 16):** the user picks the folder, the app asks Android to remember it, and after a restart it still reads and writes it without asking again. Hidden entries such as `.koicenter` show up in listings. There is no folder-watch call, so live updates on Android work by re-reading the folder listing (checked every few seconds while the app is open).
- **One package, React included.** koi-core is for React apps, so it has a single entry point with the vault, store and live updates, plus React hooks (e.g. one that gives a component the live list of a collection and re-renders when a file changes). React is a peer dependency (the app supplies it). Inside the repo the plain logic stays in its own folder, separate from the hooks.
- **Apps install koi-core as a git dependency** (from the GitHub repo). Where releases live later (a registry or not) is decided when needed. Tested with npm: the package builds itself on install (a `prepare` script), the build output stays git-ignored but must be listed under `"files": ["dist"]` in `package.json`, or npm drops it and the install contains no code. npm prints a warning that the install script isn't approved, but the build still runs. `npm update` picks up new commits.
- **File-system interface:** the stores talk to one small interface that desktop and Android each implement, and that tests can replace with an in-memory fake. Files are named by plain paths inside the vault (e.g. `tasks/abc.json`); each platform translates them (a real path on desktop, a walk from the picked folder on Android), so the stores never see Android's URIs.
- **Operations of the file-system interface:** `list(folder)` (names, file or folder, modified time), `readText(path)`, `writeText(path, text)`, `remove(path)`, `makeFolder(path)`, `exists(path)` and `rename(from, to)` (replaces the target if it exists; needed for the careful save). Appending a line (for series files) is left until the series store is planned.
- **Saving is careful:** write to a temp file (e.g. `abc.json.tmp`), then rename it over the real file, so readers and sync tools never see a half-written file. Leftover `.tmp` files are ignored when reading.
- **Record identity:** the store generates a unique random id (e.g. a UUID) when a record is created, and the file is `<collection>/<id>.json`. Two devices can add records at the same time without choosing the same name.
- **Record content:** a record file holds only the app's fields (e.g. `{ "title": "Buy milk", "done": false }`). The id is the file name and is not repeated inside.
- **Changing a record** passes only the fields to change (`update(id, { done: true })` keeps the title).
- **Broken files are returned, not hidden:** loading a collection gives `{ records, problems }`, where each problem names the file and what is wrong (e.g. "tasks/abc.json: title is missing").
- **Live updates use polling on every platform:** every few seconds the app lists the folder and compares file names and modified times with what it saw last time, and re-reads only the changed files. It needs nothing beyond the `FileSystem` interface, so desktop and Android behave the same and it is testable with the in-memory fake.
- **A separate live layer sits on top of `RecordCollection`:** it keeps the records in memory, polls for changes and tells listeners when something changed. `RecordCollection` itself stays simple (disk only). The React hooks use the live layer.
- **Vault layout:** one hidden folder `.koi-core/` belongs to the framework and holds the marker, a version file (so a future layout change can be detected) and the shared collections that several apps use (e.g. prices). Each app gets its own plain top-level folder (e.g. `kanban/tasks/abc.json`). The old KoiCenter layout (`apps/`, `data/`) is not carried over.
- **An unmarked folder is reported as "needs setup", not used silently:** koi-core has no screens, so it reports what it found (including whether the folder has other files) and the app asks the user to confirm. Only then does `setUp()` write anything.
- **The vault card is split:** first the logic that is the same everywhere (check the marker, set up a vault, per-app and shared folders), built on the `FileSystem` interface and tested with the in-memory fake. The desktop and Android parts (folder picker plus a real `FileSystem` each) are separate cards.
- **Apps get a restricted view of the vault:** `vault.app("kanban")` gives a `FileSystem` that only sees the `kanban/` folder and rejects paths that climb out of it (`../`), so one app's bug can't touch another app's files by accident. `vault.shared()` does the same for `.koi-core/shared/`. This guards against mistakes, not against a malicious app. Remembering the chosen folder is not part of the vault logic; it belongs to the device-local settings and platform cards.
- **Desktop adapter:** a `FileSystem` on Tauri's official `fs` plugin (no Rust of our own), plus a folder picker on the `dialog` plugin. The plugin lists names without modified times, so the adapter asks for each file's modified time separately (in parallel). That cost is measured in a real app with a few thousand files before we decide whether it needs a fix.
- **Desktop adapter, checked in a real Tauri window:** write, read, rename over an existing file, list (with real modified times), reading or removing a missing file all behave as the `FileSystem` rules say, and a missing path becomes `FileNotFoundError`. Two things an app must know: the folder picker has to ask for `recursive: true` (otherwise Tauri refuses files in sub-folders; `pickVaultFolder` does this), and the app's capability file must allow the fs permissions `exists`, `mkdir`, `read-dir`, `read-text-file`, `write-text-file`, `remove`, `rename` and `stat`.
- **Measured listing cost on desktop:** 3000 files take about 0.6 s per listing (the per-file modified-time calls dominate) and about 1 s to create. At a 3 s poll that is roughly a fifth of the time per collection.
- **Platform adapters are separate entry points:** `koi-core/desktop` (and later `koi-core/android`), so the main entry carries no platform plugins and an app only installs the plugins of the platform it targets. This is the one exception to "a single entry point".
- **Device-local settings are a typed object per app,** described with a Zod schema (like records) and saved as one JSON file (`settings.json`) in the OS per-app config folder, outside the vault. The schema's own `.default(...)` values are the defaults, so a missing or broken file falls back to them (and the problem is reported). koi-core keeps the remembered vault folder in its own settings object (`vault.json`) the same way.
- **Settings reach the config folder through the same `FileSystem` interface,** so the settings code is tested with the in-memory fake and depends on no framework. The platform parts hand over a `FileSystem` for their config folder.
- **No local index in the first version.** The app reads its files once, keeps them in memory and updates on file changes. An index can be added later if it gets slow.

## Open

- Whether rename-over-existing works on Android (the plugin's rename may refuse or create a copy when the name is taken). Needs a small phone test before we rely on the temp-file-then-rename save there.
- Whether polling every few seconds is fast enough and cheap enough on Android (battery), and what happens with thousands of files.
