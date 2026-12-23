import type { VaultPlatform } from "../core/vault-setup.js";
import { DesktopFileSystem } from "./desktop-file-system.js";
import { desktopAgentServer } from "./agent-server.js";
import { desktopChat } from "./chat.js";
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
  agentServer: desktopAgentServer,
  chat: desktopChat,
  // Only when the window is in the background; it bounces the dock icon or flashes the taskbar.
  requestAttention: () => {
    if (document.hasFocus()) return;
    import("@tauri-apps/api/window")
      .then(({ getCurrentWindow, UserAttentionType }) => getCurrentWindow().requestUserAttention(UserAttentionType.Informational))
      .catch(() => {}); // a missing permission or a window that is gone is not worth an error
  },
};
