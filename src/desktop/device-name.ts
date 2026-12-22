import { hostname } from "@tauri-apps/plugin-os";

/**
 * This computer's host name, the readable start of its device id. Needs Tauri's `os` plugin
 * (registered in the app and allowed by the `os:allow-hostname` permission).
 */
export async function desktopDeviceName(): Promise<string> {
  return (await hostname()) ?? "desktop";
}
