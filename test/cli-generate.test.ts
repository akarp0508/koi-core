import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { androidMainActivity, completeSettings, generateFiles, withReleaseSigning } from "../src/cli/generate";

const templateDir = join(__dirname, "..", "template", "tauri");

describe("completeSettings", () => {
  test("fills in the defaults", () => {
    expect(completeSettings({ name: "my-tasks" })).toEqual({
      name: "my-tasks",
      title: "my-tasks",
      id: "dev.koi.mytasks",
      window: { width: 1100, height: 720 },
      ai: false,
      chat: false,
      network: false,
      version: "0.1.0",
    });
  });

  test("the version comes from the app's package.json and goes into the Tauri config", () => {
    const files = generateFiles(completeSettings({ name: "my-tasks" }, "1.2.3"), "generated", templateDir, "/cli.mjs", "/a");
    expect(JSON.parse(files.get(".koi/src-tauri/tauri.conf.json")!).version).toBe("1.2.3");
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
    // Relative to .koi/ (where Tauri runs it) and unquoted: Windows' cmd would keep quotes as part of the path.
    expect(config.build.beforeDevCommand).toBe("node ../../../cli.mjs web dev ..");
    expect(config.build.beforeBuildCommand).toBe("node ../../../cli.mjs web build ..");
    expect(config.build.frontendDist).toBe("../../dist");
    expect(config.plugins.fs.requireLiteralLeadingDot).toBe(false);
    // Built apps load only their own scripts; dev also allows Vite's inline scripts and websocket.
    expect(config.app.security.csp["default-src"]).toBe("'self' ipc: http://ipc.localhost");
    expect(config.app.security.csp["script-src"]).toBeUndefined();
    expect(config.app.security.devCsp["connect-src"]).toContain("ws:");
    expect(files.get(".koi/main.tsx")).toContain('from "../src/App"');
    expect(files.get(".koi/src-tauri/Cargo.toml")).toContain('name = "my-tasks"');
    expect(files.get(".koi/src-tauri/src/main.rs")).toContain("my_tasks_lib::run()");
    expect(files.has(".koi/src-tauri/capabilities/android.json")).toBe(true);
  });

  test("an app without tools gets no agent server", () => {
    const files = generateFiles(settings, "generated", templateDir, "/cli.mjs", "/apps/my-tasks");
    expect(files.has(".koi/src-tauri/src/mcp.rs")).toBe(false);
    expect(files.get(".koi/src-tauri/Cargo.toml")).not.toContain("rmcp");
  });

  test("an app with tools gets the agent server, its dependencies and a lib.rs that registers it", () => {
    const ai = completeSettings({ name: "my-tasks", ai: true });
    const files = generateFiles(ai, "generated", templateDir, "/cli.mjs", "/apps/my-tasks");
    expect(files.has(".koi/src-tauri/src/mcp.rs")).toBe(true);
    expect(files.get(".koi/src-tauri/src/lib.rs")).toContain("mcp::mcp_start");
    const cargo = files.get(".koi/src-tauri/Cargo.toml")!;
    expect(cargo).toContain("rmcp");
    expect(cargo).toContain('name = "my-tasks"');
    expect(files.has(".koi/src-tauri/Cargo.add.toml")).toBe(false);
  });

  test("an app with tools also gets the chat, unless it says chat: false", () => {
    const withChat = generateFiles(completeSettings({ name: "my-tasks", ai: true }), "generated", templateDir, "/cli.mjs", "/a");
    expect(withChat.has(".koi/src-tauri/src/chat.rs")).toBe(true);
    const lib = withChat.get(".koi/src-tauri/src/lib.rs")!;
    expect(lib).toContain("mod chat;");
    expect(lib).toContain("chat::chat_send, chat::chat_cancel");
    expect(lib).not.toContain("__CHAT");

    const without = generateFiles(completeSettings({ name: "my-tasks", ai: true, chat: false }), "generated", templateDir, "/cli.mjs", "/a");
    expect(without.has(".koi/src-tauri/src/chat.rs")).toBe(false);
    expect(without.get(".koi/src-tauri/src/lib.rs")).not.toContain("chat");
    expect(without.get(".koi/src-tauri/src/lib.rs")).toContain("mcp::mcp_result]");
    expect(without.get(".koi/src-tauri/src/lib.rs")).not.toContain("__CHAT");
  });

  test("network: true adds the http plugin, registered in lib.rs and allowed for any site; without it nothing", () => {
    for (const ai of [false, true]) {
      const files = generateFiles(completeSettings({ name: "my-tasks", ai, network: true }), "generated", templateDir, "/cli.mjs", "/a");
      expect(files.get(".koi/src-tauri/Cargo.toml")).toContain('tauri-plugin-http = "2"');
      expect(files.get(".koi/src-tauri/src/lib.rs")).toContain("let builder = builder.plugin(tauri_plugin_http::init());\n\n    builder\n        .run(");
      for (const name of ["desktop", "android"]) {
        const capability = JSON.parse(files.get(`.koi/src-tauri/capabilities/${name}.json`)!);
        expect(capability.permissions).toContainEqual({ identifier: "http:default", allow: [{ url: "http://*" }, { url: "https://*" }] });
      }
    }
    const plain = generateFiles(completeSettings({ name: "my-tasks" }), "generated", templateDir, "/cli.mjs", "/a");
    expect(plain.get(".koi/src-tauri/Cargo.toml")).not.toContain("http");
    expect(plain.get(".koi/src-tauri/src/lib.rs")).not.toContain("http");
    expect(plain.get(".koi/src-tauri/capabilities/desktop.json")).not.toContain("http:");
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

describe("withReleaseSigning", () => {
  const gradle = 'android {\n    buildTypes {\n        getByName("release") {}\n    }\n}\n\napply(from = file("tauri.build.gradle.kts"))\n';

  test("adds a release signing config from environment variables, once", () => {
    const signed = withReleaseSigning(gradle);
    expect(signed.startsWith(gradle.trimEnd())).toBe(true);
    expect(signed).toContain('System.getenv("KOI_ANDROID_KEYSTORE")');
    expect(signed).toContain('android.buildTypes.getByName("release").signingConfig');
    expect(withReleaseSigning(signed)).toBe(signed);
  });
});
