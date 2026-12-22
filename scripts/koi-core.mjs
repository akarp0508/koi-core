#!/usr/bin/env node
// koi-core's command line. Creates a new app from the template:
//
//   npx github:akarp0508/koi-core new <folder> [--title "My App"] [--id dev.example.myapp] [--no-install]
//
// The folder's last part is the app's name: its folder in the vault, the npm package and the
// Rust crate (e.g. "../tasks" gives "tasks"). It copies the template, fills in the names, runs
// `npm install` and makes the icons. Then: `cd <folder>` and `cargo tauri dev`.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const usage = 'Usage: koi-core new <folder> [--title "My App"] [--id dev.example.myapp] [--no-install]';

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Takes `--flag value` out of `args`; gives the value, or undefined if the flag isn't there. */
function takeOption(args, flag) {
  const at = args.indexOf(flag);
  if (at === -1) return undefined;
  const [, value] = args.splice(at, 2);
  if (value === undefined) fail(`${flag} needs a value.\n${usage}`);
  return value;
}

/** Fills in the placeholders in every file under `path`. */
function fillPlaceholders(path, values) {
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

/** Runs a command in `cwd`, showing its output. Gives whether it worked. */
function run(command, args, cwd) {
  console.log(`\n> ${command} ${args.join(" ")}`);
  return spawnSync(command, args, { cwd, stdio: "inherit" }).status === 0;
}

function createApp(args) {
  const title = takeOption(args, "--title");
  const id = takeOption(args, "--id");
  const install = !args.includes("--no-install");
  const rest = args.filter((arg) => arg !== "--no-install");
  if (rest.length !== 1) fail(usage);

  const folder = resolve(rest[0]);
  const name = basename(folder);
  if (!/^[a-z][a-z0-9-]*$/.test(name)) {
    fail(`"${name}" can't be an app name: use lower case letters, digits and dashes, starting with a letter.`);
  }
  if (existsSync(folder) && readdirSync(folder).length > 0) fail(`${folder} already exists and is not empty.`);

  const words = name.split("-");
  const values = {
    __APP_NAME__: name,
    __APP_TITLE__: title ?? words.map((word) => word[0].toUpperCase() + word.slice(1)).join(" "),
    __APP_ID__: id ?? `dev.koi.${words.join("")}`,
    __CRATE__: name.replaceAll("-", "_"),
  };

  const template = join(dirname(fileURLToPath(import.meta.url)), "..", "template");
  cpSync(template, folder, { recursive: true });
  fillPlaceholders(folder, values);
  // Stored as "gitignore" in the template: npm leaves out files named .gitignore when packing.
  renameSync(join(folder, "gitignore"), join(folder, ".gitignore"));
  renameSync(join(folder, "src-tauri", "gitignore"), join(folder, "src-tauri", ".gitignore"));
  console.log(`Created ${values.__APP_TITLE__} in ${folder}.`);

  if (install) {
    if (!run("npm", ["install"], folder)) fail("npm install failed. Fix the problem above, then run it again in the app's folder.");
    if (!run("npm", ["run", "setup"], folder)) {
      console.warn("\nMaking the icons failed (is cargo-tauri installed?). Run `npm run setup` in the app's folder later.");
    }
  }
  console.log(`\nNext:\n  cd ${rest[0]}\n${install ? "" : "  npm install\n  npm run setup\n"}  cargo tauri dev`);
}

const [command, ...args] = process.argv.slice(2);
if (command === "new") createApp(args);
else fail(usage);
