// The Android part. Imported as "koi-core/android".
import type { FileSystem } from "../core/file-system.js";
import { desktopConfigFileSystem } from "../desktop/device-config.js";

export * from "./android-file-system.js";
export * from "./pick-vault-folder.js";
export * from "./device-name.js";

/**
 * The FileSystem for the app's private config folder, where DeviceSettings go. On Android that
 * folder is a normal path, so the path-based adapter works. The capability file must allow
 * the fs permissions on `$APPCONFIG/**`.
 */
export function androidConfigFileSystem(): Promise<FileSystem> {
  return desktopConfigFileSystem();
}
