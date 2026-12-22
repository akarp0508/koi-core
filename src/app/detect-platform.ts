import { platform } from "@tauri-apps/plugin-os";
import type { VaultPlatform } from "../core/vault-setup.js";

/**
 * The platform parts for the device the app runs on. Loaded on demand, so the Android code
 * only runs on Android and the desktop code only on desktop. Needs Tauri's `os` plugin.
 */
export async function detectPlatform(): Promise<VaultPlatform> {
  if (platform() === "android") return (await import("../android/platform.js")).androidPlatform;
  return (await import("../desktop/platform.js")).desktopPlatform;
}
