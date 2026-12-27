// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";
import { chatInstructions } from "../src/app/agent-server-section";
import { createKoiApp } from "../src/app/index";
import { describeAndroidFolder } from "../src/android/platform";
import { InMemoryFileSystem, records, setUpVault, type AgentServerApi, type ChatApi, type ChatEvent, type RecordsHandle, type ToolBox, type ToolContext, type VaultPlatform } from "../src/internals";

const { KoiApp, KoiShell, useCollection, useToolBox } = createKoiApp({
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
/** Chooses a tab of the settings popup. */
const chooseTab = (name: string) => act(async () => screen.getByRole("tab", { name, hidden: true }).click());

// jsdom has no showModal/close for <dialog>.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event("close")); // as a real dialog does
  };
});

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

test("KoiShell shows the app's name, its nav and screen, and the standard settings", async () => {
  const a = new InMemoryFileSystem();
  const b = new InMemoryFileSystem();
  await setUpVault(a);
  await setUpVault(b);
  const platform = fakePlatform({ a, b }, "a");
  render(
    <KoiApp platform={platform}>
      <KoiShell nav={<a href="#tasks">All tasks</a>} settings={<p>App settings</p>}>
        <TaskCount />
      </KoiShell>
    </KoiApp>,
  );
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  expect(await screen.findByText("0 tasks")).toBeTruthy();
  expect(screen.getByText("All tasks")).toBeTruthy();
  expect(screen.getByText("App settings")).toBeTruthy();
  // The app's settings are the first tab, named after the app; General is the next one.
  expect(screen.getAllByRole("tab", { hidden: true }).map((tab) => tab.textContent)).toEqual(["Tasks", "General"]);
  expect(screen.getByRole("tabpanel", { hidden: true }).textContent).toBe("App settings");
  await chooseTab("General");
  expect(screen.getByRole("region", { name: "General", hidden: true }).textContent).toContain("Vault folder");
  expect(screen.getByText("/home/someone/a")).toBeTruthy();
  expect(screen.getByText("Theme")).toBeTruthy();
  expect(screen.getByText(/^test-[0-9a-f]{4}$/)).toBeTruthy();
});

test("settings can be a list of tabs, shown before General, and the popup opens on the first tab again", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  render(
    <KoiApp platform={fakePlatform({ vault }, "vault")}>
      <KoiShell nav={null} settings={[{ label: "Prices", content: <p>Base currency</p> }, { label: "Language", content: <p>English</p> }]}>
        <TaskCount />
      </KoiShell>
    </KoiApp>,
  );
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await screen.findByText("0 tasks");
  await click("Settings");
  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(["Prices", "Language", "General"]);
  expect(screen.getByRole("tabpanel").textContent).toBe("Base currency");
  await chooseTab("Language");
  expect(screen.getByRole("tabpanel").textContent).toBe("English");

  await click("Close");
  await click("Settings");
  expect(screen.getByRole("tabpanel").textContent).toBe("Base currency");
});

const { KoiApp: PolishApp, KoiShell: PolishShell, useLanguage } = createKoiApp({
  name: "polish",
  collections: {},
  languages: ["pl"],
});
const { KoiApp: EnglishApp, KoiShell: EnglishShell } = createKoiApp({ name: "english", collections: {} });

test("the language for all koi apps is shared through the vault, and one app can override it", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  const platform = fakePlatform({ vault }, "vault");
  function Shown() {
    return <p>Shown: {useLanguage()}</p>;
  }
  const choose = (label: string, value: string) =>
    act(async () => {
      const select = screen.getByLabelText(label) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

  render(<PolishApp platform={platform}><PolishShell nav={null}><Shown /></PolishShell></PolishApp>);
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await screen.findByText("Shown: en");
  await click("Settings");
  await choose("Language (all koi apps)", "pl");
  expect(await screen.findByText("Shown: pl")).toBeTruthy();
  await choose("This app's language", "en"); // only this app
  expect(await screen.findByText("Shown: en")).toBeTruthy();
  await choose("This app's language", "");
  expect(await screen.findByText("Shown: pl")).toBeTruthy();
  cleanup();

  // Another app on the same vault sees the shared choice; it has no Polish, so it says so and shows English.
  render(<EnglishApp platform={platform}><EnglishShell nav={null}><p>Hi</p></EnglishShell></EnglishApp>);
  await screen.findByText("Hi");
  await click("Settings");
  await vi.waitFor(() => expect((screen.getByLabelText("Language (all koi apps)") as HTMLSelectElement).value).toBe("pl"));
  expect(screen.getByText("This app isn't in Polski yet, so it shows English.")).toBeTruthy();
});

test("KoiShell outside KoiApp says what is wrong", () => {
  const spy = () => render(<KoiShell nav={null}>x</KoiShell>);
  expect(spy).toThrow("KoiShell must be used inside <KoiApp>");
});

test("an Android folder address is shown as its folder path", () => {
  const saved = JSON.stringify({
    uri: "content://com.android.externalstorage.documents/tree/primary%3ADocuments%2FVault",
    documentTopTreeUri: null,
  });
  expect(describeAndroidFolder(saved)).toBe("Documents/Vault");
  expect(describeAndroidFolder("nonsense")).toBe("the picked folder");
});

const { KoiApp: WriteApp, KoiShell: WriteShell, useCollection: useWriteCollection, useToolBox: useWriteToolBox } = createKoiApp({
  name: "write-tasks",
  collections: { tasks: records(z.object({ title: z.string() })) },
  tools: { tasks: "write" },
});

test("a tool call that changes data shows an approval dialog in the shell, and runs after Approve", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  let box: ToolBox | undefined;
  function GrabTools() {
    box = useWriteToolBox();
    return <p>{useWriteCollection("tasks").records.length} tasks</p>;
  }
  render(
    <WriteApp platform={fakePlatform({ vault }, "vault")}>
      <WriteShell nav={null}><GrabTools /></WriteShell>
    </WriteApp>,
  );
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await screen.findByText("0 tasks");

  let result: Promise<unknown> | undefined;
  await act(async () => {
    result = box!.call("tasks_create", { title: "Via an agent" });
  });
  expect(await screen.findByText("An agent wants to make a change")).toBeTruthy();
  expect(screen.getByText('Create a record in "tasks" (title: "Via an agent")')).toBeTruthy();
  await click("Approve");
  expect(await result).toMatchObject({ ok: true });
  expect(await screen.findByText("1 tasks")).toBeTruthy();
});

test("Reject in the shell's dialog tells the agent and changes nothing", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  let box: ToolBox | undefined;
  function GrabTools() {
    box = useWriteToolBox();
    return <p>{useWriteCollection("tasks").records.length} tasks</p>;
  }
  render(
    <WriteApp platform={fakePlatform({ vault }, "vault")}>
      <WriteShell nav={null}><GrabTools /></WriteShell>
    </WriteApp>,
  );
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await screen.findByText("0 tasks");
  let result: Promise<unknown> | undefined;
  await act(async () => {
    result = box!.call("tasks_create", { title: "No thanks" });
  });
  await screen.findByText("An agent wants to make a change");
  await click("Reject");
  expect(await result).toEqual({ ok: false, error: "The user rejected this. Nothing was changed." });
  expect(screen.getByText("0 tasks")).toBeTruthy();
});

function fakeServer() {
  const calls: string[] = [];
  const api: AgentServerApi = {
    start: async (port) => void calls.push(`start ${port}`),
    stop: async () => void calls.push("stop"),
    register: async (tools) => void calls.push(`register ${tools.map((tool) => tool.name).includes("tasks_list")}`),
    onCall: async () => () => {},
  };
  return { api, calls };
}

const { KoiApp: AiApp, KoiShell: AiShell } = createKoiApp({
  name: "ai-tasks",
  title: "AI Tasks",
  collections: { tasks: records(z.object({ title: z.string() })) },
  tools: {},
});

test("an app with tools shows the AI settings where the platform has a server, and switching on starts it", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  const { api, calls } = fakeServer();
  const platform = { ...fakePlatform({ vault }, "vault"), agentServer: api };
  render(<AiApp platform={platform}><AiShell nav={null}><p>Hi</p></AiShell></AiApp>);
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await screen.findByText("Hi");
  await click("Settings");
  await chooseTab("AI");
  const box = await screen.findByLabelText(/Let AI agents use this app's tools/);
  expect(calls).toEqual([]); // off by default
  await act(async () => box.click());
  expect(await screen.findByText("Address")).toBeTruthy();
  const used = calls.filter((call) => call !== "stop");
  expect(used[0]).toMatch(/^start (47|48)\d\d\d$/);
  expect(used[1]).toBe("register true");
  expect(screen.getByDisplayValue(/^claude mcp add --transport http ai-tasks http:\/\/127\.0\.0\.1:\d+\/mcp --header/)).toBeTruthy();
});

test("without a server on the platform (a phone), or without tools, there is no AI section", async () => {
  for (const [Shell, App, platformExtra] of [[AiShell, AiApp, {}], [KoiShell, KoiApp, { agentServer: fakeServer().api }]] as const) {
    const vault = new InMemoryFileSystem();
    await setUpVault(vault);
    const platform = { ...fakePlatform({ vault }, "vault"), ...platformExtra };
    render(<App platform={platform}><Shell nav={null}><p>Hi</p></Shell></App>);
    await screen.findByText("Choose a vault folder");
    await click("Choose folder…");
    await screen.findByText("Hi");
    await click("Settings");
    await screen.findByText("Vault folder");
    expect(screen.queryByRole("tab")).toBeNull(); // General alone: no row of tabs
    expect(screen.queryByLabelText(/Let AI agents/)).toBeNull();
    cleanup();
  }
});

function fakeChat() {
  let listener: ((event: ChatEvent) => void) | undefined;
  const sent: string[] = [];
  const api: ChatApi = {
    send: async ({ message }) => {
      sent.push(message);
      return 1;
    },
    cancel: async () => {},
    onEvent: async (handler) => {
      listener = handler;
      return () => {};
    },
  };
  const say = (text: string) => {
    const line = JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
    listener!({ run: 1, kind: "line", line });
  };
  const line = (data: unknown) => listener!({ run: 1, kind: "line", line: JSON.stringify(data) });
  return { api, sent, say, line };
}

const { KoiApp: NoChatApp, KoiShell: NoChatShell } = createKoiApp({
  name: "no-chat",
  collections: { tasks: records(z.object({ title: z.string() })) },
  tools: {},
  chat: false,
});

test("the Chat button opens a panel, switches the server on, and shows the streamed reply", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  const { api: server, calls } = fakeServer();
  const chat = fakeChat();
  const platform = { ...fakePlatform({ vault }, "vault"), agentServer: server, chat: chat.api };
  render(<AiApp platform={platform}><AiShell nav={null}><p>Hi</p></AiShell></AiApp>);
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await screen.findByText("Hi");
  await click("Chat");
  expect(await screen.findByText(/Switched on the AI server for this chat/)).toBeTruthy();
  expect(calls.some((call) => call.startsWith("start "))).toBe(true);

  const box = screen.getByPlaceholderText("Write a message…") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "How many tasks?");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Send");
  expect(chat.sent).toEqual(["How many tasks?"]);
  await act(async () => chat.say("None yet."));
  expect(screen.getByText("None yet.")).toBeTruthy();
});

test("no Chat button with `chat: false`, or where the platform has no chat", async () => {
  for (const [App, Shell, extra] of [
    [NoChatApp, NoChatShell, { agentServer: fakeServer().api, chat: fakeChat().api }],
    [AiApp, AiShell, { agentServer: fakeServer().api }],
  ] as const) {
    const vault = new InMemoryFileSystem();
    await setUpVault(vault);
    render(<App platform={{ ...fakePlatform({ vault }, "vault"), ...extra }}><Shell nav={null}><p>Hi</p></Shell></App>);
    await screen.findByText("Choose a vault folder");
    await click("Choose folder…");
    await screen.findByText("Hi");
    expect(screen.queryByRole("button", { name: /Chat/ })).toBeNull();
    cleanup();
  }
});

test("the chat's instructions add the app's about text when there is one", () => {
  expect(chatInstructions("Koiban", undefined)).not.toContain("About the app");
  const text = chatInstructions("Koiban", "A kanban board: columns hold cards in order.");
  expect(text).toContain('app "Koiban"');
  expect(text).toContain("About the app: A kanban board: columns hold cards in order.");
});

test("choosing 'All tools' in the approval dialog lets the next change through, and the settings say so and can stop it", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  let box: ToolBox | undefined;
  function GrabTools() {
    box = useWriteToolBox();
    return <p>{useWriteCollection("tasks").records.length} tasks</p>;
  }
  render(
    <WriteApp platform={{ ...fakePlatform({ vault }, "vault"), agentServer: fakeServer().api }}>
      <WriteShell nav={null}><GrabTools /></WriteShell>
    </WriteApp>,
  );
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await screen.findByText("0 tasks");

  await act(async () => void box!.call("tasks_create", { title: "One" }));
  await screen.findByText("An agent wants to make a change");
  await act(async () => screen.getByLabelText("All tools, until I close the app").click());
  await click("Approve");
  expect(await screen.findByText("1 tasks")).toBeTruthy();

  // The next change runs without any dialog.
  await act(async () => void (await box!.call("tasks_create", { title: "Two" })));
  expect(await screen.findByText("2 tasks")).toBeTruthy();
  expect(screen.queryByText("An agent wants to make a change")).toBeNull();

  await click("Settings");
  await chooseTab("AI");
  expect(await screen.findByText("All tools are allowed until you close the app.")).toBeTruthy();
  await click("Ask again");
  expect(screen.queryByText("All tools are allowed until you close the app.")).toBeNull();
  await act(async () => void box!.call("tasks_create", { title: "Three" }));
  expect(await screen.findByText("An agent wants to make a change")).toBeTruthy();
});

test("'All tools, never ask' is kept on this device across a restart, until Ask again in the settings", async () => {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  const platform = { ...fakePlatform({ vault }, "vault"), agentServer: fakeServer().api };
  let box: ToolBox | undefined;
  function GrabTools() {
    box = useWriteToolBox();
    return <p>{useWriteCollection("tasks").records.length} tasks</p>;
  }
  const open = () =>
    render(
      <WriteApp platform={platform}>
        <WriteShell nav={null}><GrabTools /></WriteShell>
      </WriteApp>,
    );
  open();
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await screen.findByText("0 tasks");
  await act(async () => void box!.call("tasks_create", { title: "One" }));
  await screen.findByText("An agent wants to make a change");
  await act(async () => screen.getByLabelText("All tools, never ask (this device)").click());
  await click("Approve");
  expect(await screen.findByText("1 tasks")).toBeTruthy();
  const config = await platform.configFileSystem();
  await vi.waitFor(async () => expect(JSON.parse(await config.readText("approvals.json")).allTools).toBe(true));

  cleanup(); // close the app and start it again: the folder and the approval are remembered
  open();
  await screen.findByText("1 tasks");
  await act(async () => void (await box!.call("tasks_create", { title: "Two" })));
  expect(await screen.findByText("2 tasks")).toBeTruthy();
  expect(screen.queryByText("An agent wants to make a change")).toBeNull();

  await click("Settings");
  await chooseTab("AI");
  expect(await screen.findByText("All tools are allowed on this device, without asking.")).toBeTruthy();
  await click("Ask again");
  expect(screen.queryByText("All tools are allowed on this device, without asking.")).toBeNull();
  await vi.waitFor(async () => expect(JSON.parse(await config.readText("approvals.json")).allTools).toBe(false));
  await act(async () => void box!.call("tasks_create", { title: "Three" }));
  expect(await screen.findByText("An agent wants to make a change")).toBeTruthy();
});

/** An agent server whose tool calls the test makes itself, as an agent would. */
function callingServer() {
  let handler: Parameters<AgentServerApi["onCall"]>[0] | undefined;
  const api: AgentServerApi = {
    start: async () => {},
    stop: async () => {},
    register: async () => {},
    onCall: async (onCall) => {
      handler = onCall;
      return () => {};
    },
  };
  return { api, call: (name: string, input: unknown) => handler!({ name, arguments: input }) };
}

// An own tool that runs without asking, so the test needs no approval dialog.
const { KoiApp: UndoApp, KoiShell: UndoShell, useCollection: useUndoTasks } = createKoiApp({
  name: "undo-tasks",
  collections: { tasks: records(z.object({ title: z.string() })) },
  tools: {
    tasks_rename: {
      description: "Rename a task",
      input: z.object({ id: z.string(), title: z.string() }),
      approval: "never",
      summary: ({ title }: { title: string }) => `Rename the task to "${title}"`,
      run: async ({ id, title }: { id: string; title: string }, { collections }: ToolContext) =>
        (collections.tasks as RecordsHandle<{ title: string }>).update(id, { title }),
    },
  },
});

function TaskTitles() {
  const { records: tasks, create } = useUndoTasks("tasks");
  return (
    <>
      <p>Titles: {tasks.map((task) => task.title).join(", ")}</p>
      <button onClick={() => void create({ title: "Draft" })}>Make task</button>
    </>
  );
}

async function openUndoApp(extra: Partial<VaultPlatform> = {}) {
  const vault = new InMemoryFileSystem();
  await setUpVault(vault);
  const server = callingServer();
  render(<UndoApp platform={{ ...fakePlatform({ vault }, "vault"), agentServer: server.api, ...extra }}><UndoShell nav={null}><TaskTitles /></UndoShell></UndoApp>);
  await screen.findByText("Choose a vault folder");
  await click("Choose folder…");
  await click("Make task");
  await screen.findByText("Titles: Draft");
  return server;
}

test("Settings list what agents changed, and Undo puts it back", async () => {
  const server = await openUndoApp();
  await click("Settings");
  await chooseTab("AI");
  await act(async () => (await screen.findByLabelText(/Let AI agents use this app's tools/)).click());
  const id = JSON.parse((await server.call("tasks_list", {}) as { text: string }).text).records[0].id;
  await act(async () => void (await server.call("tasks_rename", { id, title: "Final" })));
  expect(screen.getByText("Titles: Final")).toBeTruthy();
  const list = within(screen.getByLabelText("Recent AI changes"));
  expect(list.getByText('Rename the task to "Final"')).toBeTruthy();
  await act(async () => list.getByText("Undo").click());
  expect(screen.getByText("Titles: Draft")).toBeTruthy();
  expect(screen.getByRole("status").textContent).toBe("Undone.");
});

test("a chat tool line that changed data gets Undo", async () => {
  const chat = fakeChat();
  const server = await openUndoApp({ chat: chat.api });
  await click("Chat");
  await screen.findByText(/Switched on the AI server for this chat/);
  const id = JSON.parse((await server.call("tasks_list", {}) as { text: string }).text).records[0].id;
  const input = { id, title: "Final" };
  const box = screen.getByPlaceholderText("Write a message…") as HTMLTextAreaElement;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Rename it");
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Send");
  // What Claude Code streams for the call, then the call itself reaching the app's server.
  await act(async () => {
    chat.line({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use", id: "t1", name: "mcp__undo-tasks__tasks_rename" } } });
    chat.line({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "mcp__undo-tasks__tasks_rename", input }] } });
    await server.call("tasks_rename", input);
  });
  expect(screen.getByText("Titles: Final")).toBeTruthy();
  await act(async () => screen.getByRole("button", { name: "Undo" }).click());
  expect(screen.getByText("Titles: Draft")).toBeTruthy();
  expect(await screen.findByText('Undone: Rename the task to "Final"')).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});
