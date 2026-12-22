import {
  checkPersistedPickerUriPermission, persistPickerUriPermission, showOpenDirPicker, UriPermissionState, type FsUri,
} from "tauri-plugin-android-fs-api";
import { AndroidFileSystem } from "./android-file-system.js";

/**
 * Opens Android's folder picker and asks Android to remember the permission across restarts.
 * Returns the text to save in the vault settings (an address, not a path), or null if cancelled.
 */
export async function pickVaultFolder(): Promise<string | null> {
  const folder = await showOpenDirPicker();
  if (!folder) return null;
  await persistPickerUriPermission(folder);
  return JSON.stringify(folder);
}

/** True if the saved folder can still be read and written (the permission wasn't taken away). */
export async function savedFolderIsAllowed(saved: string): Promise<boolean> {
  return checkPersistedPickerUriPermission(JSON.parse(saved) as FsUri, UriPermissionState.ReadAndWrite);
}

/** The FileSystem for a folder saved by pickVaultFolder. */
export function openSavedFolder(saved: string): AndroidFileSystem {
  return new AndroidFileSystem(JSON.parse(saved) as FsUri);
}
