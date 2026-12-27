// Makes the files an app doesn't keep itself: the Tauri project, the page and the entry.
// Pure functions (settings in, file texts out), so they are tested without running Tauri.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { KoiAppSettings } from "../app/settings.js";

/** The settings with every default filled in. */
export interface AppSettings {
  name: string;
  title: string;
  id: string;
  window: { width: number; height: number };
  /** Whether the Tauri project gets the agent server. */
  ai: boolean;
  /** Whether it also gets the in-app chat (only with `ai`). */
  chat: boolean;
  network: boolean;
  /** The app's version, from its package.json: desktop bundles and the Android version follow it. */
  version: string;
}

/**
 * Where the generated files go.
 * - "generated": everything in the app's git-ignored `.koi/` folder, remade on every run.
 * - "ejected": the usual Tauri layout in the app itself (`src-tauri/`, `index.html`, ...), kept in git.
 */
export type Layout = "generated" | "ejected";

/** Generated files, by path relative to the app's folder. */
export type FileSet = Map<string, string>;

const NAME_PATTERN = /^[a-z][a-z0-9-]*$/;

/** Fills in the defaults and checks the values. Throws an Error saying what is wrong. */
export function completeSettings(settings: KoiAppSettings | undefined, version = "0.1.0"): AppSettings {
  if (!settings) throw new Error("src/data.ts doesn't call createKoiApp from koi-core/app");
  if (!NAME_PATTERN.test(settings.name)) {
    throw new Error(`"${settings.name}" can't be an app name: use lower case letters, digits and dashes, starting with a letter`);
  }
  return {
    name: settings.name,
    title: settings.title ?? settings.name,
    id: settings.id ?? `dev.koi.${settings.name.replaceAll("-", "")}`,
    window: { width: settings.window?.width ?? 1100, height: settings.window?.height ?? 720 },
    ai: settings.ai ?? false,
    chat: (settings.ai ?? false) && settings.chat !== false,
    network: settings.network ?? false,
    version,
  };
}

/** Where the Tauri project and the web files live for a layout. */
export function folders(layout: Layout) {
  return layout === "generated"
    ? { web: ".koi", tauri: ".koi/src-tauri", source: "../src" }
    : { web: ".", tauri: "src-tauri", source: "./src" };
}

/**
 * All generated files for an app. `templateDir` is koi-core's `template/tauri` folder;
 * `cli` is koi-core's command and `appDir` the app's folder: in the generated layout Tauri asks
 * the command to run Vite before dev and build.
 */
export function generateFiles(settings: AppSettings, layout: Layout, templateDir: string, cli: string, appDir: string): FileSet {
  const files: FileSet = new Map();
  const { web, tauri, source } = folders(layout);

  // The Rust project and permission files: copied from the template with the names filled in.
  for (const file of listFiles(templateDir)) {
    const text = readFileSync(join(templateDir, file), "utf8")
      .replaceAll("__APP_NAME__", settings.name)
      .replaceAll("__CRATE__", settings.name.replaceAll("-", "_"));
    files.set(`${tauri}/${file}`, text);
  }
  // Apps that offer tools to agents get the agent server on top: new files, a fuller lib.rs, more dependencies.
  if (settings.ai) {
    const aiDir = join(templateDir, "..", "tauri-ai");
    for (const file of listFiles(aiDir)) {
      if (file === "src/chat.rs" && !settings.chat) continue;
      const text = readFileSync(join(aiDir, file), "utf8")
        .replaceAll("__CHAT_MOD__", settings.chat ? "#[cfg(desktop)]\nmod chat;\n" : "")
        .replaceAll("__CHAT_MANAGE__", settings.chat ? "\n        .manage(std::sync::Arc::new(chat::Chats::default()))" : "")
        .replaceAll("__CHAT_COMMANDS__", settings.chat ? ", chat::chat_send, chat::chat_cancel" : "");
      if (file === "Cargo.add.toml") files.set(`${tauri}/Cargo.toml`, files.get(`${tauri}/Cargo.toml`)! + text);
      else files.set(`${tauri}/${file}`, text);
    }
  }
  if (settings.network) addNetwork(files, tauri);
  files.set(`${tauri}/tauri.conf.json`, JSON.stringify(tauriConfig(settings, layout, cli, appDir), null, 2) + "\n");
  files.set(`${tauri}/.gitignore`, "/target/\n/gen/schemas\n");

  files.set(web === "." ? "index.html" : `${web}/index.html`, indexHtml(settings.title, layout === "generated" ? "/main.tsx" : "/src/main.tsx"));
  const entry = layout === "generated" ? `${web}/main.tsx` : "src/main.tsx";
  const from = layout === "generated" ? source : ".";
  files.set(
    entry,
    `// Made by koi-core. The app's screen is App in src/App.tsx, its data in src/data.ts.\n` +
      `import "koi-ui/style.css";\nimport { App } from "${from}/App";\nimport { start } from "${from}/data";\n\nstart(App);\n`,
  );
  if (layout === "ejected") {
    files.set("vite.config.ts", `import { koiVite } from "koi-core/vite";\n\nexport default koiVite();\n`);
  }
  return files;
}

/**
 * For `network: true`: Tauri's http plugin (requests made by Rust, so the browser's CORS rule doesn't apply),
 * registered in lib.rs and allowed to reach any http and https site on desktop and Android.
 */
function addNetwork(files: FileSet, tauri: string): void {
  files.set(`${tauri}/Cargo.toml`, files.get(`${tauri}/Cargo.toml`)!.replace('tauri-plugin-os = "2"\n', 'tauri-plugin-os = "2"\ntauri-plugin-http = "2"\n'));
  const lib = files.get(`${tauri}/src/lib.rs`)!;
  const run = "\n    builder\n        .run(";
  if (!lib.includes(run)) throw new Error("koi-core: can't find where to add the http plugin in lib.rs");
  files.set(`${tauri}/src/lib.rs`, lib.replace(run, "\n    // network: true in createKoiApp: the app's fetch goes through this.\n    let builder = builder.plugin(tauri_plugin_http::init());\n" + run));
  for (const name of ["desktop", "android"]) {
    const path = `${tauri}/capabilities/${name}.json`;
    const capability = JSON.parse(files.get(path)!) as { description: string; permissions: unknown[] };
    capability.description += " Reading websites (network: true).";
    capability.permissions.push({ identifier: "http:default", allow: [{ url: "http://*" }, { url: "https://*" }] });
    files.set(path, JSON.stringify(capability, null, 2) + "\n");
  }
}

/**
 * What an app's window may load (its Content Security Policy): only the app's own files and Tauri's bridge to
 * Rust (`ipc:`), so injected markup can't pull in outside scripts. Inline styles stay allowed (React's style
 * props, koi-ui's theme files); images may also be data or blob URLs. The app's `fetch` (network: true) goes
 * through Rust, so it needs no web address here. Tauri adds hashes for its own scripts.
 */
export const APP_CSP = {
  "default-src": "'self' ipc: http://ipc.localhost",
  "img-src": "'self' asset: http://asset.localhost data: blob:",
  "style-src": "'self' 'unsafe-inline'",
  "font-src": "'self' data:",
};

/** While developing, Vite's live reload also needs its inline scripts and its websocket. */
const DEV_CSP = {
  ...APP_CSP,
  "script-src": "'self' 'unsafe-inline'",
  "connect-src": "'self' ipc: http://ipc.localhost ws: http:",
};

/**
 * A path in a command Tauri runs from the generated `.koi/` folder: relative to it, with forward slashes, so it
 * needs no quotes. (On Windows Tauri runs the command through cmd, which keeps quotes as part of the path.)
 * Only a path with a space is quoted.
 */
function commandPath(appDir: string, to: string): string {
  const path = relative(join(appDir, folders("generated").web), to).replaceAll("\\", "/") || ".";
  return /\s/.test(path) ? `"${path}"` : path;
}

function tauriConfig(settings: AppSettings, layout: Layout, cli: string, appDir: string) {
  const generated = layout === "generated";
  const run = (mode: "dev" | "build") => `node ${commandPath(appDir, cli)} web ${mode} ${commandPath(appDir, appDir)}`;
  return {
    $schema: "https://schema.tauri.app/config/2",
    productName: settings.title,
    version: settings.version,
    identifier: settings.id,
    build: {
      // In the generated layout koi-core runs Vite itself (with its settings), from the app's folder.
      beforeDevCommand: generated ? run("dev") : "npx vite",
      beforeBuildCommand: generated ? run("build") : "npx vite build",
      devUrl: "http://localhost:1420",
      frontendDist: generated ? "../../dist" : "../dist",
    },
    app: {
      windows: [{ title: settings.title, width: settings.window.width, height: settings.window.height }],
      security: { csp: APP_CSP, devCsp: DEV_CSP },
    },
    bundle: {
      active: true,
      targets: "all",
      icon: ["icons/32x32.png", "icons/128x128.png", "icons/128x128@2x.png", "icons/icon.icns", "icons/icon.ico"],
    },
    // Hidden entries such as ".koi-core" are refused by the fs plugin's folder permissions unless this is off.
    plugins: { fs: { requireLiteralLeadingDot: false } },
  };
}

function indexHtml(title: string, entry: string): string {
  const safeTitle = title.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${safeTitle}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="${entry}"></script>
  </body>
</html>
`;
}

/** Every file under `folder`, as paths relative to it. */
function listFiles(folder: string): string[] {
  const found: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry);
      if (statSync(path).isDirectory()) walk(path);
      else found.push(relative(folder, path).split("\\").join("/"));
    }
  };
  walk(folder);
  return found.sort();
}

/**
 * The Android app's main activity, replacing the one `tauri android init` makes. It pads the app by
 * the system bars (status bar, navigation buttons, a camera cutout) and the on-screen keyboard, so
 * nothing is drawn under them and the keyboard never covers a text field. It also gives the page
 * the device's name from Settings (`window.koiDevice.name()`), the readable start of its device id.
 * `packageName` is the activity's package, from the file Tauri made.
 */
const SIGNING_MARK = "// koi-core: release signing";

/**
 * The generated Android app/build.gradle.kts with a release signing config added once (Tauri's own file
 * has none). It reads the keystore and its passwords from environment variables and only applies when
 * they are set, so the key never goes in a repo and builds without it still work (unsigned release).
 */
export function withReleaseSigning(gradle: string): string {
  if (gradle.includes(SIGNING_MARK)) return gradle;
  return `${gradle.trimEnd()}

${SIGNING_MARK}: KOI_ANDROID_KEYSTORE (a file), KOI_ANDROID_KEYSTORE_PASSWORD, KOI_ANDROID_KEY_ALIAS, KOI_ANDROID_KEY_PASSWORD.
val koiKeystore: String? = System.getenv("KOI_ANDROID_KEYSTORE")
if (koiKeystore != null) {
    android.signingConfigs.create("koiRelease") {
        storeFile = file(koiKeystore)
        storePassword = System.getenv("KOI_ANDROID_KEYSTORE_PASSWORD")
        keyAlias = System.getenv("KOI_ANDROID_KEY_ALIAS")
        keyPassword = System.getenv("KOI_ANDROID_KEY_PASSWORD")
    }
    android.buildTypes.getByName("release").signingConfig = android.signingConfigs.getByName("koiRelease")
}
`;
}

export function androidMainActivity(packageName: string): string {
  return `// Made by koi-core on every run: changes here are overwritten.
package ${packageName}

import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // Android draws apps under the system bars; move the app's content out from under them.
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val types = WindowInsetsCompat.Type.systemBars() or
        WindowInsetsCompat.Type.displayCutout() or
        WindowInsetsCompat.Type.ime()
      val bars = insets.getInsets(types)
      view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }

  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(DeviceInfo(deviceName()), "koiDevice")
  }

  /** The name set in Settings > About (e.g. "POCO X6 5G"), or the model code. */
  private fun deviceName(): String {
    val named = if (Build.VERSION.SDK_INT >= 25) Settings.Global.getString(contentResolver, Settings.Global.DEVICE_NAME) else null
    return if (named.isNullOrBlank()) Build.MODEL else named
  }

  class DeviceInfo(private val name: String) {
    @JavascriptInterface
    fun name(): String = name
  }
}
`;
}
