// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { z } from "zod";
import { InMemoryFileSystem, Vault, createBareKoiApp, documents, records, setUpVault } from "../src/internals";

const { KoiApp, useDocuments, useToolBox } = createBareKoiApp({
  name: "folio",
  collections: {
    notes: documents(z.object({ title: z.string(), tags: z.array(z.string()).default([]) })),
    items: records(z.object({ name: z.string() })),
  },
  tools: {},
});

afterEach(cleanup);

test("documents are loaded from <app>/<name>/*.md, shown by useDocuments, and written back as files", async () => {
  const fs = new InMemoryFileSystem();
  await setUpVault(fs);
  await fs.writeText("folio/notes/AAPL.md", "---\ntitle: Apple\ntags: [tech]\n---\nGood company.\n");
  const vault = await Vault.open(fs);

  let notes: ReturnType<typeof useDocuments<"notes">> | undefined;
  let tools: ReturnType<typeof useToolBox> | undefined;
  function Screen() {
    notes = useDocuments("notes");
    tools = useToolBox();
    return <p>{notes.documents.map((document) => document.title).join(",")}</p>;
  }
  const view = await act(async () => render(<KoiApp vault={vault} deviceId="laptop"><Screen /></KoiApp>));
  expect(view.container.textContent).toBe("Apple");
  expect(notes!.documents[0]).toEqual({ id: "AAPL", title: "Apple", tags: ["tech"], body: "Good company.\n" });

  await act(async () => void (await notes!.create({ id: "MSFT", title: "Microsoft", tags: [], body: "Cloud." })));
  expect(view.container.textContent).toBe("Apple,Microsoft");
  expect(await fs.readText("folio/notes/MSFT.md")).toBe("---\ntitle: Microsoft\ntags: []\n---\nCloud.");

  await act(async () => notes!.update("AAPL", { body: "Changed." }));
  expect(await fs.readText("folio/notes/AAPL.md")).toBe("---\ntitle: Apple\ntags:\n  - tech\n---\nChanged.");

  await act(async () => notes!.remove("MSFT"));
  expect(view.container.textContent).toBe("Apple");
  expect(await fs.exists("folio/notes/MSFT.md")).toBe(false);

  // Documents get read tools like records (changing ones only with "write"; see document-tools.test.ts).
  expect(tools!.tools.map((tool) => tool.name).sort()).toEqual(["items_get", "items_list", "notes_get", "notes_list"]);
});

test("a schema with a field called id or body is refused when the collection is declared", () => {
  expect(() => documents(z.object({ body: z.string() }))).toThrow('can\'t be called "body"');
});
