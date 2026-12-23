// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { createKoiApp } from "../src/app/index";
import { InMemoryFileSystem, LiveThemes, records, setUpVault, type VaultPlatform } from "../src/internals";

const forest = { name: "forest", base: "dark", tokens: { "--bg": "#0f1a14", "--accent": "#5fd38d" } };

describe("LiveThemes", () => {
  let time: number;
  let fs: InMemoryFileSystem;

  beforeEach(() => {
    time = 1000;
    fs = new InMemoryFileSystem(() => time++);
  });

  test("reads the theme files and names the broken ones", async () => {
    await fs.writeText("themes/forest.json", JSON.stringify(forest));
    await fs.writeText("themes/broken.json", "{ not json");
    await fs.writeText("themes/odd.json", JSON.stringify({ name: "odd" }));
    const live = new LiveThemes(fs);
    await live.refresh();
    expect(live.getSnapshot()).toEqual({
      themes: [forest],
      problems: [
        { file: "themes/broken.json", reason: "not valid JSON" },
        { file: "themes/odd.json", reason: "not a theme file (needs a name and tokens)" },
      ],
    });
  });

  test("no themes folder is no themes", async () => {
    const live = new LiveThemes(fs);
    await live.refresh();
    expect(live.getSnapshot()).toEqual({ themes: [], problems: [] });
  });

  test("a changed, added or removed file shows on the next check", async () => {
    await fs.writeText("themes/forest.json", JSON.stringify(forest));
    const live = new LiveThemes(fs);
    await live.refresh();
    await fs.writeText("themes/forest.json", JSON.stringify({ ...forest, tokens: { "--bg": "#000000" } }));
    await fs.writeText("themes/sand.json", JSON.stringify({ name: "sand", tokens: {} }));
    await live.refresh();
    expect(live.getSnapshot().themes.map((theme) => `${theme.name}:${theme.tokens["--bg"] ?? ""}`)).toEqual(["forest:#000000", "sand:"]);
    await fs.remove("themes/sand.json");
    await live.refresh();
    expect(live.getSnapshot().themes.map((theme) => theme.name)).toEqual(["forest"]);
  });
});

const { KoiApp, KoiShell } = createKoiApp({ name: "tasks", collections: { tasks: records(z.object({ title: z.string() })) } });

function platformFor(vault: InMemoryFileSystem): VaultPlatform {
  const config = new InMemoryFileSystem();
  return {
    pickFolder: async () => "vault",
    openFolder: () => vault,
    configFileSystem: async () => config,
    describeFolder: () => "/vault",
    deviceName: async () => "test",
  };
}

describe("themes in the app", () => {
  beforeEach(() => {
    localStorage.clear();
    document.getElementById("koi-ui-theme-files")?.remove();
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  });
  afterEach(cleanup);

  test("a theme file in the vault's shared area shows in the picker of every app, and applies", async () => {
    const vault = new InMemoryFileSystem();
    await setUpVault(vault);
    await vault.writeText(".koi-core/shared/themes/forest.json", JSON.stringify(forest));
    render(<KoiApp platform={platformFor(vault)}><KoiShell nav={null}><p>Hi</p></KoiShell></KoiApp>);
    await act(async () => (await screen.findByRole("button", { name: "Choose folder…" })).click());
    await screen.findByText("Hi");
    await act(async () => screen.getByRole("button", { name: "Settings" }).click());
    const picker = (await screen.findByLabelText("Theme")) as HTMLSelectElement;
    expect([...picker.options].map((option) => option.value)).toContain("forest");
    await act(async () => {
      picker.value = "forest";
      picker.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(document.documentElement.dataset).toMatchObject({ theme: "forest", base: "dark" });
    expect(document.getElementById("koi-ui-theme-files")?.textContent).toContain("--accent: #5fd38d;");
  });
});
