import { beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { createBareKoiApp } from "../src/react/create-koi-app";
import { HybridClock, InMemoryFileSystem, RecordCollection, records, single, type Migrations } from "../src/internals";
import { testApp } from "../src/testing/index";

// Version 1 stored { title }; version 2 calls it { name } and adds { color }; version 3 adds { pinned }.
const v1Schema = z.object({ title: z.string(), done: z.boolean() });
const v2Schema = z.object({ name: z.string(), done: z.boolean(), color: z.string() });
const v3Schema = v2Schema.extend({ pinned: z.boolean() });
const toV2 = (old: Record<string, unknown>) => ({ name: old.title, done: old.done, color: "grey" });
const v2: Migrations = { version: 2, steps: { 2: toV2 } };
const v3: Migrations = { version: 3, steps: { 2: toV2, 3: (old) => ({ ...old, pinned: false }) } };

/** Devices on different app versions, sharing one folder (as if synced). */
describe("migrations", () => {
  let fs: InMemoryFileSystem;
  let time: number;

  const device = <T extends object>(deviceId: string, schema: z.ZodType<T>, migrations?: Migrations) =>
    new RecordCollection(fs, "tags", schema, { deviceId, migrations, clock: new HybridClock(deviceId, () => time) });
  const loaded = async <T extends object>(deviceId: string, schema: z.ZodType<T>, migrations?: Migrations) => {
    const collection = device(deviceId, schema, migrations);
    await collection.load();
    return collection;
  };
  const fileOf = async (deviceId: string) => JSON.parse(await fs.readText(`tags/devices/${deviceId}.json`));

  beforeEach(() => {
    fs = new InMemoryFileSystem();
    time = 1000;
  });

  test("records written by an older version are migrated when read", async () => {
    const phone = await loaded("phone", v1Schema);
    const id = await phone.create({ title: "Work", done: false });
    const laptop = await loaded("laptop", v2Schema, v2);
    expect(laptop.snapshot()).toEqual({ records: [{ id, name: "Work", done: false, color: "grey" }], problems: [] });
  });

  test("steps chain from the file's version up to the app's", async () => {
    const id = await (await loaded("phone", v1Schema)).create({ title: "Work", done: true });
    const laptop = await loaded("laptop", v3Schema, v3);
    expect(laptop.snapshot().records).toEqual([{ id, name: "Work", done: true, color: "grey", pinned: false }]);
  });

  test("an unchanged field keeps its stamp; a new or changed one gets the record's newest stamp", async () => {
    const phone = await loaded("phone", v1Schema);
    const id = await phone.create({ title: "Work", done: false });
    time = 2000;
    await phone.update(id, { title: "Home" });
    const before = (await fileOf("phone")).records[id].fields;
    const laptop = await loaded("laptop", v2Schema, v2);
    await laptop.save();
    const after = (await fileOf("laptop")).records[id].fields;
    expect(after.done).toEqual(before.done);
    expect(after.name).toEqual({ value: "Home", at: before.title.at });
    expect(after.color).toEqual({ value: "grey", at: before.title.at });
    expect(after.title).toBeUndefined();
  });

  test("this device's file is written in its version on the next save, not at once", async () => {
    await (await loaded("laptop", v1Schema)).create({ title: "Work", done: false });
    const laptop = await loaded("laptop", v2Schema, v2);
    expect((await fileOf("laptop")).version).toBeUndefined();
    await laptop.create({ name: "Home", done: false, color: "red" });
    expect((await fileOf("laptop")).version).toBe(2);
  });

  test("version 1 files stay as they were", async () => {
    await (await loaded("laptop", v1Schema)).create({ title: "Work", done: false });
    expect(await fs.readText("tags/devices/laptop.json")).toMatch(/^\{"format":1,"device":"laptop",/);
  });

  test("an older device's later edit still wins, and a newer edit beats its old data", async () => {
    const phone = await loaded("phone", v1Schema);
    const id = await phone.create({ title: "Work", done: false });
    const laptop = await loaded("laptop", v2Schema, v2);
    await laptop.save();

    time = 2000; // the phone, not updated yet, renames it
    await phone.update(id, { title: "Office" });
    await laptop.absorb("phone.json");
    expect(laptop.snapshot().records[0].name).toBe("Office");

    time = 3000; // then the laptop renames it again; the phone's file still says "Office"
    await laptop.update(id, { name: "Studio" });
    await laptop.absorb("phone.json");
    expect(laptop.snapshot().records[0].name).toBe("Studio");
  });

  test("deleted records are migrated too, and stay deleted", async () => {
    const phone = await loaded("phone", v1Schema);
    const id = await phone.create({ title: "Work", done: false });
    time = 2000;
    await phone.remove(id);
    const laptop = await loaded("laptop", v2Schema, v2);
    expect(laptop.snapshot().records).toEqual([]);
    await laptop.save();
    const entry = (await fileOf("laptop")).records[id];
    expect(entry.deleted).toBeDefined();
    expect(entry.fields.name.value).toBe("Work");
  });

  test("a step that throws makes that record a problem; the others load", async () => {
    const phone = await loaded("phone", v1Schema);
    const good = await phone.create({ title: "Work", done: false });
    const bad = await phone.create({ title: "Broken", done: false });
    const throwing: Migrations = {
      version: 2,
      steps: { 2: (old) => {
        if (old.title === "Broken") throw new Error("can't read it");
        return toV2(old);
      } },
    };
    const laptop = await loaded("laptop", v2Schema, throwing);
    expect(laptop.snapshot().records.map((record) => record.id)).toEqual([good]);
    expect(laptop.snapshot().problems).toEqual([
      { file: "tags/devices/phone.json", id: bad, reason: "migrating from version 1 failed: can't read it" },
    ]);
  });

  test("a step whose result fails the schema makes that record a problem", async () => {
    const id = await (await loaded("phone", v1Schema)).create({ title: "Work", done: false });
    const forgetful: Migrations = { version: 2, steps: { 2: (old) => ({ name: old.title, done: old.done }) } };
    const laptop = await loaded("laptop", v2Schema, forgetful);
    expect(laptop.snapshot().records).toEqual([]);
    expect(laptop.snapshot().problems).toEqual([{ id, reason: expect.stringMatching(/^color:/) }]);
  });

  test("an older app skips a newer version's file and says to update", async () => {
    const laptop = await loaded("laptop", v2Schema, v2);
    await laptop.create({ name: "New", done: false, color: "red" });
    const phone = await loaded("phone", v1Schema);
    const own = await phone.create({ title: "Mine", done: false });
    expect(phone.snapshot().records.map((record) => record.id)).toEqual([own]);
    expect(phone.snapshot().problems).toEqual([
      { file: "tags/devices/laptop.json", reason: expect.stringMatching(/newer version of the app.*update the app/) },
    ]);
  });

  test("declarations check their version and steps", () => {
    expect(() => records(v2Schema, { version: 3, migrate: { 2: toV2 } })).toThrow(/3 is missing/);
    expect(() => records(v2Schema, { version: 0 })).toThrow(/whole number from 1/);
    expect(() => single(v2Schema, { version: 2 })).toThrow(/2 is missing/);
    expect(records(v2Schema).migrations).toBeUndefined();
    expect(single(v2Schema, { version: 2, migrate: { 2: toV2 } }).migrations?.version).toBe(2);
  });

  test("createBareKoiApp passes a collection's version on", async () => {
    const app = createBareKoiApp({ name: "tagger", collections: { tags: records(v2Schema, { version: 2, migrate: { 2: toV2 } }) } });
    const t = await testApp(app);
    await t.records("tags").create({ name: "Work", done: false, color: "red" });
    expect(JSON.parse(await t.files.readText("tagger/tags/devices/test-device.json")).version).toBe(2);
  });
});
