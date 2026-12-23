// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";
import { createKoiApp } from "../src/app/index";
import { InMemoryFileSystem, RecordCollection, Vault, records, setUpVault, type VaultPlatform } from "../src/internals";

const { KoiApp, useCollection } = createKoiApp({ name: "tasks", title: "Tasks", collections: { tasks: records(z.object({ title: z.string() })) } });

/** A vault whose reads can be made to fail. */
class FlakyFileSystem extends InMemoryFileSystem {
  failing = false;
  override async readText(path: string): Promise<string> {
    if (this.failing && path.startsWith("tasks/")) throw new Error(`Disk error reading ${path}`);
    return super.readText(path);
  }
}

async function vaultWithTask() {
  const vault = new FlakyFileSystem();
  await setUpVault(vault);
  const laptop = new RecordCollection((await Vault.open(vault)).app("tasks"), "tasks", z.object({ title: z.string() }), { deviceId: "laptop" });
  await laptop.load();
  await laptop.create({ title: "Buy milk" });
  return vault;
}

function platformFor(vault: InMemoryFileSystem, pickFolder = vi.fn(async () => "vault")): VaultPlatform {
  const config = new InMemoryFileSystem();
  return { pickFolder, openFolder: () => vault, configFileSystem: async () => config, describeFolder: () => "/vault", deviceName: async () => "test" };
}

function TaskList({ crash = false }: { crash?: boolean }) {
  const { records: tasks } = useCollection("tasks");
  if (crash) throw new Error("The screen broke");
  return <p>{tasks.map((task) => task.title).join(", ") || "No tasks"}</p>;
}

const click = (name: string) => act(async () => screen.getByRole("button", { name }).click());

/** Opens the app on `vault`: chooses the folder on the first screen. */
async function open(vault: InMemoryFileSystem, ui = <TaskList />, platform = platformFor(vault)) {
  render(<KoiApp platform={platform}>{ui}</KoiApp>);
  await act(async () => (await screen.findByRole("button", { name: "Choose folder…" })).click());
  return platform;
}

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  vi.spyOn(console, "error").mockImplementation(() => {}); // React and koi-core log the caught errors
});
afterEach(cleanup);

test("an error while loading shows the error screen; Try again loads again", async () => {
  const vault = await vaultWithTask();
  vault.failing = true;
  await open(vault);
  expect(await screen.findByText("Couldn't read your data")).toBeTruthy();
  expect(screen.getByText("Disk error reading tasks/tasks/devices/laptop.json")).toBeTruthy();
  vault.failing = false;
  await click("Try again");
  expect(await screen.findByText("Buy milk")).toBeTruthy();
});

test("a crash in the app's own screen shows the error screen too", async () => {
  await open(await vaultWithTask(), <TaskList crash />);
  expect(await screen.findByText("Something went wrong in Tasks")).toBeTruthy();
  expect(screen.getByText("The screen broke")).toBeTruthy();
});

test("Start blank moves the app's files aside after asking, then opens the app empty", async () => {
  const vault = await vaultWithTask();
  vault.failing = true;
  await open(vault);
  await screen.findByText("Couldn't read your data");
  vault.failing = false;
  await click("Start blank…");
  expect(screen.getByText(/Its files are moved to a "Tasks.broken-…" folder.*Close Tasks on your other devices first/)).toBeTruthy();
  await click("Start blank");
  expect(await screen.findByText("No tasks")).toBeTruthy();
  const moved = (await vault.list("")).map((entry) => entry.name).filter((name) => name.startsWith("tasks.broken-"));
  expect(moved).toHaveLength(1);
  expect(await vault.exists(`${moved[0]}/tasks/devices/laptop.json`)).toBe(true);
});

test("Choose another folder opens the folder picker", async () => {
  const vault = await vaultWithTask();
  vault.failing = true;
  const pickFolder = vi.fn(async () => "vault");
  await open(vault, <TaskList />, platformFor(vault, pickFolder));
  await screen.findByText("Couldn't read your data");
  await click("Choose another folder");
  expect(pickFolder).toHaveBeenCalledTimes(2); // the first start, then this
});

test("moveApp moves every file of an app folder and never overwrites a folder", async () => {
  const fs = new InMemoryFileSystem();
  await setUpVault(fs);
  const vault = await Vault.open(fs);
  await fs.writeText("tasks/a/devices/x.json", "1");
  await fs.writeText("tasks/b.json", "2");
  const aside = await vault.freeAsideName("tasks", new Date(2026, 11, 23));
  expect(aside).toBe("tasks.broken-2026-12-23");
  expect(await vault.moveApp("tasks", aside)).toBe(2);
  expect(await fs.readText("tasks.broken-2026-12-23/a/devices/x.json")).toBe("1");
  expect(await vault.freeAsideName("tasks", new Date(2026, 11, 23))).toBe("tasks.broken-2026-12-23-2");
  await expect(vault.moveApp("tasks", aside)).rejects.toThrow("already a folder");
});
