#!/usr/bin/env node
// Creates a new koi-core app from the template.
//
//   node scripts/new-app.mjs <folder> [--title "My App"] [--id dev.example.myapp]
//
// The folder's last part is the app's name: its folder in the vault, the npm package and the
// Rust crate (e.g. "../tasks" gives "tasks"). Then, in the new folder:
//   npm install
//   npm run setup                     (makes the app icons from app-icon.svg)
//   cargo tauri dev                   (desktop)
//   cargo tauri android init          (once, for Android; needs the Android SDK)
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const option = (flag) => {
  const at = args.indexOf(flag);
  if (at === -1) return undefined;
  const [, value] = args.splice(at, 2);
  return value;
};
const title = option("--title");
const id = option("--id");
const target = args[0];

if (!target || args.length !== 1) {
  console.error('Usage: node scripts/new-app.mjs <folder> [--title "My App"] [--id dev.example.myapp]');
  process.exit(1);
}

const folder = resolve(target);
const name = basename(folder);
if (!/^[a-z][a-z0-9-]*$/.test(name)) {
  console.error(`"${name}" can't be an app name: use lower case letters, digits and dashes, starting with a letter.`);
  process.exit(1);
}
if (existsSync(folder) && readdirSync(folder).length > 0) {
  console.error(`${folder} already exists and is not empty.`);
  process.exit(1);
}

const words = name.split("-");
const values = {
  __APP_NAME__: name,
  __APP_TITLE__: title ?? words.map((word) => word[0].toUpperCase() + word.slice(1)).join(" "),
  __APP_ID__: id ?? `dev.koi.${words.join("")}`,
  __CRATE__: name.replaceAll("-", "_"),
};

const template = join(dirname(fileURLToPath(import.meta.url)), "..", "template");
cpSync(template, folder, { recursive: true });

/** Fills in the placeholders in every text file under `path`. */
function fill(path) {
  for (const entry of readdirSync(path)) {
    const file = join(path, entry);
    if (statSync(file).isDirectory()) {
      fill(file);
      continue;
    }
    let text = readFileSync(file, "utf8");
    for (const [placeholder, value] of Object.entries(values)) text = text.replaceAll(placeholder, value);
    writeFileSync(file, text);
  }
}
fill(folder);

// Stored as "gitignore" in the template: npm and git treat a real .gitignore there specially.
renameSync(join(folder, "gitignore"), join(folder, ".gitignore"));
renameSync(join(folder, "src-tauri", "gitignore"), join(folder, "src-tauri", ".gitignore"));

console.log(`Created ${values.__APP_TITLE__} in ${folder}. Next:
  cd ${target}
  npm install
  npm run setup
  cargo tauri dev`);
