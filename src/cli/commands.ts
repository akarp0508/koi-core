// What `koi-core <command>` does. Runs in Node, in the app's folder.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SETTINGS_KEY, type KoiAppSettings } from "../app/settings.js";
import { completeSettings, folders, generateFiles, type AppSettings, type FileSet } from "./generate.js";

// This file is dist/cli/commands.js inside the koi-core package.
const koiCoreRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const cliPath = join(koiCoreRoot, "scripts", "koi-core.mjs");
const templateDir = join(koiCoreRoot, "template");

/** Reads the settings the app gives createKoiApp, by loading its src/data.ts in Node. */
export async function readSettings(appDir: string): Promise<AppSettings> {
  const dataFile = join(appDir, "src", "data.ts");
  if (!existsSync(dataFile)) throw new Error(`No src/data.ts in ${appDir}: run koi-core in the app's folder`);
  const { runnerImport } = await import("vite");
  await runnerImport(dataFile, { root: appDir, configFile: false, logLevel: "error" });
  return completeSettings((globalThis as Record<string, unknown>)[SETTINGS_KEY] as KoiAppSettings | undefined);
}

/** Writes the files whose content changed (so Rust doesn't rebuild for nothing). Gives how many it wrote. */
export function writeChangedFiles(appDir: string, files: FileSet): number {
  let written = 0;
  for (const [path, text] of files) {
    const target = join(appDir, path);
    if (existsSync(target) && readFileSync(target, "utf8") === text) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
    written++;
  }
  return written;
}

/** Runs a command, showing its output. Throws if it fails. */
function run(command: string, args: string[], options: { cwd: string; env?: NodeJS.ProcessEnv }): void {
  const result = spawnSync(command, args, { cwd: options.cwd, env: options.env ?? process.env, stdio: "inherit" });
  if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${command} ${args.join(" ")} failed`);
}

/** Runs the Tauri CLI (`cargo tauri`) on the generated project. */
function tauri(appDir: string, args: string[]): void {
  const { web, tauri: tauriDir } = folders("generated");
  run("cargo", ["tauri", ...args], {
    cwd: join(appDir, web),
    env: { ...process.env, TAURI_APP_PATH: join(appDir, tauriDir), TAURI_FRONTEND_PATH: join(appDir, web) },
  });
}

/** Makes the icons from app-icon.svg when they are missing or the picture is newer. */
function makeIcons(appDir: string, force = false): void {
  const source = join(appDir, "app-icon.svg");
  if (!existsSync(source)) throw new Error("No app-icon.svg in the app's folder (the source of the app's icons)");
  const made = join(appDir, folders("generated").tauri, "icons", "icon.png");
  if (!force && existsSync(made) && statSync(made).mtimeMs >= statSync(source).mtimeMs) return;
  tauri(appDir, ["icon", source]);
}

/** Generates the Tauri project, page and entry into `.koi/`. Run before every dev or build. */
export async function prepare(appDir: string): Promise<AppSettings> {
  const settings = await readSettings(appDir);
  const files = generateFiles(settings, "generated", join(templateDir, "tauri"), cliPath, appDir);
  writeChangedFiles(appDir, files);
  makeIcons(appDir);
  return settings;
}

export async function dev(appDir: string): Promise<void> {
  await prepare(appDir);
  tauri(appDir, ["dev"]);
}

export async function build(appDir: string): Promise<void> {
  await prepare(appDir);
  tauri(appDir, ["build"]);
}

export async function android(appDir: string, action: "init" | "dev" | "build"): Promise<void> {
  await prepare(appDir);
  tauri(appDir, ["android", action]);
  if (action === "init") makeIcons(appDir, true); // now also into the new Android project
}

/** Runs Vite with koi-core's settings on the generated page. Tauri calls this before dev and build. */
export async function web(appDir: string, mode: "dev" | "build"): Promise<void> {
  const { createServer, build: viteBuild } = await import("vite");
  const { koiVite } = await import("../vite/index.js");
  const settings = koiVite({
    root: join(appDir, folders("generated").web),
    publicDir: join(appDir, "public"),
    build: { outDir: join(appDir, "dist"), emptyOutDir: true },
    // The page is in .koi/, the app's code next to it, and koi-core may be linked from elsewhere.
    server: { fs: { allow: [appDir, realpathSync(koiCoreRoot)] } },
  });
  // configFile: false, so a vite.config.ts in the app (there shouldn't be one) is not mixed in.
  const config = { ...settings, configFile: false as const };
  if (mode === "build") {
    await viteBuild(config);
    return;
  }
  const server = await createServer(config);
  await server.listen();
  server.printUrls();
}

/** Writes the generated files into the app for good, in the usual Tauri layout. */
export async function eject(appDir: string): Promise<void> {
  const settings = await readSettings(appDir);
  const files = generateFiles(settings, "ejected", join(templateDir, "tauri"), cliPath, appDir);
  const clashes = [...files.keys()].filter((path) => existsSync(join(appDir, path)));
  if (clashes.length > 0) throw new Error(`These files already exist, nothing was changed: ${clashes.join(", ")}`);
  writeChangedFiles(appDir, files);

  // From now on the app runs Tauri and Vite itself.
  const packageFile = join(appDir, "package.json");
  const pkg = JSON.parse(readFileSync(packageFile, "utf8"));
  pkg.scripts = {
    ...pkg.scripts,
    dev: "cargo tauri dev",
    build: "cargo tauri build",
    "android:init": "cargo tauri android init",
    "android:dev": "cargo tauri android dev",
    "android:build": "cargo tauri android build",
  };
  writeFileSync(packageFile, JSON.stringify(pkg, null, 2) + "\n");
  run("cargo", ["tauri", "icon", join(appDir, "app-icon.svg")], { cwd: appDir });
  console.log(
    "Ejected: src-tauri/, index.html, src/main.tsx and vite.config.ts are now the app's own.\n" +
      "The title, id and window in createKoiApp are no longer used: change them in src-tauri/tauri.conf.json.\n" +
      "Remove .koi/ and add src-tauri/icons to .gitignore if you don't want the icons in git.",
  );
}

/** Creates a new app from the template. */
export function createApp(target: string, options: { title?: string; id?: string; install: boolean }): void {
  const folder = resolve(target);
  const name = basename(folder);
  if (existsSync(folder) && readdirSync(folder).length > 0) throw new Error(`${folder} already exists and is not empty`);
  const settings = completeSettings({ name, title: options.title ?? titleFromName(name), id: options.id });

  cpSync(join(templateDir, "app"), folder, { recursive: true });
  fillPlaceholders(folder, {
    __APP_NAME__: settings.name,
    __APP_TITLE__: settings.title,
    __APP_ID__: settings.id,
  });
  // Stored as "gitignore" in the template: npm leaves out files named .gitignore when packing.
  renameSync(join(folder, "gitignore"), join(folder, ".gitignore"));
  console.log(`Created ${settings.title} in ${folder}.`);

  if (options.install) run("npm", ["install"], { cwd: folder });
  console.log(`\nNext:\n  cd ${target}\n${options.install ? "" : "  npm install\n"}  npm run dev`);
}

/** "my-tasks" -> "My Tasks". */
function titleFromName(name: string): string {
  return name
    .split("-")
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

function fillPlaceholders(path: string, values: Record<string, string>): void {
  for (const entry of readdirSync(path)) {
    const file = join(path, entry);
    if (statSync(file).isDirectory()) {
      fillPlaceholders(file, values);
      continue;
    }
    let text = readFileSync(file, "utf8");
    for (const [placeholder, value] of Object.entries(values)) text = text.replaceAll(placeholder, value);
    writeFileSync(file, text);
  }
}

