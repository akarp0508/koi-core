import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, RecordCollection, Vault, VaultNotReadyError, inspectVault, setUpVault } from "../src/internals";

describe("inspectVault", () => {
  let fs: InMemoryFileSystem;
  beforeEach(() => {
    fs = new InMemoryFileSystem();
  });

  test("an empty folder needs setup and has no other files", async () => {
    expect(await inspectVault(fs)).toEqual({ status: "needs-setup", hasOtherFiles: false });
  });

  test("a folder with the user's files needs setup and says so", async () => {
    await fs.writeText("holiday/photo.txt", "x");
    expect(await inspectVault(fs)).toEqual({ status: "needs-setup", hasOtherFiles: true });
  });

  test("hidden entries such as a sync tool's marker do not count as other files", async () => {
    await fs.makeFolder(".stfolder");
    expect(await inspectVault(fs)).toEqual({ status: "needs-setup", hasOtherFiles: false });
  });

  test("looking changes nothing", async () => {
    await inspectVault(fs);
    expect(await fs.list("")).toEqual([]);
  });

  test("a set-up folder is ready", async () => {
    await setUpVault(fs);
    expect(await inspectVault(fs)).toEqual({ status: "ready" });
  });

  test("a vault from a newer koi-core is reported, not used", async () => {
    await fs.writeText(".koi-core/version", "7\n");
    expect(await inspectVault(fs)).toEqual({ status: "newer-version", found: 7, supported: 1 });
  });

  test("an unreadable version file is reported as damaged", async () => {
    await fs.writeText(".koi-core/version", "banana");
    expect((await inspectVault(fs)).status).toBe("damaged");
  });
});

describe("setUpVault", () => {
  test("writes only the marker and leaves other files alone", async () => {
    const fs = new InMemoryFileSystem();
    await fs.writeText("holiday/photo.txt", "x");
    await setUpVault(fs);
    expect(await fs.readText("holiday/photo.txt")).toBe("x");
    expect(await fs.readText(".koi-core/version")).toBe("1\n");
  });

  test("on a vault that is already set up it does nothing", async () => {
    const fs = new InMemoryFileSystem();
    await setUpVault(fs);
    await expect(setUpVault(fs)).resolves.toBeUndefined();
  });

  test("refuses a vault from a newer version", async () => {
    const fs = new InMemoryFileSystem();
    await fs.writeText(".koi-core/version", "7\n");
    await expect(setUpVault(fs)).rejects.toBeInstanceOf(VaultNotReadyError);
  });
});

describe("Vault", () => {
  test("open refuses a folder that is not set up", async () => {
    await expect(Vault.open(new InMemoryFileSystem())).rejects.toBeInstanceOf(VaultNotReadyError);
  });

  test("each app has its own folder and the shared area is separate", async () => {
    const fs = new InMemoryFileSystem();
    await setUpVault(fs);
    const vault = await Vault.open(fs);
    await vault.app("kanban").writeText("a.json", "x");
    await vault.shared().writeText("prices.json", "y");
    expect(await fs.readText("kanban/a.json")).toBe("x");
    expect(await fs.readText(".koi-core/shared/prices.json")).toBe("y");
    expect(await vault.app("notes").exists("a.json")).toBe(false);
  });

  test("rejects app names that are not a plain folder name", async () => {
    const fs = new InMemoryFileSystem();
    await setUpVault(fs);
    const vault = await Vault.open(fs);
    for (const name of ["", ".koi-core", "a/b", ".."]) {
      expect(() => vault.app(name)).toThrow("Not a valid app name");
    }
  });

  test("a collection works on an app's folder", async () => {
    const fs = new InMemoryFileSystem();
    await setUpVault(fs);
    const vault = await Vault.open(fs);
    const tasks = new RecordCollection(vault.app("kanban"), "tasks", z.object({ title: z.string() }), { deviceId: "laptop" });
    await tasks.load();
    const id = await tasks.create({ title: "Buy milk" });
    expect(await fs.exists("kanban/tasks/devices/laptop.json")).toBe(true);
    expect(tasks.snapshot().records).toEqual([{ id, title: "Buy milk" }]);
  });
});
