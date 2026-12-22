import type { VaultPlatform } from "../core/vault-setup.js";
import { DesktopFileSystem } from "./desktop-file-system.js";
import { desktopConfigFileSystem } from "./device-config.js";
import { desktopDeviceName } from "./device-name.js";
import { pickVaultFolder } from "./pick-vault-folder.js";

/** What the start-up flow needs on desktop. The remembered folder is a plain path. */
export const desktopPlatform: VaultPlatform = {
  pickFolder: pickVaultFolder,
  openFolder: (saved) => new DesktopFileSystem(saved),
  configFileSystem: desktopConfigFileSystem,
  describeFolder: (saved) => saved,
  deviceName: desktopDeviceName,
};
