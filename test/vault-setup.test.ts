import { beforeEach, describe, expect, test } from "vitest";
import { InMemoryFileSystem, VaultSetup, setUpVault, type FileSystem, type VaultPlatform } from "../src/internals";

/** A platform whose folders are in-memory file systems, so no real picker is needed. */
class FakePlatform implements VaultPlatform {
  config = new InMemoryFileSystem();
  folders = new Map<string, InMemoryFileSystem>();
  /** What the picker will return next (null = the user cancels). */
  nextPick: string | null = null;
  /** Folders that cannot be opened at the moment (a missing drive). */
  unreachable = new Set<string>();
  configFails = false;

  folder(name: string) {
    if (!this.folders.has(name)) this.folders.set(name, new InMemoryFileSystem());
    return this.folders.get(name)!;
  }
  async pickFolder() {
    return this.nextPick;
  }
  openFolder(saved: string): FileSystem {
    if (this.unreachable.has(saved)) throw new Error(`${saved} is not available`);
    return this.folder(saved);
  }
  async configFileSystem() {
    if (this.configFails) throw new Error("config folder not writable");
    return this.config;
  }
  describeFolder(saved: string) {
    return `folder ${saved}`;
  }
  async deviceName() {
    return "Test Laptop";
  }
  async remembered(): Promise<string | undefined> {
    return (await this.config.exists("vault.json")) ? JSON.parse(await this.config.readText("vault.json")).folder : undefined;
  }
}

describe("VaultSetup", () => {
  let platform: FakePlatform;
  let setup: VaultSetup;

  const start = async () => {
    setup = new VaultSetup(platform);
    await setup.start();
  };
  const step = () => setup.getSnapshot().step;

  beforeEach(() => {
    platform = new FakePlatform();
  });

  test("starts in loading, and with no remembered folder goes to choose", async () => {
    setup = new VaultSetup(platform);
    expect(step()).toBe("loading");
    await setup.start();
    expect(setup.getSnapshot()).toEqual({ step: "choose", busy: false });
  });

  test("a cancelled picker leaves things as they are", async () => {
    await start();
    platform.nextPick = null;
    await setup.choose();
    expect(step()).toBe("choose");
  });

  test("picking an empty folder asks to set it up, and nothing is written yet", async () => {
    await start();
    platform.nextPick = "new";
    await setup.choose();
    expect(setup.getSnapshot()).toMatchObject({ step: "confirm-setup", folder: "folder new", hasOtherFiles: false });
    expect(await platform.folder("new").list("")).toEqual([]);
    expect(await platform.remembered()).toBeUndefined();
  });

  test("a folder with other files says so", async () => {
    await platform.folder("docs").writeText("holiday/photo.txt", "x");
    await start();
    platform.nextPick = "docs";
    await setup.choose();
    expect(setup.getSnapshot()).toMatchObject({ step: "confirm-setup", hasOtherFiles: true });
  });

  test("confirming sets the vault up, becomes ready and remembers the folder", async () => {
    await start();
    platform.nextPick = "new";
    await setup.choose();
    await setup.confirmSetup();
    expect(step()).toBe("ready");
    expect(await platform.folder("new").exists(".koi-core/version")).toBe(true);
    expect(await platform.remembered()).toBe("new");
  });

  test("cancelling the question goes back to choose and writes nothing", async () => {
    await start();
    platform.nextPick = "new";
    await setup.choose();
    await setup.cancel();
    expect(step()).toBe("choose");
    expect(await platform.folder("new").list("")).toEqual([]);
  });

  test("picking a folder that is already a vault is ready at once and remembered", async () => {
    await setUpVault(platform.folder("mine"));
    await start();
    platform.nextPick = "mine";
    await setup.choose();
    expect(step()).toBe("ready");
    expect(await platform.remembered()).toBe("mine");
  });

  test("the next start goes straight to ready with the remembered folder", async () => {
    await setUpVault(platform.folder("mine"));
    await platform.config.writeText("vault.json", JSON.stringify({ folder: "mine" }));
    await start();
    expect(step()).toBe("ready");
  });

  test("a remembered folder that can't be opened is kept, and try again works once it is back", async () => {
    await setUpVault(platform.folder("drive"));
    await platform.config.writeText("vault.json", JSON.stringify({ folder: "drive" }));
    platform.unreachable.add("drive");
    await start();
    expect(setup.getSnapshot()).toMatchObject({ step: "unreachable", folder: "folder drive" });
    expect(await platform.remembered()).toBe("drive"); // not forgotten
    platform.unreachable.delete("drive");
    await setup.tryAgain();
    expect(step()).toBe("ready");
  });

  test("from unreachable, choosing another folder replaces the remembered one", async () => {
    await setUpVault(platform.folder("drive"));
    await setUpVault(platform.folder("other"));
    await platform.config.writeText("vault.json", JSON.stringify({ folder: "drive" }));
    platform.unreachable.add("drive");
    await start();
    platform.nextPick = "other";
    await setup.choose();
    expect(step()).toBe("ready");
    expect(await platform.remembered()).toBe("other");
  });

  test("a remembered folder whose marker is gone shows a warning and writes nothing", async () => {
    await platform.config.writeText("vault.json", JSON.stringify({ folder: "mine" }));
    await platform.folder("mine").writeText("kanban/tasks/a.json", "{}"); // data, but no marker
    await start();
    expect(setup.getSnapshot()).toMatchObject({ step: "marker-missing", folder: "folder mine" });
    expect(await platform.folder("mine").exists(".koi-core")).toBe(false);
  });

  test("marker missing: try again finds it once the listing is right", async () => {
    await platform.config.writeText("vault.json", JSON.stringify({ folder: "mine" }));
    await start();
    expect(step()).toBe("marker-missing");
    await setUpVault(platform.folder("mine")); // the marker was there all along
    await setup.tryAgain();
    expect(step()).toBe("ready");
  });

  test("marker missing: setting it up again is a separate, explicit action", async () => {
    await platform.config.writeText("vault.json", JSON.stringify({ folder: "mine" }));
    await start();
    await setup.setUpAgain();
    expect(step()).toBe("ready");
    expect(await platform.folder("mine").exists(".koi-core/version")).toBe(true);
  });

  test("confirmSetup and setUpAgain do nothing in the wrong step", async () => {
    await start(); // choose
    await setup.confirmSetup();
    await setup.setUpAgain();
    expect(step()).toBe("choose");
  });

  test("a vault from a newer version is a problem, and is not remembered", async () => {
    await platform.folder("future").writeText(".koi-core/version", "9\n");
    await start();
    platform.nextPick = "future";
    await setup.choose();
    expect(setup.getSnapshot()).toMatchObject({ step: "problem", problem: "newer-version" });
    expect(await platform.remembered()).toBeUndefined();
  });

  test("a damaged marker is a problem", async () => {
    await platform.folder("broken").writeText(".koi-core/version", "banana");
    await start();
    platform.nextPick = "broken";
    await setup.choose();
    expect(setup.getSnapshot()).toMatchObject({ step: "problem", problem: "damaged" });
  });

  test("a picked folder that can't be opened goes back to choose with a message", async () => {
    await start();
    platform.nextPick = "gone";
    platform.unreachable.add("gone");
    await setup.choose();
    expect(setup.getSnapshot()).toMatchObject({ step: "choose", message: "Can't open folder gone: gone is not available" });
  });

  test("if the settings can't be read, the step is error", async () => {
    platform.configFails = true;
    await start();
    expect(setup.getSnapshot()).toMatchObject({ step: "error", message: "config folder not writable" });
  });

  test("busy is true while an action runs, and listeners are told of every change", async () => {
    await start();
    const seen: boolean[] = [];
    setup.subscribe(() => seen.push(setup.getSnapshot().busy));
    platform.nextPick = null;
    await setup.choose();
    expect(seen).toEqual([true, false]);
  });

  test("a device id is made from the device name on first ready, and kept", async () => {
    platform.nextPick = "a";
    await setUpVault(platform.folder("a"));
    await start();
    await setup.choose();
    const first = setup.getSnapshot();
    if (first.step !== "ready") throw new Error("not ready");
    expect(first.deviceId).toMatch(/^test-laptop-[0-9a-f]{4}$/);
    await start();
    const second = setup.getSnapshot();
    expect(second.step === "ready" && second.deviceId).toBe(first.deviceId);
  });

  test("changeFolder switches to another vault and remembers it once ready", async () => {
    await setUpVault(platform.folder("a"));
    await setUpVault(platform.folder("b"));
    platform.nextPick = "a";
    await start();
    await setup.choose();
    platform.nextPick = "b";
    await setup.changeFolder();
    const state = setup.getSnapshot();
    expect(state.step === "ready" && state.folder).toBe("folder b");
    expect(await platform.remembered()).toBe("b");
  });

  test("a cancelled change keeps the current vault", async () => {
    await setUpVault(platform.folder("a"));
    platform.nextPick = "a";
    await start();
    await setup.choose();
    platform.nextPick = null;
    await setup.changeFolder();
    expect(step()).toBe("ready");
  });

  test("declining to set up a new folder during a change goes back to the remembered vault", async () => {
    await setUpVault(platform.folder("a"));
    platform.nextPick = "a";
    await start();
    await setup.choose();
    platform.nextPick = "empty";
    await setup.changeFolder();
    expect(step()).toBe("confirm-setup");
    await setup.cancel();
    const state = setup.getSnapshot();
    expect(state.step === "ready" && state.folder).toBe("folder a");
    expect(await platform.remembered()).toBe("a");
  });
});
