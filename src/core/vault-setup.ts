import type { AgentServerApi } from "./agent-server.js";
import type { ChatApi } from "./chat.js";
import { makeDeviceId } from "./device-id.js";
import { DeviceSettings, vaultLocationSchema } from "./device-settings.js";
import type { FileSystem } from "./file-system.js";
import { OneAtATime } from "./one-at-a-time.js";
import { Vault, inspectVault, setUpVault, type VaultStatus } from "./vault.js";

/** What differs between desktop and Android. Each platform entry provides one. */
export interface VaultPlatform {
  /** Opens the system folder picker. Gives what to remember about the folder, or null if cancelled. */
  pickFolder(): Promise<string | null>;
  /** The FileSystem of a remembered folder (the text pickFolder gave). May throw if it can't be opened. */
  openFolder(saved: string): FileSystem;
  /** The FileSystem of the app's private per-device config folder, where the choice is remembered. */
  configFileSystem(): Promise<FileSystem>;
  /** A short readable name for a remembered folder, for messages. */
  describeFolder(saved: string): string;
  /** A readable name for this device (host name, phone model), the start of its device id. */
  deviceName(): Promise<string>;
  /** Flags the window to get the user's attention without taking focus (desktop only), e.g. when a tool waits for approval. */
  requestAttention?(): void;
  /** The agent server (desktop only), for apps that offer tools. Missing where agents can't connect. */
  agentServer?: AgentServerApi;
  /** Claude Code for the in-app chat (desktop only). Missing where it can't run. */
  chat?: ChatApi;
}

/** Where the start-up flow is. The app draws a screen for each. */
export type VaultStep =
  | { step: "loading" }
  /** No folder yet (or a picked one was no good). `message` says why, if there is a reason. */
  | { step: "choose"; message?: string }
  /** The remembered folder can't be opened (a missing drive, a lost permission). It is kept. */
  | { step: "unreachable"; folder: string; message: string }
  /** The user picked a folder that is not a vault. The app asks "Set up a vault here?". */
  | { step: "confirm-setup"; folder: string; hasOtherFiles: boolean }
  /** The remembered folder opens but its marker is gone. The app warns; nothing is written silently. */
  | { step: "marker-missing"; folder: string }
  /** A vault from a newer version, or one with a damaged marker. */
  | { step: "problem"; folder: string; problem: "newer-version" | "damaged"; details: string }
  /** The per-device settings could not be read or written. */
  | { step: "error"; message: string }
  /** `folder` is the readable name of the vault folder; `deviceId` names this device's files in it. */
  | { step: "ready"; vault: Vault; folder: string; deviceId: string };

/** The step plus whether an action is running (so buttons can be disabled). */
export type VaultSetupState = VaultStep & { busy: boolean };

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The start-up flow: finds the remembered vault folder, checks it, and walks the user through
 * choosing or setting one up. It has no screens: the app draws one per step and calls the actions.
 * The folder is remembered only once the vault is ready.
 */
export class VaultSetup {
  private platform: VaultPlatform;
  private state: VaultSetupState = { step: "loading", busy: false };
  private listeners = new Set<() => void>();
  private started = false;
  private settings: DeviceSettings<{ folder?: string; deviceId?: string }> | undefined;
  // The folder being looked at (remembered or just picked), so "try again" knows what to retry.
  private current: { saved: string; remembered: boolean } | undefined;
  private actions = new OneAtATime();

  constructor(platform: VaultPlatform) {
    this.platform = platform;
  }

  /** Reads the remembered folder and checks it. Does nothing if already started. */
  start(): Promise<void> {
    if (this.started) return Promise.resolve();
    this.started = true;
    return this.act(async () => {
      const config = await this.platform.configFileSystem();
      this.settings = await DeviceSettings.open(config, vaultLocationSchema, "vault.json");
      const saved = this.settings.get().folder;
      if (saved === undefined) return this.set({ step: "choose" });
      this.current = { saved, remembered: true };
      await this.check(saved, true);
    });
  }

  getSnapshot(): VaultSetupState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Opens the folder picker and checks the folder that was picked. */
  choose(): Promise<void> {
    return this.act(async () => {
      const picked = await this.platform.pickFolder();
      if (picked === null) return; // cancelled: stay where we are
      this.current = { saved: picked, remembered: false };
      await this.check(picked, false);
    });
  }

  /** Looks at the current folder again (a drive came back, a sync finished). */
  tryAgain(): Promise<void> {
    return this.act(async () => {
      if (!this.current) return this.set({ step: "choose" });
      await this.check(this.current.saved, this.current.remembered);
    });
  }

  /** From `confirm-setup`: the user said yes. Sets the folder up and continues. */
  confirmSetup(): Promise<void> {
    return this.act(async () => {
      if (this.state.step !== "confirm-setup" || !this.current) return;
      await setUpVault(this.platform.openFolder(this.current.saved));
      await this.check(this.current.saved, false);
    });
  }

  /** From `marker-missing`: the user chose to set the remembered folder up again. */
  setUpAgain(): Promise<void> {
    return this.act(async () => {
      if (this.state.step !== "marker-missing" || !this.current) return;
      await setUpVault(this.platform.openFolder(this.current.saved));
      await this.check(this.current.saved, true);
    });
  }

  /**
   * From `ready`: opens the picker to switch to another vault folder. If the picker is cancelled
   * nothing changes; the new folder is remembered only once it is ready.
   */
  changeFolder(): Promise<void> {
    return this.act(async () => {
      if (this.state.step !== "ready") return;
      const picked = await this.platform.pickFolder();
      if (picked === null) return;
      this.current = { saved: picked, remembered: false };
      await this.check(picked, false);
    });
  }

  /** From `confirm-setup`: the user said no. Back to the remembered folder if there is one, else to choosing. */
  cancel(): Promise<void> {
    return this.act(async () => {
      if (this.state.step !== "confirm-setup") return;
      const remembered = this.settings?.get().folder;
      if (remembered === undefined) return this.set({ step: "choose" });
      this.current = { saved: remembered, remembered: true };
      await this.check(remembered, true);
    });
  }

  /** Looks at a folder and moves to the step that fits what is found. */
  private async check(saved: string, remembered: boolean): Promise<void> {
    const folder = this.platform.describeFolder(saved);
    let status: VaultStatus;
    let fileSystem: FileSystem;
    try {
      fileSystem = this.platform.openFolder(saved);
      status = await inspectVault(fileSystem);
    } catch (error) {
      if (remembered) return this.set({ step: "unreachable", folder, message: messageOf(error) });
      return this.set({ step: "choose", message: `Can't open ${folder}: ${messageOf(error)}` });
    }
    switch (status.status) {
      case "ready":
        if (!remembered) await this.settings!.update({ folder: saved });
        this.current = { saved, remembered: true };
        return this.set({ step: "ready", vault: await Vault.open(fileSystem), folder, deviceId: await this.deviceId() });
      case "needs-setup":
        if (remembered) return this.set({ step: "marker-missing", folder });
        return this.set({ step: "confirm-setup", folder, hasOtherFiles: status.hasOtherFiles });
      case "newer-version":
        return this.set({
          step: "problem", folder, problem: "newer-version",
          details: `This vault was made by a newer version (layout ${status.found}; this app understands ${status.supported}).`,
        });
      case "damaged":
        return this.set({ step: "problem", folder, problem: "damaged", details: status.reason });
    }
  }

  /** This device's id, made and remembered the first time it is needed. */
  private async deviceId(): Promise<string> {
    const saved = this.settings!.get().deviceId;
    if (saved !== undefined) return saved;
    const deviceId = makeDeviceId(await this.platform.deviceName());
    await this.settings!.update({ deviceId });
    return deviceId;
  }

  /** Runs an action one at a time, shows `busy` meanwhile, and turns a failure into the error step. */
  private act(action: () => Promise<void>): Promise<void> {
    return this.actions.run(async () => {
      this.publish({ ...this.state, busy: true });
      try {
        await action();
      } catch (error) {
        this.set({ step: "error", message: messageOf(error) });
      } finally {
        if (this.state.busy) this.publish({ ...this.state, busy: false });
      }
    });
  }

  private set(step: VaultStep): void {
    this.publish({ ...step, busy: false });
  }

  private publish(state: VaultSetupState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
