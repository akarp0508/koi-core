// The app layer, imported as "koi-core/app": createKoiApp with the start-up screens and the
// platform picked at run time. Needs koi-ui, and Tauri's os, dialog and fs plugins
// (plus tauri-plugin-android-fs on Android).
export * from "./create-koi-app.js";
export * from "./detect-platform.js";
export * from "./koi-shell.js";
export * from "./settings.js";
export * from "./startup-screen.js";
