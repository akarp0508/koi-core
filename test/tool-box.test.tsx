// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { ApprovalQueue, InMemoryFileSystem, Vault, createKoiApp, records, setUpVault, type ToolBox } from "../src/index";

const cardSchema = z.object({ title: z.string() });
const { KoiApp, useToolBox } = createKoiApp({
  name: "koiban",
  collections: { cards: records(cardSchema) },
  tools: {
    cards: "write",
    cards_delete: false,
    count_cards: { description: "How many cards.", input: z.object({}), approval: "never", run: (_input, context) => context.collections.cards.list().length },
  },
});

afterEach(cleanup);

test("the app's tools are available inside KoiApp once the data is loaded, and act on the live data", async () => {
  const fs = new InMemoryFileSystem();
  await setUpVault(fs);
  const vault = await Vault.open(fs);

  const queue = new ApprovalQueue();
  let box: ToolBox | undefined;
  function Grab() {
    box = useToolBox();
    return null;
  }
  await act(async () => {
    render(<KoiApp vault={vault} deviceId="laptop" approvals={queue}><Grab /></KoiApp>);
  });

  expect(box!.tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(["cards_create", "cards_list", "count_cards"]));
  expect(box!.tools.map((tool) => tool.name)).not.toContain("cards_delete");

  // A tool that changes data waits in the approval queue until the user answers.
  await act(async () => {
    const created = box!.call("cards_create", { title: "Via a tool" });
    await vi.waitFor(() => expect(queue.getSnapshot()).toHaveLength(1));
    queue.answer(queue.getSnapshot()[0].id, true);
    expect(await created).toMatchObject({ ok: true });
  });
  expect(await box!.call("count_cards", {})).toEqual({ ok: true, text: "1" });
});
