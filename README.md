# koi-core

A general-purpose core for Tauri + React apps on desktop (Linux, Windows, macOS) and Android. It handles everything an app needs for its data, so the app itself only holds its screens. It pairs with koi-ui, the shared look.

- **Vault:** the user picks a data folder once, which is synced by any tool (Syncthing, a cloud folder, ...). Several apps can share it; each has its own top-level folder.
- **Records:** collections declared with Zod schemas. Each device writes only its own file per collection, and the devices' files are merged field by field, so the sync tool never sees two devices writing the same file.
- **Documents:** Markdown files with a small YAML header, one file each, read and written like records.
- **Live updates:** changes arriving from other devices show up without a restart.
- **AI (desktop):** an app can offer its data to AI agents as tools, with the user's approval for every change, and an in-app chat that runs the user's own Claude Code.
- **Start-up flow:** choosing, checking and setting up the vault, with screens.
- **Error screen:** an error while loading the data, or a crash in a screen, shows a card with Try again, Restart app, Choose another folder and Start blank… (moves the app's folder aside to `<app>.broken-<date>`), never a blank window.

## A new app

```sh
npx github:akarp0508/koi-core new my-app --title "My App"   # creates and installs it
cd my-app
npm run dev                     # desktop
npm run android:init            # once, for Android (needs the Android SDK)
npm run android:dev             # on a phone connected over USB
npm test                        # its tests (Vitest)
```

An app repo holds only its own code:

```
my-app/
  package.json        dependencies, scripts that call koi-core, and allowScripts (see below)
  tsconfig.json       one line: extends koi-core/tsconfig.app.json
  app-icon.svg        the source of the app's icons
  src/data.ts         its data and settings (createKoiApp)
  src/App.tsx         its screens (export App)
  src/App.test.tsx    an example test (testApp)
  CLAUDE.md           imports koi-core's guide for Claude
```

koi-core and koi-ui come from git and are compiled by their `prepare` script when they are installed. npm will soon run such scripts only for packages the app approves, so the app's `package.json` approves these two: `"allowScripts": { "github:akarp0508/koi-core": true, "github:akarp0508/koi-ui": true }` (`koi-core new` writes it; an older app adds it).

```tsx
// src/data.ts
import { records, single } from "koi-core";
import { createKoiApp } from "koi-core/app";
import { z } from "zod";

export const app = createKoiApp({
  name: "my-app",                       // its folder in the vault
  title: "My App",
  id: "dev.example.myapp",              // the app id on the system
  window: { width: 1100, height: 720 },
  collections: {
    notes: records(z.object({ text: z.string(), done: z.boolean().default(false) })),
    settings: single(z.object({ sortBy: z.string().default("text") })),
  },
});
export const { start, KoiShell, useCollection, useSingle } = app;

// src/App.tsx: the screens, inside <KoiShell nav={...} settings={...}>.
const { records: notes, create, update, remove } = useCollection("notes");
```

Starting data goes in `records(schema, { seed: { todo: { title: "To do" } } })`: records with fixed ids, created once per vault. Two devices that start before syncing don't double them, and one the user deletes stays deleted.

When a later version of the app changes a collection's shape, give it a version and a step from the one before: `records(tagSchema, { version: 2, migrate: { 2: (old) => ({ name: old.title, color: "grey" }) } })` (also for `single`). Data written by an older version is migrated when read; an older app on another device skips the newer data and says to update. Moving data between collections is the app's own one-time code.

On every `dev`, `build` or `android ...` run, koi-core makes the rest in a git-ignored `.koi/` folder: the Tauri project (plugins, permissions, icons), the page and the entry, and it runs Vite with its own settings. So updates reach every app with `npm update`. If an app needs to change those files by hand, `npx koi-core eject` writes them into the app for good. See `examples/notes/` for a small complete app.

## Ordered lists

Items that have a place in a list (cards in a column, rows of a playlist) keep their place in a field of their own instead of the parent holding a list of ids: a `position` key (short text) next to the parent's id. Moving an item changes only that item, so devices that move different items never get in each other's way, and nothing needs repairing.

```tsx
cards: records(z.object({ title: z.string(), columnId: z.string(), position: z.string() })),

const inColumn = sortByPosition(cards.filter((card) => card.columnId === column.id));
// dropped at `index` among the column's other cards:
const others = inColumn.filter((card) => card.id !== movedId);
await update(movedId, { columnId: column.id, position: positionAt(others, index) });
```

`positionBetween(before, after)` makes a key between two others, `positionsFor(count)` makes keys for starting data, and `sortByPosition` orders by key and then by id, so every device shows the same order.

## Documents

Notes, articles or anything that is mostly text can be Markdown documents instead of records. Each is one file, `<app>/<name>/<id>.md`, that any editor can open: the fields are a YAML header between `---` lines and the text under it is the body.

```tsx
// data.ts, in collections:
notes: documents(z.object({ title: z.string(), tags: z.array(z.string()).default([]) })),

// a screen:
const { documents, problems, create, update, remove } = useDocuments("notes");
await create({ id: "first", title: "First", body: "# Hello" });   // the id is optional (else random); it becomes the file name
await update("first", { body: "Changed" });                      // only what is given changes
```

A document is `{ id, ...fields, body }`, so a schema can't use the names `id` and `body`. The body is kept exactly as written. The newest save wins when two devices change the same file; a conflict copy that a sync tool leaves next to it (`name.sync-conflict-...md`) is not used but listed in `problems`, as are files with a broken header or fields that fail the schema. Everything is loaded at start and updated by checking the files every few seconds, like records.

For agents a documents collection gets `<name>_list` (fields and the first 200 characters of each body; `text` finds documents whose fields or body contain it) and `<name>_get` (the whole body), plus `<name>_create`, `<name>_update` and `<name>_delete` with `"write"`, which can be undone like other changes. An app's own tools get a `DocumentsHandle` for it in `collections`.

## Series

Big histories, such as daily prices or a step count, are series: named lists of points told apart by a key field. Each series is one JSON Lines file per device (one point per line), `<app>/<name>/<series>/devices/<device>.jsonl`, so adding a point appends a line instead of rewriting the file.

```tsx
// data.ts, in collections:
prices: series(z.object({ at: z.string(), close: z.number() }), { key: "at" }),

// a screen:
const { points, loading, add, remove, removeSeries } = useSeries("prices", "AAPL", { last: 90 }); // or { from, to } by key
await add([{ at: "2026-12-22", close: 249.8 }]);   // a point whose key is there already is replaced
const names = useSeriesNames("prices");             // ["AAPL", "MSFT", ...]
```

A series is read only when a screen or tool first asks for it (`loading` until then), then kept live like records; the names come from the folders without reading them. Points are sorted by key: numbers by value, text as text (so ISO dates are in time order). Every change is an appended line with a stamp, and devices merge by key, newest wins; a removal is a line that hides the point on every device. When most of this device's lines are replaced ones, its file is rewritten without them. A series exists once it has a point, and `removeSeries` takes it out of the names on every device (a small mark in `<name>/.removed/`); names use letters, digits, `-`, `_` and `.`. The schema can't use the names `stamp` and `deleted`.

For agents a series collection gets `<name>_series` and `<name>_points` (at most 500 points per call), plus `<name>_add` and `<name>_remove` with `"write"`, which can be undone like other changes.

## Reading websites

An app's screens run in a web page, so the browser's CORS rule blocks reading most other sites with a plain `fetch`. `network: true` in `createKoiApp` adds Tauri's http plugin (desktop and Android, any http or https site), and the app's own `fetch`, with the same shape as the web's, goes through it:

```tsx
export const app = createKoiApp({ name: "prices", network: true, collections });
export const { fetch } = app;

const page = await (await fetch("https://www.example.com/quote?symbol=ABC")).text();
```

Outside Tauri (tests, a plain browser) it is the normal `fetch`, so tests mock `globalThis.fetch`. Without `network: true` it fails with a message saying so.

## AI agents and the chat (desktop only)

Passing `tools` to `createKoiApp` offers the app's data to AI agents; without it there is no AI at all (no server, no settings section, nothing extra in the generated Tauri project). The user switches it on in the settings popup. Then any MCP client, such as Claude Code, can connect to a server on `localhost` that is protected by a token, and the in-app chat (a `✦ Chat` button in the sidebar, which runs the user's own Claude Code on the app's tools) is available.

```tsx
createKoiApp({
  // ...
  about: "A task list. Each task has a title and can be done.",   // tells agents what the app is
  tools: {
    tasks: "write",     // generated tools only read, unless a collection is opted in to create/update/delete
    settings: false,    // false switches off every tool of a collection (or one tool by its name, e.g. tasks_delete)
    // The app's own tools: for data whose records have rules the generated tools don't know.
    tasks_finish: {
      description: "Mark a task as done.",
      input: z.object({ id: z.string() }),
      summary: ({ id }, ctx) => `Finish task "${ctx.collections.tasks.get(id)?.title}"`,   // the approval sentence
      run: async ({ id }, ctx) => ctx.collections.tasks.update(id, { done: true }),
    },
  },
  // chat: false,       // keep the tools but leave out the in-app chat
});
```

- **Approval:** every tool that changes something waits for the user's answer in a dialog, in the app's window (the window is flagged if it is in the background). The user can allow one tool for the session or for good, or all tools until the app closes or for good (both "for good" choices stay on this device, outside the vault, until "Ask again" or "Forget remembered approvals" in the settings).
- **Undo:** every change an agent makes through a tool's `collections` is noted, one step per tool call, until the app closes. Each chat tool line that changed data gets an Undo button, the AI settings list the recent changes (Undo, and Undo all since), and agents get an `undo_last` tool that asks first. Undo keeps any field that was changed again since, and says so. What a tool does outside `collections` can't be undone.
- **Screens can run the same tools:** `const finish = useAction("tasks_finish")` runs an app's own tool from its screen with no approval, so a screen and an agent do exactly the same thing. It gives what the tool's `run` returns, typed.
- **Tools in their own file:** `const tool = toolFor<typeof collections>()` (with `import type { collections } from "./data"`) makes tools whose `context.collections` is typed by the app's data: `tasks_finish: tool({ description, input, run: ({ id }, { collections }) => collections.tasks.update(id, { done: true }) })`.
- **Privacy:** the data a tool returns goes to the model. The chat and agents see only what the tools return.

## Themes

Every app has light, dark, system and koi-ui's own themes. More come from the vault, for all apps at once: one JSON file per theme in `.koi-core/shared/themes/`, e.g. `forest.json`:

```json
{ "name": "forest", "base": "dark", "tokens": { "--bg": "#0f1a14", "--accent": "#5fd38d" } }
```

A new name adds a theme to the picker; the name of an existing one (`dark`, `ocean`, ...) overrides its colours. `base` (light or dark) gives the colours the file leaves out. Only colour tokens with valid colours are used. Edits show up in running apps within a few seconds. Which theme is chosen stays per device and per app.

## Record forms

`RecordModal` adds or edits a record with boxes made from the collection's schema (text, number, true/false, `z.enum` choices, and the browser's date picker for `z.iso.date()`, which also checks the day is real). Labels come from the field names; exceptions are given where it's used:

```tsx
export const { useCollection, RecordModal, RecordForm } = app;   // in data.ts

<RecordModal
  collection="cards"
  title="New card"                                   // add record={card} to edit it (Delete appears)
  fields={{ description: { long: true }, columnId: { label: "Column", options: columnChoices }, position: { hidden: true } }}
  initial={{ columnId: "todo", position: "a" }}
  onClose={close}
/>
```

Edits save on close (or with `save="button"`: Save / Cancel), only the changed, valid fields. A hidden field starts empty like a box (`""`, `false`, its default); give it a real value with `initial`. `fields` can also be a function of the form's current values, so the fields follow one of them: `fields={(values) => ({ estimate: { unused: values.size !== "large" } })}`. An `unused` field has no box and is not saved (an edit clears a stored value), unlike a `hidden` one, whose value is kept. `emptyShows` is what an empty box shows until the user changes it, e.g. the start date in an optional end date: `(values) => ({ ends: { emptyShows: values.starts } })`. `onSave` / `onDelete` replace saving through the collection; what they return is ignored, so a tool can be passed straight in: `onSave={({ title }) => addCard({ title })}`. `RecordForm` is the same boxes without the dialog (e.g. a single on a settings page); the app keeps and saves its values.

## A guide for Claude

[`APP-GUIDE.md`](APP-GUIDE.md) holds koi-core's rules for whoever builds an app, in short. `koi-core new` writes a `CLAUDE.md` into the app that imports it from `node_modules`, so Claude Code reads it in every session and `npm update` brings the newest version. The app's own notes go under it.

## Testing an app

`koi-core/testing` gives an app ready for tests: an in-memory vault with every collection loaded (seeds applied), on one device and without polling, so changes show up at once.

```ts
import { testApp } from "koi-core/testing";
import { app } from "../src/data";

const t = await testApp(app);
await t.records("notes").create({ text: "Buy milk", done: false });
render(<NotesPage />, { wrapper: t.Wrapper });       // screens inside the app's shell, start-up skipped

const calling = t.tools.call("notes_create", { text: "From an agent" });
await t.approvals.approveNext();                    // or rejectNext(), approveAll()
```

`render` comes from the app's own React Testing Library. Each `testApp` call starts with an empty vault.

## Entry points

- `koi-core`: what an app needs to describe its data: `records`, `single`, `documents`, `series`, the position helpers, and `toolFor` with the tool types.
- `koi-core/app`: `createKoiApp` with the start-up screens and the platform picked at run time. Needs koi-ui.
- `koi-core/testing`: `testApp(app)` for an app's tests.
- `koi-core/desktop`, `koi-core/android`: the platform parts.
- `koi-core/internals`: everything koi-core is built from (vault, collections, live data, the low-level hooks `useLiveRecords` / `useLiveSingle` / `useLiveDocuments`, the shell-less `createBareKoiApp`, the AI pieces). For koi-core itself, its tests and rare special cases; it may change without notice.
- `koi-core/vite`: `koiVite()`, the Vite settings for an app (used by the command, and by ejected apps).
- The `koi-core` command: `new`, `dev`, `build`, `android init|dev|build`, `prepare`, `eject`.

## Developing

- `npm run build`: compile to `dist/`.
- `npm test`: run the tests.

## License

MIT, see [LICENSE](LICENSE).
