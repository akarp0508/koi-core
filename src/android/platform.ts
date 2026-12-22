import type { FsUri } from "tauri-plugin-android-fs-api";
import type { VaultPlatform } from "../core/vault-setup.js";
import { androidConfigFileSystem } from "./device-config.js";
import { androidDeviceName } from "./device-name.js";
import { openSavedFolder, pickVaultFolder } from "./pick-vault-folder.js";

/** What the start-up flow needs on Android. The remembered folder is the picker's address (as JSON). */
export const androidPlatform: VaultPlatform = {
  pickFolder: pickVaultFolder,
  openFolder: openSavedFolder,
  configFileSystem: androidConfigFileSystem,
  describeFolder: describeAndroidFolder,
  deviceName: androidDeviceName,
};

/**
 * A readable name for a picked folder: the folder part of its address, e.g.
 * "content://com.android.externalstorage.documents/tree/primary%3ADocuments%2FVault" gives "Documents/Vault".
 */
export function describeAndroidFolder(saved: string): string {
  try {
    const uri = (JSON.parse(saved) as FsUri).uri;
    const tree = decodeURIComponent(uri.slice(uri.lastIndexOf("/") + 1));
    const colon = tree.indexOf(":");
    return colon === -1 ? tree : tree.slice(colon + 1) || "the storage's top folder";
  } catch {
    return "the picked folder";
  }
}
