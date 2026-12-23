# CLAUDE.md

## Status

Building piece by piece, guided by the plan in `docs/planning/`. Don't write code for a piece until its plan is agreed with the user. Only write into the docs what the user has agreed; open ideas stay in chat. Build one piece at a time.

## Commands

- `npm run build`: compile to `dist/` (git-ignored, but listed under `files` in `package.json`, so installs from git carry it).
- `npm test`: run the Vitest tests in `test/`.

Layout: `src/core/` is plain logic with no React, `src/react/` holds the hooks, and `src/index.ts` exports both. `src/app/` is the `koi-core/app` entry (start-up screens on koi-ui, platform picked at run time); `src/desktop/` and `src/android/` are the platform entries. `src/core/tools.ts` (with the tools generated per collection kind in `src/core/generated-tools/`), `approvals.ts`, `undo-log.ts`, `agent-server.ts` and `chat.ts` are the AI logic, and `template/tauri-ai/` is the Rust that the generated Tauri project gets for apps that pass `tools`. `src/cli/` is the `koi-core` command (`scripts/koi-core.mjs` runs its build): `new` copies `template/app/`, and `dev`/`build`/`android` generate an app's `.koi/` folder from `template/tauri/` and `src/cli/generate.ts`. `src/vite/` and `tsconfig.app.json` are the shared app config.

koi-core is general purpose: keep names, docs and examples generic, not shaped around one app.

## What it is

koi-core is the data and app-plumbing layer used by several Tauri + React apps. It also offers an app's data to external AI agents as tools (MCP) and an in-app chat that runs the user's own Claude Code; there is no model or API key inside koi-core. See `README.md` and `docs/planning/`.

## Conventions

- Commit style: `<Area>: <short description>` (e.g. `Docs: add README`).
- Never put personal info (names, machines, home paths) in committed files.
