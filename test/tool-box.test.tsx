// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { createKoiApp as createShellApp } from "../src/app/index";
import { z } from "zod";
import { ApprovalQueue, InMemoryFileSystem, Vault, createBareKoiApp, records, setUpVault, toolFor, type ToolBox } from "../src/internals";

const cardSchema = z.object({ title: z.string() });
const { KoiApp, useToolBox } = createBareKoiApp({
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

const { KoiApp: ActionApp, useAction, useToolBox: useActionToolBox } = createBareKoiApp({
  name: "actions",
  collections: { cards: records(cardSchema) },
  tools: {
    add_card: {
      description: "Add a card.",
      input: z.object({ title: z.string().min(1) }),
      run: async ({ title }, context) => {
        // @ts-expect-error inline tools are typed by the app's collections too
        void context.collections.boards;
        return { id: await context.collections.cards.create({ title }), title };
      },
    },
    cards: false,
  },
});

test("useAction runs the app's own tool from a screen: checked like an agent's call, but with no approval", async () => {
  const fs = new InMemoryFileSystem();
  await setUpVault(fs);
  const vault = await Vault.open(fs);
  const queue = new ApprovalQueue();

  let add: ((input: { title: string }) => Promise<{ id: string; title: string }>) | undefined;
  let box: ToolBox | undefined;
  function Screen() {
    add = useAction("add_card");
    box = useActionToolBox();
    // The names and inputs are checked by the compiler:
    // @ts-expect-error no such action
    useAction("nope");
    // @ts-expect-error a generated tool is not one of the app's own actions
    useAction("cards_list");
    // @ts-expect-error the input must match the tool's
    add({ title: 1 }).catch(() => {}); // never runs for real: only the compiler looks at it
    return null;
  }
  await act(async () => {
    render(<ActionApp vault={vault} deviceId="laptop" approvals={queue}><Screen /></ActionApp>);
  });

  const created = await add!({ title: "From a screen" }); // typed from the tool's run, no cast
  expect(created.title).toBe("From a screen");
  expect(queue.getSnapshot()).toEqual([]); // nobody was asked

  await expect(add!({ title: "" })).rejects.toThrow("title");
  // An agent calling the same tool still waits for approval.
  let agentCall: Promise<unknown> | undefined;
  await act(async () => {
    agentCall = box!.call("add_card", { title: "From an agent" });
    await vi.waitFor(() => expect(queue.getSnapshot()).toHaveLength(1));
    queue.answer(queue.getSnapshot()[0].id, true);
    expect(await agentCall).toMatchObject({ ok: true });
  });
});

// An app's tools in their own file: `toolFor` types them from the collections, declared on their own.
const toolCollections = { cards: records(cardSchema) };
const tool = toolFor<typeof toolCollections>();
const ownTools = {
  add_card: tool({
    description: "Add a card.",
    input: z.object({ title: z.string().min(1) }),
    run: ({ title }, { collections }) => collections.cards.create({ title }), // typed: a cards handle
  }),
  rename_card: tool({
    description: "Rename a card.",
    input: z.object({ id: z.string(), title: z.string().min(1) }),
    run: async ({ id, title }, { collections }) => {
      // @ts-expect-error no such collection
      void collections.boards;
      await collections.cards.update(id, { title });
      return { renamed: id };
    },
  }),
};
const { KoiApp: ToolForApp, useAction: useToolForAction, useCollection: useToolForCollection } = createBareKoiApp({ name: "toolfor", collections: toolCollections, tools: ownTools });

test("toolFor: a tool from its own file has typed collections, and useAction gives its result type", async () => {
  const fs = new InMemoryFileSystem();
  await setUpVault(fs);
  const vault = await Vault.open(fs);
  let add: ((input: { title: string }) => Promise<string>) | undefined;
  let rename: ((input: { id: string; title: string }) => Promise<{ renamed: string }>) | undefined;
  let titles: string[] = [];
  function Screen() {
    add = useToolForAction("add_card"); // gives the new card's id (a string)
    rename = useToolForAction("rename_card");
    // @ts-expect-error the result is { renamed }, not a string
    const wrong: (input: { id: string; title: string }) => Promise<string> = useToolForAction("rename_card");
    void wrong;
    titles = useToolForCollection("cards").records.map((card) => card.title);
    return null;
  }
  await act(async () => {
    render(<ToolForApp vault={vault} deviceId="laptop"><Screen /></ToolForApp>);
  });
  let renamed: { renamed: string } | undefined;
  await act(async () => {
    const id = await add!({ title: "Old" });
    renamed = await rename!({ id, title: "New" });
    expect(renamed.renamed).toBe(id);
  });
  expect(titles).toEqual(["New"]);
});

// The koi-core/app createBareKoiApp (with the shell) must keep the tool names and types too.
const shellApp = createShellApp({ name: "toolfor-shell", collections: toolCollections, tools: ownTools });
type ShellAction = Parameters<typeof shellApp.useAction>[0];
const shellActionNames: ShellAction[] = ["add_card", "rename_card"];
// @ts-expect-error a generated tool is not one of the app's own actions
const notAnAction: ShellAction = "cards_list";
test("koi-core/app keeps the app's own tool names", () => {
  expect(shellActionNames).toHaveLength(2);
  void notAnAction;
});
