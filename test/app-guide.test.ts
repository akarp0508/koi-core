import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

/**
 * APP-GUIDE.md names koi-core's parts in `backticks`. These tests fail when one of them no longer exists,
 * so the guide can't silently teach a renamed or removed thing.
 */
const root = join(__dirname, "..");
const guide = readFileSync(join(root, "APP-GUIDE.md"), "utf8");
const codeSpans = [...guide.matchAll(/`([^`]+)`/g)].map((match) => match[1]);

const templateScripts = Object.keys(JSON.parse(readFileSync(join(root, "template/app/package.json"), "utf8")).scripts);
const entryPoints = Object.keys(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).exports);

/** Every source file's text, to look names up in. */
function sourceText(folder: string): string {
  return readdirSync(folder)
    .map((entry) => {
      const path = join(folder, entry);
      return statSync(path).isDirectory() ? sourceText(path) : readFileSync(path, "utf8");
    })
    .join("\n");
}
const source = sourceText(join(root, "src"));

// Words in the guide's code examples that stand for the app's own things, not koi-core's.
const EXAMPLE_WORDS = new Set(["Screen"]);

test("every script the guide names is in the template", () => {
  // "npm run dev", and short ones like "android:dev" after "npm run android:init /".
  const scripts = codeSpans.flatMap((span) => /^npm run (\S+)$/.exec(span)?.[1] ?? (/^[a-z]+:[a-z]+$/.test(span) ? span : []));
  expect(scripts.length).toBeGreaterThan(0);
  for (const script of scripts) expect(templateScripts, `npm run ${script}`).toContain(script);
});

test("every file the guide names is in the template, and every entry point in the package", () => {
  for (const span of codeSpans.filter((span) => /^(src\/|app-icon)/.test(span))) {
    expect(existsSync(join(root, "template/app", span)), span).toBe(true);
  }
  for (const span of codeSpans.filter((span) => span.startsWith("koi-core/"))) {
    expect(entryPoints, span).toContain(`./${span.slice("koi-core/".length)}`);
  }
});

test("every name the guide uses exists in koi-core's code", () => {
  const names = new Set<string>();
  for (const span of codeSpans) {
    if (/^(npm|npx|src\/|app-icon|koi-core\/|\.koi)/.test(span) || span.includes(":")) continue;
    for (const [word] of span.matchAll(/[A-Za-z_][A-Za-z0-9_]*/g)) if (!EXAMPLE_WORDS.has(word)) names.add(word);
  }
  expect(names.size).toBeGreaterThan(20);
  const missing = [...names].filter((name) => !new RegExp(`\\b${name}\\b`).test(source));
  expect(missing).toEqual([]);
});

test("koi-core new gives the app a CLAUDE.md that imports the guide", () => {
  const claude = readFileSync(join(root, "template/app/CLAUDE.md"), "utf8");
  expect(claude).toContain("@node_modules/koi-core/APP-GUIDE.md");
  expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).files).toContain("APP-GUIDE.md");
});
