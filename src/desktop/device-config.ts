import { appConfigDir } from "@tauri-apps/api/path";
import type { FileSystem } from "../core/file-system.js";
import { DesktopFileSystem } from "./desktop-file-system.js";

/**
 * The FileSystem for this app's per-device config folder (outside the vault), where
 * DeviceSettings are saved. The app's capability file must allow the fs permissions on `$APPCONFIG/**`.
 */
export async function desktopConfigFileSystem(): Promise<FileSystem> {
  return new DesktopFileSystem(await appConfigDir());
}
