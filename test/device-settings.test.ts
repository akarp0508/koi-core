import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { DeviceSettings, InMemoryFileSystem, vaultLocationSchema } from "../src/internals";

const schema = z.object({ theme: z.string().default("light"), width: z.number().default(800) });

describe("DeviceSettings", () => {
  let fs: InMemoryFileSystem;
  beforeEach(() => {
    fs = new InMemoryFileSystem();
  });

  test("with no file, the schema's defaults are used", async () => {
    const settings = await DeviceSettings.open(fs, schema);
    expect(settings.get()).toEqual({ theme: "light", width: 800 });
    expect(settings.problem).toBeUndefined();
  });

  test("update changes only the given settings and saves them", async () => {
    const settings = await DeviceSettings.open(fs, schema);
    await settings.update({ theme: "dark" });
    expect(settings.get()).toEqual({ theme: "dark", width: 800 });
    expect(JSON.parse(await fs.readText("settings.json"))).toEqual({ theme: "dark", width: 800 });
  });

  test("a later open reads what was saved, and leaves no temp file", async () => {
    await (await DeviceSettings.open(fs, schema)).update({ width: 1200 });
    const reopened = await DeviceSettings.open(fs, schema);
    expect(reopened.get()).toEqual({ theme: "light", width: 1200 });
    expect((await fs.list("")).map((entry) => entry.name)).toEqual(["settings.json"]);
  });

  test("get returns a new object after an update", async () => {
    const settings = await DeviceSettings.open(fs, schema);
    const before = settings.get();
    await settings.update({ theme: "dark" });
    expect(settings.get()).not.toBe(before);
  });

  test("a file that is not valid JSON gives the defaults and a problem", async () => {
    await fs.writeText("settings.json", "{ nope");
    const settings = await DeviceSettings.open(fs, schema);
    expect(settings.get()).toEqual({ theme: "light", width: 800 });
    expect(settings.problem).toContain("not valid JSON");
    expect(await fs.readText("settings.json")).toBe("{ nope"); // not touched until an update
  });

  test("a file with a wrong value gives the defaults and a problem", async () => {
    await fs.writeText("settings.json", JSON.stringify({ width: "wide" }));
    const settings = await DeviceSettings.open(fs, schema);
    expect(settings.get().width).toBe(800);
    expect(settings.problem).toContain("width");
  });

  test("an update replaces a bad file and clears the problem", async () => {
    await fs.writeText("settings.json", "{ nope");
    const settings = await DeviceSettings.open(fs, schema);
    await settings.update({ theme: "dark" });
    expect(settings.problem).toBeUndefined();
    expect(JSON.parse(await fs.readText("settings.json"))).toEqual({ theme: "dark", width: 800 });
  });

  test("an invalid update throws and changes nothing", async () => {
    const settings = await DeviceSettings.open(fs, schema);
    await expect(settings.update({ width: "wide" } as unknown as Partial<z.infer<typeof schema>>)).rejects.toThrow("width");
    expect(settings.get().width).toBe(800);
    expect(await fs.exists("settings.json")).toBe(false);
  });

  test("a schema that needs values it has no default for is rejected", async () => {
    await expect(DeviceSettings.open(fs, z.object({ name: z.string() }))).rejects.toThrow("accept {}");
  });

  test("several settings objects can share a folder through different file names", async () => {
    const vault = await DeviceSettings.open(fs, vaultLocationSchema, "vault.json");
    const app = await DeviceSettings.open(fs, schema);
    await vault.update({ folder: "/home/me/KoiCenter" });
    await app.update({ theme: "dark" });
    expect((await DeviceSettings.open(fs, vaultLocationSchema, "vault.json")).get()).toEqual({ folder: "/home/me/KoiCenter" });
    expect((await DeviceSettings.open(fs, schema)).get().theme).toBe("dark");
  });

  test("two updates at once to different settings both survive", async () => {
    const settings = await DeviceSettings.open(fs, schema);
    await Promise.all([settings.update({ theme: "dark" }), settings.update({ width: 1200 })]);
    expect(settings.get()).toEqual({ theme: "dark", width: 1200 });
    expect(JSON.parse(await fs.readText("settings.json"))).toEqual({ theme: "dark", width: 1200 });
  });
});
