# Building a koi-core app

Rules for working on an app made with `koi-core new`. The README of koi-core explains each part in full.

## Layout and commands

- The app is `src/data.ts` (its data), `src/App.tsx` (its screens) and `app-icon.svg`. The `.koi/` folder (Tauri project, page, icons) is generated on every run: never edit it. If a Tauri file must change, `npx koi-core eject` writes them into the app for good.
- `npm run dev` runs the desktop app, `npm run build` builds it, `npm run android:init` / `android:dev` / `android:build` do the same for Android, `npm test` runs the tests (Vitest; `src/App.test.tsx` is an example).
- `data.ts` exports the app object, then takes what the screens use from it: `export const collections = { ... }`, `export const app = createKoiApp({ ..., collections })` and `export const { start, KoiShell, useCollection, useSingle, RecordModal } = app`.

## Data

- Every collection is declared in `data.ts` with a Zod schema: `records` (a list), `single` (one value, e.g. settings), `documents` (Markdown files) or `series` (big histories of points by a key, e.g. daily prices). Screens read them with `useCollection`, `useSingle`, `useDocuments` and `useSeries` (with a range, e.g. `{ last: 90 }`).
- Order items with a `position` field on the item (`positionAt`, `positionBetween`, `sortByPosition`), never with a list of ids in a parent.
- Starting data (default columns, categories) goes in `seed` with fixed ids, never in a first-start hook.
- When a stored shape changes, bump the collection's `version` and add a `migrate` step from the version before. Moving data between collections is one-time app code, run at start as normal edits.

## Screens

- Use koi-ui components and tokens inside `KoiShell`, with as little custom CSS as possible. If koi-ui lacks something, suggest adding it to koi-ui instead of building it in the app.
- The app's settings go in the shell's settings popup, not on a screen of their own: `<KoiShell settings={[{ label: "Prices", content: <PriceSettings /> }]}>` (tabs, before koi-core's General and AI tabs), or one node for a single tab named after the app.
- Languages: the person chooses one in koi-core's General tab (for all koi apps, with an override for this app), so an app has no language setting of its own. Pass the languages the app has texts in, `createKoiApp({ ..., languages: ["pl"] })` (codes from `LANGUAGES`; English always counts), and read the one to show with `useLanguage()`.
- Add and edit dialogs are `RecordModal` (`fields` for labels, long text, choices and hidden fields, or a function of the form's values so fields can follow one of them; `unused` fields have no box and are not saved; `initial` for starting values; hidden fields start empty like boxes). `onSave` can be a `useAction` call as is. `RecordForm` gives the same boxes without a dialog.

## Websites

- To read another site (prices, feeds), pass `network: true` to `createKoiApp` and use the app's `fetch` (`export const { fetch } = app`), never a plain `fetch`, which the browser's CORS rule blocks. Tests mock `globalThis.fetch`.

## AI (only if the app passes `tools`)

- Generated tools only read; `"write"` under a collection's name lets agents change it. Data with rules (e.g. moving a card) gets the app's own tools, which screens run with `useAction` (typed by what `run` returns). Own tools in their own file are made with `const tool = toolFor<typeof collections>()` (with `import type { collections } from "./data"`, which avoids an import loop), so `collections` is typed without casts. An own tool changes data only through the `collections` it is given, so its changes can be undone. `about` says in a sentence or two what the app's data is.

## Tests

- Use `testApp` from `koi-core/testing`: `const t = await testApp(app)`, data through `t.records`, `t.single`, `t.documents` and `t.series`, screens with `render(<Screen />, { wrapper: t.Wrapper })`, tool approvals with `t.approvals`. Don't build vaults or live collections by hand.
