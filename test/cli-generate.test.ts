import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { androidMainActivity, completeSettings, generateFiles } from "../src/cli/generate";

const templateDir = join(__dirname, "..", "template", "tauri");

describe("completeSettings", () => {
  test("fills in the defaults", () => {
    expect(completeSettings({ name: "my-tasks" })).toEqual({
      name: "my-tasks",
      title: "my-tasks",
      id: "dev.koi.mytasks",
      window: { width: 1100, height: 720 },
    });
  });

  test("rejects a missing call and a bad name", () => {
    expect(() => completeSettings(undefined)).toThrow("doesn't call createKoiApp");
    expect(() => completeSettings({ name: "My App" })).toThrow("can't be an app name");
  });
});

describe("generateFiles", () => {
  const settings = completeSettings({ name: "my-tasks", title: "My Tasks", window: { width: 900 } });

  test("the generated layout puts everything under .koi/ and runs Vite through koi-core", () => {
    const files = generateFiles(settings, "generated", templateDir, "/cli.mjs", "/apps/my-tasks");
    expect([...files.keys()].every((path) => path.startsWith(".koi/"))).toBe(true);
    const config = JSON.parse(files.get(".koi/src-tauri/tauri.conf.json")!);
    expect(config.identifier).toBe("dev.koi.mytasks");
    expect(config.app.windows[0]).toEqual({ title: "My Tasks", width: 900, height: 720 });
    expect(config.build.beforeDevCommand).toBe('node "/cli.mjs" web dev "/apps/my-tasks"');
    expect(config.build.frontendDist).toBe("../../dist");
    expect(config.plugins.fs.requireLiteralLeadingDot).toBe(false);
    expect(files.get(".koi/main.tsx")).toContain('from "../src/App"');
    expect(files.get(".koi/src-tauri/Cargo.toml")).toContain('name = "my-tasks"');
    expect(files.get(".koi/src-tauri/src/main.rs")).toContain("my_tasks_lib::run()");
    expect(files.has(".koi/src-tauri/capabilities/android.json")).toBe(true);
  });

  test("the ejected layout is the usual Tauri layout in the app", () => {
    const files = generateFiles(settings, "ejected", templateDir, "/cli.mjs", "/apps/my-tasks");
    expect(files.has("src-tauri/tauri.conf.json")).toBe(true);
    expect(files.has("index.html")).toBe(true);
    expect(files.get("src/main.tsx")).toContain('from "./App"');
    expect(files.get("vite.config.ts")).toContain("koiVite()");
    const config = JSON.parse(files.get("src-tauri/tauri.conf.json")!);
    expect(config.build.beforeDevCommand).toBe("npx vite");
    expect(config.build.frontendDist).toBe("../dist");
  });

  test("the title is escaped in the page", () => {
    const files = generateFiles(completeSettings({ name: "x", title: "A <b> & c" }), "generated", templateDir, "/c", "/a");
    expect(files.get(".koi/index.html")).toContain("<title>A &lt;b> &amp; c</title>");
  });
});

test("the Android activity keeps its package, pads by the system bars and gives the device name", () => {
  const text = androidMainActivity("dev.example.tasks");
  expect(text).toContain("package dev.example.tasks\n");
  expect(text).toContain("view.setPadding(bars.left, bars.top, bars.right, bars.bottom)");
  expect(text).toContain('addJavascriptInterface(DeviceInfo(deviceName()), "koiDevice")');
});
