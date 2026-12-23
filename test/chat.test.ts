import { describe, expect, test, vi } from "vitest";
import {
  AgentServer, ChatSession, InMemoryFileSystem, SingleValue, agentServerSettings, chatSettings,
  type AgentServerApi, type ChatApi, type ChatEvent, type ToolBox,
} from "../src/internals";

const noTools: ToolBox = { tools: [], call: async () => ({ ok: false, error: "none" }), summary: async () => undefined, run: async () => undefined };

async function setup(options: { sendFails?: string } = {}) {
  let listener: ((event: ChatEvent) => void) | undefined;
  const sent: Parameters<ChatApi["send"]>[0][] = [];
  const cancelled: number[] = [];
  let run = 0;
  const api: ChatApi = {
    send: vi.fn(async (request) => {
      if (options.sendFails) throw options.sendFails;
      sent.push(request);
      return ++run;
    }),
    cancel: vi.fn(async (id) => void cancelled.push(id)),
    onEvent: async (handler) => {
      listener = handler;
      return () => (listener = undefined);
    },
  };
  const serverApi: AgentServerApi = { start: async () => {}, stop: async () => {}, register: async () => {}, onCall: async () => () => {} };
  const server = new AgentServer(serverApi, noTools, await SingleValue.open(new InMemoryFileSystem(), agentServerSettings, "ai.json"), () => 47001);
  const settings = await SingleValue.open(new InMemoryFileSystem(), chatSettings, "chat.json");
  const chat = new ChatSession(api, settings, server, "You work inside the app Demo.");
  await chat.start();
  const line = (event: object, runId = run) => listener!({ run: runId, kind: "line", line: JSON.stringify(event) });
  const delta = (text: string) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
  const end = (extra: Partial<Extract<ChatEvent, { kind: "end" }>> = {}, runId = run) => listener!({ run: runId, kind: "end", code: 0, stopped: false, error: "", ...extra });
  return { chat, api, sent, cancelled, server, settings, line, delta, end };
}

describe("ChatSession", () => {
  test("a message switches the server on, goes to Claude Code with the session, and the reply streams in", async () => {
    const { chat, sent, server, settings, line, delta, end } = await setup();
    await chat.send("How many cards?");
    expect(server.getSnapshot().status).toBe("running");
    expect(sent[0]).toMatchObject({ message: "How many cards?", port: 47001, system: "You work inside the app Demo." });
    expect(sent[0].session).toBeUndefined();
    expect(chat.getSnapshot().busy).toBe(true);

    line({ type: "system", subtype: "init", session_id: "sess-1" });
    line({ type: "stream_event", event: { type: "message_start" } });
    line(delta("There are "));
    line(delta("three."));
    expect(chat.getSnapshot().messages.map((m) => [m.role, m.text])).toEqual([["user", "How many cards?"], ["agent", "There are three."]]);
    line({ type: "result", subtype: "success", is_error: false, result: "There are three.", session_id: "sess-1" });
    end();
    expect(chat.getSnapshot().busy).toBe(false);
    expect(chat.getSnapshot().messages).toHaveLength(2); // the result did not repeat the streamed text
    await vi.waitFor(() => expect(settings.get().session).toBe("sess-1"));

    await chat.send("And done?");
    expect(sent[1].session).toBe("sess-1");
  });

  test("a tool call shows a note without the server prefix, and the text after it is a new message", async () => {
    const { chat, line, delta, end } = await setup();
    await chat.send("List");
    line({ type: "stream_event", event: { type: "message_start" } });
    line(delta("Let me look."));
    line({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use", name: "mcp__app__cards_list" } } });
    line({ type: "stream_event", event: { type: "message_start" } });
    line(delta("Found 3."));
    end();
    expect(chat.getSnapshot().messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "List"], ["agent", "Let me look."], ["tool", "Used cards_list"], ["agent", "Found 3."],
    ]);
  });

  test("a tool note gets what the tool was given and what it returned, to show when expanded", async () => {
    const { chat, line, end } = await setup();
    await chat.send("List");
    line({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "tool_use", id: "tu1", name: "mcp__app__cards_list" } } });
    line({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "mcp__app__cards_list", input: { limit: 5 } }] } });
    line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: [{ type: "text", text: '{"total":1}' }] }] } });
    end();
    const note = chat.getSnapshot().messages.find((m) => m.role === "tool")!;
    expect(note.text).toBe("Used cards_list");
    expect(note.details).toBe('Input:\n{\n  "limit": 5\n}\n\nResult:\n{"total":1}');
  });

  test("a result without streamed text still shows the answer", async () => {
    const { chat, line, end } = await setup();
    await chat.send("Hi");
    line({ type: "result", is_error: false, result: "Hello!", session_id: "s" });
    end();
    expect(chat.getSnapshot().messages.at(-1)).toMatchObject({ role: "agent", text: "Hello!" });
  });

  test("an error result is shown and the broken conversation is forgotten", async () => {
    const { chat, settings, line, end } = await setup();
    await settings.update({ session: "old" });
    await chat.send("Hi");
    line({ type: "result", is_error: true, result: "No conversation found" });
    end({ code: 1 });
    expect(chat.getSnapshot().messages.at(-1)).toMatchObject({ role: "note", text: "Something went wrong: No conversation found" });
    expect(chat.getSnapshot().messages.filter((m) => m.role === "note")).toHaveLength(1); // not repeated by the exit code
    await vi.waitFor(() => expect(settings.get().session).toBeUndefined());
  });

  test("a crash without a result shows the error output", async () => {
    const { chat, end } = await setup();
    await chat.send("Hi");
    end({ code: 2, error: "boom" });
    expect(chat.getSnapshot().messages.at(-1)).toMatchObject({ role: "note", text: "Claude Code stopped with an error: boom" });
    expect(chat.getSnapshot().busy).toBe(false);
  });

  test("a missing Claude Code gives a clear note and the chat is usable again", async () => {
    const { chat } = await setup({ sendFails: "not-found" });
    await chat.send("Hi");
    expect(chat.getSnapshot().messages.at(-1)!.text).toContain("Claude Code was not found");
    expect(chat.getSnapshot().busy).toBe(false);
  });

  test("a second message while busy is ignored", async () => {
    const { chat, api } = await setup();
    await chat.send("One");
    await chat.send("Two");
    expect(api.send).toHaveBeenCalledOnce();
  });

  test("New chat clears the messages and the session, stops a running reply and ignores its late events", async () => {
    const { chat, cancelled, settings, line, delta, end } = await setup();
    await settings.update({ session: "s1" });
    await chat.send("Long question");
    await chat.newChat();
    expect(cancelled).toEqual([1]);
    expect(chat.getSnapshot()).toEqual({ messages: [], busy: false });
    expect(settings.get().session).toBeUndefined();
    line(delta("late text"), 1);
    end({ stopped: true }, 1);
    expect(chat.getSnapshot().messages).toEqual([]);
  });

  test("prepare switches the server on and says so once", async () => {
    const { chat, server } = await setup();
    await chat.prepare();
    expect(server.getSnapshot().status).toBe("running");
    expect(chat.getSnapshot().messages).toHaveLength(1);
    expect(chat.getSnapshot().messages[0].text).toContain("Switched on the AI server");
    await chat.prepare();
    expect(chat.getSnapshot().messages).toHaveLength(1);
  });

  test("events that arrive before send has returned are not lost", async () => {
    const { api, server, settings } = await setup();
    let release!: (run: number) => void;
    let early!: (event: ChatEvent) => void;
    const slow = new ChatSession(
      { ...api, send: () => new Promise<number>((resolve) => (release = resolve)), onEvent: async (handler) => ((early = handler), () => {}) },
      settings, server, "x",
    );
    await slow.start();
    const sending = slow.send("Hi");
    await vi.waitFor(() => expect(release).toBeDefined());
    early({ run: 7, kind: "line", line: JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Quick" } } }) });
    release(7);
    await sending;
    expect(slow.getSnapshot().messages.at(-1)).toMatchObject({ role: "agent", text: "Quick" });
  });
});
