import type { FileSystem } from "./file-system.js";
import { ScopedFileSystem } from "./scoped-file-system.js";

const MARKER_FOLDER = ".koi-core";
const VERSION_FILE = `${MARKER_FOLDER}/version`;
const SHARED_FOLDER = `${MARKER_FOLDER}/shared`;
/** The vault layout this version of koi-core understands. */
export const VAULT_VERSION = 1;

/** What was found in a folder the user picked. The app decides what to ask the user. */
export type VaultStatus =
  | { status: "ready" }
  | { status: "needs-setup"; hasOtherFiles: boolean }
  | { status: "newer-version"; found: number; supported: number }
  | { status: "damaged"; reason: string };

export class VaultNotReadyError extends Error {
  readonly vaultStatus: VaultStatus;
  constructor(vaultStatus: VaultStatus) {
    super(`The vault is not ready: ${vaultStatus.status}`);
    this.name = "VaultNotReadyError";
    this.vaultStatus = vaultStatus;
  }
}

/** Looks at a folder without changing anything. */
export async function inspectVault(fs: FileSystem): Promise<VaultStatus> {
  if (!(await fs.exists(VERSION_FILE))) {
    // Hidden entries (".stfolder" from a sync tool, ".git", ...) are not the user's files.
    const entries = await fs.list("");
    return { status: "needs-setup", hasOtherFiles: entries.some((entry) => !entry.name.startsWith(".")) };
  }
  const text = (await fs.readText(VERSION_FILE)).trim();
  const found = Number(text);
  if (!Number.isInteger(found) || found < 1) {
    return { status: "damaged", reason: `${VERSION_FILE} does not hold a version number` };
  }
  if (found > VAULT_VERSION) return { status: "newer-version", found, supported: VAULT_VERSION };
  return { status: "ready" };
}

/** Marks the folder as a vault. Call it only after the user has confirmed. */
export async function setUpVault(fs: FileSystem): Promise<void> {
  const status = await inspectVault(fs);
  if (status.status === "ready") return; // already set up: nothing to do
  if (status.status !== "needs-setup") throw new VaultNotReadyError(status);
  await fs.writeText(VERSION_FILE, `${VAULT_VERSION}\n`);
}

/** A set-up vault. Gives each app its own folder, plus a shared one. */
export class Vault {
  private fs: FileSystem;

  private constructor(fs: FileSystem) {
    this.fs = fs;
  }

  /** Opens a vault that is ready. Throws VaultNotReadyError otherwise (see inspectVault). */
  static async open(fs: FileSystem): Promise<Vault> {
    const status = await inspectVault(fs);
    if (status.status !== "ready") throw new VaultNotReadyError(status);
    return new Vault(fs);
  }

  /** The folder of one app, e.g. "kanban". The app cannot see anything outside it. */
  app(name: string): FileSystem {
    if (name === "" || name.startsWith(".") || name.includes("/")) {
      throw new Error(`Not a valid app name: "${name}"`);
    }
    return new ScopedFileSystem(this.fs, name);
  }

  /** The folder for data that several apps use, e.g. prices. */
  shared(): FileSystem {
    return new ScopedFileSystem(this.fs, SHARED_FOLDER);
  }
}
