// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, Vault, createKoiApp, records, setUpVault, single, type FileEntry } from "../src/index";

const boardSchema = z.object({ name: z.string().default("My board"), columnIds: z.array(z.string()).default([]) });
const cardSchema = z.object({ title: z.string(), description: z.string().default("") });

const { KoiApp, useCollection, useSingle } = createKoiApp({
  name: "koiban",
  collections: { board: single(boardSchema), cards: records(cardSchema) },
});

async function openVault(fs = new InMemoryFileSystem()) {
  await setUpVault(fs);
  return { fs, vault: await Vault.open(fs) };
}

/** A file system whose listings take a moment, so loading is not instant. */
class SlowListings extends InMemoryFileSystem {
  async list(folder: string): Promise<FileEntry[]> {
    await new Promise((resolve) => setTimeout(resolve, 20));
    return super.list(folder);
  }
}

function Cards() {
  const { records: cards, create } = useCollection("cards");
  return (
    <div>
      <ul>{cards.map((card) => <li key={card.id}>{card.title}</li>)}</ul>
      <button onClick={() => create({ title: "New card", description: "" })}>add</button>
    </div>
  );
}

function Board() {
  const { value, update } = useSingle("board");
  return <button onClick={() => update({ name: "Renamed" })}>{value.name}</button>;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("createKoiApp", () => {
  test("shows the fallback until everything is loaded, then the children", async () => {
    const { vault } = await openVault(new SlowListings());
    render(<KoiApp vault={vault} fallback={<p>loading</p>}><Board /></KoiApp>);
    expect(screen.getByText("loading")).toBeTruthy();
    expect(await screen.findByText("My board")).toBeTruthy();
    expect(screen.queryByText("loading")).toBeNull();
  });

  test("by default nothing is shown while loading", async () => {
    const { vault } = await openVault(new SlowListings());
    const { container } = render(<KoiApp vault={vault}><Board /></KoiApp>);
    expect(container.textContent).toBe("");
    await screen.findByText("My board");
  });

  test("children see data that is already in the vault", async () => {
    const { fs, vault } = await openVault();
    await fs.writeText("koiban/cards/a.json", JSON.stringify({ title: "Existing card" }));
    await fs.writeText("koiban/board.json", JSON.stringify({ name: "Work" }));
    render(<KoiApp vault={vault}><Board /><Cards /></KoiApp>);
    expect(await screen.findByText("Existing card")).toBeTruthy();
    expect(screen.getByText("Work")).toBeTruthy();
  });

  test("a single gives its defaults on a first start and writes nothing until it changes", async () => {
    const { fs, vault } = await openVault();
    render(<KoiApp vault={vault}><Board /></KoiApp>);
    await screen.findByText("My board");
    expect(await fs.exists("koiban/board.json")).toBe(false);
    await act(async () => screen.getByText("My board").click());
    expect(await screen.findByText("Renamed")).toBeTruthy();
    expect(JSON.parse(await fs.readText("koiban/board.json")).name).toBe("Renamed");
  });

  test("creating a record writes `<app>/<collection>/<id>.json` and shows it", async () => {
    const { fs, vault } = await openVault();
    render(<KoiApp vault={vault}><Cards /></KoiApp>);
    await screen.findByText("add");
    await act(async () => screen.getByText("add").click());
    expect(await screen.findByText("New card")).toBeTruthy();
    const files = await fs.list("koiban/cards");
    expect(files).toHaveLength(1);
    expect(files[0].name).toMatch(/\.json$/);
  });

  test("a change made from outside shows up after the next poll", async () => {
    const { fs, vault } = await openVault();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<KoiApp vault={vault}><Cards /></KoiApp>);
    await screen.findByText("add");
    await fs.writeText("koiban/cards/z.json", JSON.stringify({ title: "From sync" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
    expect(await screen.findByText("From sync")).toBeTruthy();
  });

  test("hooks outside <KoiApp> say what is wrong", () => {
    const Lost = () => { useCollection("cards"); return null; };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(<Lost />)).toThrow("useCollection must be used inside <KoiApp>");
  });

  test("unmounting stops all polling", async () => {
    const { vault } = await openVault();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const view = render(<KoiApp vault={vault}><Cards /></KoiApp>);
    await screen.findByText("add");
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  test("names that are not plain folder names are rejected when declaring", () => {
    for (const bad of ["", ".hidden", "a/b", "board.json"]) {
      expect(() => createKoiApp({ name: "x", collections: { [bad]: records(cardSchema) } })).toThrow("Not a valid collection name");
    }
  });
});
