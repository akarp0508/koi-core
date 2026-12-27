// What `koi-core <command>` does. Runs in Node, in the app's folder.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SETTINGS_KEY, type KoiAppSettings } from "../app/settings.js";
import { androidMainActivity, completeSettings, folders, generateFiles, withReleaseSigning, type AppSettings, type FileSet } from "./generate.js";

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
  const { version } = JSON.parse(readFileSync(join(appDir, "package.json"), "utf8")) as { version?: string };
  return completeSettings((globalThis as Record<string, unknown>)[SETTINGS_KEY] as KoiAppSettings | undefined, version);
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

/**
 * Puts koi-core's main activity into the Android project, if there is one (after `android init`).
 * Tauri makes the file once; koi-core keeps it at its own version from then on.
 */
function updateAndroidActivity(appDir: string): void {
  const javaDir = join(appDir, folders("generated").tauri, "gen", "android", "app", "src", "main", "java");
  if (!existsSync(javaDir)) return;
  const activity = findFile(javaDir, "MainActivity.kt");
  if (!activity) return;
  const packageName = /^package\s+([\w.]+)/m.exec(readFileSync(activity, "utf8"))?.[1];
  if (!packageName) throw new Error(`Can't read the package of ${activity}`);
  writeChangedFiles("/", new Map([[activity, androidMainActivity(packageName)]]));
}

/** Adds release signing to the generated Android project's build file (see withReleaseSigning), once it exists. */
function updateAndroidSigning(appDir: string): void {
  const gradle = join(appDir, folders("generated").tauri, "gen", "android", "app", "build.gradle.kts");
  if (existsSync(gradle)) writeChangedFiles("/", new Map([[gradle, withReleaseSigning(readFileSync(gradle, "utf8"))]]));
}

/** The first file named `name` under `folder`, or undefined. */
function findFile(folder: string, name: string): string | undefined {
  for (const entry of readdirSync(folder)) {
    const path = join(folder, entry);
    if (statSync(path).isDirectory()) {
      const found = findFile(path, name);
      if (found) return found;
    } else if (entry === name) {
      return path;
    }
  }
  return undefined;
}

/** Generates the Tauri project, page and entry into `.koi/`. Run before every dev or build. */
export async function prepare(appDir: string): Promise<AppSettings> {
  const settings = await readSettings(appDir);
  const files = generateFiles(settings, "generated", join(templateDir, "tauri"), cliPath, appDir);
  writeChangedFiles(appDir, files);
  updateAndroidActivity(appDir);
  updateAndroidSigning(appDir);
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

/** The dev server's ports (see koiVite): the page, and hot reload. */
const DEV_PORTS = [1420, 1421];

/** The adb command: on the PATH, or in the Android SDK. Undefined if there is none. */
function findAdb(): string | undefined {
  const sdk = process.env.ANDROID_HOME ?? process.env.ANDROID_SDK_ROOT;
  const candidates = ["adb", ...(sdk ? [join(sdk, "platform-tools", "adb")] : [])];
  return candidates.find((candidate) => spawnSync(candidate, ["version"], { stdio: "ignore" }).status === 0);
}

/**
 * `extra` goes to the Tauri CLI as it is. For `dev`, the phone reaches the dev server through the
 * USB cable (`adb reverse`), so it works on any network and with the computer's firewall up;
 * passing your own `--host` uses the network instead.
 */
export async function android(appDir: string, action: "init" | "dev" | "build", extra: string[] = []): Promise<void> {
  await prepare(appDir);
  const args = ["android", action, ...extra];
  if (action === "dev" && !extra.some((arg) => arg.startsWith("--host"))) {
    const adb = findAdb();
    if (adb) {
      for (const port of DEV_PORTS) run(adb, ["reverse", `tcp:${port}`, `tcp:${port}`], { cwd: appDir });
      args.push("--host", "127.0.0.1");
    } else {
      console.warn("adb not found (add the Android SDK's platform-tools to PATH): the phone has to reach this computer over the network.");
    }
  }
  tauri(appDir, args);
  if (action === "init") {
    updateAndroidActivity(appDir);
    updateAndroidSigning(appDir);
    makeIcons(appDir, true); // now also into the new Android project
  }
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

