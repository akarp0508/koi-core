import { open } from "@tauri-apps/plugin-dialog";

/** Opens the system folder dialog. Returns the chosen folder's path, or null if the user cancelled. */
export async function pickVaultFolder(): Promise<string | null> {
  // `recursive` lets the app use the whole folder tree. Without it Tauri only allows the
  // folder and its direct children, and files in sub-folders (tasks/abc.json) are refused.
  const path = await open({ directory: true, multiple: false, recursive: true });
  return typeof path === "string" ? path : null;
}
