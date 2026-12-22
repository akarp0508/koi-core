// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { z } from "zod";
import { createKoiApp } from "../src/app/index";
import { describeAndroidFolder } from "../src/android/platform";
import { InMemoryFileSystem, records, setUpVault, type VaultPlatform } from "../src/index";

const { KoiApp, useCollection } = createKoiApp({
  name: "tasks",
  title: "Tasks",
  collections: { tasks: records(z.object({ title: z.string() })) },
});

function TaskCount() {
  const { records: tasks } = useCollection("tasks");
  return <p>{tasks.length} tasks</p>;
}

function fakePlatform(folders: Record<string, InMemoryFileSystem>, pick: string): VaultPlatform {
  const config = new InMemoryFileSystem();
  return {
    pickFolder: async () => pick,
    openFolder: (saved) => folders[saved],
    configFileSystem: async () => config,
    describeFolder: (saved) => `/home/someone/${saved}`,
    deviceName: async () => "test",
  };
}

const click = (name: string) => act(async () => screen.getByRole("button", { name }).click());

afterEach(cleanup);

test("walks from choosing a folder to setting it up, then shows the app", async () => {
  const platform = fakePlatform({ vault: new InMemoryFileSystem() }, "vault");
  render(<KoiApp platform={platform}><TaskCount /></KoiApp>);
  expect(await screen.findByText("Choose a vault folder")).toBeTruthy();
  expect(screen.getByText("Tasks")).toBeTruthy(); // the brand shows the title
  await click("Choose folder…");
  expect(await screen.findByText("Set up a vault here?")).toBeTruthy();
  expect(screen.getByText("/home/someone/vault")).toBeTruthy();
  await click("Set up vault");
  expect(await screen.findByText("0 tasks")).toBeTruthy();
});

test("a folder that is already a vault opens at once", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  render(<KoiApp platform={fakePlatform({ vault }, "vault")}><TaskCount /></KoiApp>);
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  expect(await screen.findByText("0 tasks")).toBeTruthy();
});

test("a folder with other files says they stay as they are, and can be declined", async () => {
  const folder = new InMemoryFileSystem();
  await folder.writeText("notes.txt", "hi");
  render(<KoiApp platform={fakePlatform({ folder }, "folder")}><TaskCount /></KoiApp>);
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  expect(await screen.findByText("It already contains other files. They stay as they are.")).toBeTruthy();
  await click("Choose another");
  expect(await screen.findByText("Choose a vault folder")).toBeTruthy();
});

test("an Android folder address is shown as its folder path", () => {
  const saved = JSON.stringify({
    uri: "content://com.android.externalstorage.documents/tree/primary%3ADocuments%2FVault",
    documentTopTreeUri: null,
  });
  expect(describeAndroidFolder(saved)).toBe("Documents/Vault");
  expect(describeAndroidFolder("nonsense")).toBe("the picked folder");
});
