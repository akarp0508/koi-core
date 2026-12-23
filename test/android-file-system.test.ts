import { beforeEach, describe, expect, test, vi } from "vitest";
import { fileSystemContract } from "./file-system-contract";
import type { FakeAndroidStorage } from "./fake-android-storage";

// The plugin's functions are answered by the fake storage of the current test.
const holder = vi.hoisted(() => ({ storage: undefined as unknown as FakeAndroidStorage }));
vi.mock("tauri-plugin-android-fs-api", () => ({
  readDir: (...args: unknown[]) => (holder.storage.api.readDir as (...a: unknown[]) => unknown)(...args),
  readTextFile: (...args: unknown[]) => (holder.storage.api.readTextFile as (...a: unknown[]) => unknown)(...args),
  writeTextFile: (...args: unknown[]) => (holder.storage.api.writeTextFile as (...a: unknown[]) => unknown)(...args),
  copyFile: (...args: unknown[]) => (holder.storage.api.copyFile as (...a: unknown[]) => unknown)(...args),
  removeFile: (...args: unknown[]) => (holder.storage.api.removeFile as (...a: unknown[]) => unknown)(...args),
  createNewFile: (...args: unknown[]) => (holder.storage.api.createNewFile as (...a: unknown[]) => unknown)(...args),
  createDir: (...args: unknown[]) => (holder.storage.api.createDir as (...a: unknown[]) => unknown)(...args),
}));

const { FakeAndroidStorage: Storage } = await import("./fake-android-storage");
const { AndroidFileSystem } = await import("../src/android/index");

function freshAndroid() {
  holder.storage = new Storage();
  return new AndroidFileSystem(holder.storage.root);
}

fileSystemContract("AndroidFileSystem", async () => freshAndroid());

describe("AndroidFileSystem", () => {
  let fs: InstanceType<typeof AndroidFileSystem>;
  beforeEach(() => {
    fs = freshAndroid();
  });

  for (const append of ["works", "throws", "overwrites"] as const) {
    test(`appending where the storage's append ${append}: the text is added, and append is only used if it really works`, async () => {
      holder.storage.append = append;
      await fs.writeText("prices/devices/phone.jsonl", "1\n");
      await fs.appendText("prices/devices/phone.jsonl", "2\n");
      await fs.appendText("prices/devices/phone.jsonl", "3\n");
      expect(await fs.readText("prices/devices/phone.jsonl")).toBe("1\n2\n3\n");
      // The check on a scratch file asks once; real appends follow only when it passed.
      expect(holder.storage.appendCalls).toBe(append === "works" ? 3 : 1);
      expect(await fs.list(".koi-core")).toEqual([]); // the scratch file is gone
    });
  }

  test("renaming over an existing file leaves no numbered copy behind", async () => {
    await fs.writeText("tasks/a.json", "old");
    await fs.writeText("tasks/a.json.tmp", "new");
    await fs.rename("tasks/a.json.tmp", "tasks/a.json");
    expect((await fs.list("tasks")).map((entry) => entry.name)).toEqual(["a.json"]);
    expect(await fs.readText("tasks/a.json")).toBe("new");
  });

  test("overwriting a file does not create a numbered copy", async () => {
    await fs.writeText("a.json", "one");
    await fs.writeText("a.json", "two");
    expect((await fs.list("")).map((entry) => entry.name)).toEqual(["a.json"]);
  });

  test("after one listing, reading the files does not list folders again", async () => {
    for (let i = 0; i < 20; i++) await fs.writeText(`tasks/${i}.json`, String(i));
    const reopened = new AndroidFileSystem(holder.storage.root); // knows nothing yet
    await reopened.list("tasks");
    const listings = holder.storage.readDirCalls;
    for (let i = 0; i < 20; i++) expect(await reopened.readText(`tasks/${i}.json`)).toBe(String(i));
    expect(holder.storage.readDirCalls).toBe(listings);
  });

  test("a remembered address that went stale is looked up again", async () => {
    await fs.writeText("tasks/a.json", "old");
    await fs.list("tasks"); // remembers the address
    holder.storage.replaceFile("tasks", "a.json", "from sync"); // the old address is now invalid
    expect(await fs.readText("tasks/a.json")).toBe("from sync");
  });

  test("a file created from outside is found", async () => {
    await fs.list("");
    holder.storage.replaceFile("", "outside.json", "x");
    expect(await fs.exists("outside.json")).toBe(true);
    expect(await fs.readText("outside.json")).toBe("x");
  });

  test("writing the same new file twice at once creates one file, not numbered copies", async () => {
    await Promise.all([fs.writeText("tasks/a.json", "one"), fs.writeText("tasks/a.json", "two")]);
    expect((await fs.list("tasks")).map((entry) => entry.name)).toEqual(["a.json"]);
    expect(await fs.readText("tasks/a.json")).toBe("two"); // the later call wins
  });

  test("many different files written at once are all created, with no numbered copies", async () => {
    await Promise.all(Array.from({ length: 30 }, (_, i) => fs.writeText(`bench/${i}.json`, String(i))));
    const names = (await fs.list("bench")).map((entry) => entry.name);
    expect(names).toHaveLength(30);
    expect(names.every((name) => /^\d+\.json$/.test(name))).toBe(true);
  });

  test("a folder that cannot be listed is an error, not a missing file, so no duplicate is created", async () => {
    await fs.writeText("tasks/a.json", "old");
    holder.storage.failListings = true;
    await expect(fs.writeText("tasks/b.json", "x")).rejects.toThrow("not responding");
    await expect(fs.exists("tasks/b.json")).rejects.toThrow("not responding");
    holder.storage.failListings = false;
    expect((await fs.list("tasks")).map((entry) => entry.name)).toEqual(["a.json"]);
  });
});
