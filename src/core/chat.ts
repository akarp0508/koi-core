import { z } from "zod";
import type { AgentServer } from "./agent-server.js";
import type { SingleValue } from "./single-value.js";

/** Claude Code started by the app's Tauri part (desktop only) for the in-app chat. */
export interface ChatApi {
  /** Starts one message. Gives the run's id; its output arrives through `onEvent`. Rejects with "not-found" when Claude Code is not installed. */
  send(request: { message: string; session?: string; system?: string; port: number; token: string }): Promise<number>;
  /** Stops a running message; its `end` event follows. */
  cancel(run: number): Promise<void>;
  /** Hears every output line and the end of every run. Gives a function that stops listening. */
  onEvent(handler: (event: ChatEvent) => void): Promise<() => void>;
}

export type ChatEvent =
  | { run: number; kind: "line"; line: string }
  | { run: number; kind: "end"; code: number | null; stopped: boolean; error: string };

/** What the device remembers about the chat: which Claude Code conversation to continue. */
export const chatSettings = z.object({ session: z.string().optional() });
export type ChatSettings = z.infer<typeof chatSettings>;

/** Same shape as koi-ui's ChatMessage. */
export interface ChatEntry {
  id: string;
  /** `tool` is a tool the agent used: the chat groups several in a row. */
  role: "user" | "agent" | "note" | "tool";
  text: string;
  /** Shown when the person expands a note: what a tool was given and what it returned. */
  details?: string;
  /** For a tool line: which of the app's tools ran and with what input (once it has arrived), to find its undo step. */
  tool?: { name: string; input?: unknown };
}

export interface ChatState {
  messages: ChatEntry[];
  /** True while a reply is on its way. */
  busy: boolean;
}

const NOT_FOUND = "Claude Code was not found on this computer. Install it and sign in, then try again.";

/** "mcp__app__cards_list" is shown as "cards_list". */
function toolName(raw: string): string {
  const parts = raw.split("__");
  return parts[0] === "mcp" && parts.length > 2 ? parts.slice(2).join("__") : raw;
}

/**
 * The in-app chat: sends messages to Claude Code (which can use only the app's tools) and turns its
 * streamed output into messages. The conversation continues until `newChat()`; Claude Code keeps it,
 * this class keeps only its id on the device.
 */
export class ChatSession {
  private state: ChatState = { messages: [], busy: false };
  private listeners = new Set<() => void>();
  private stopListening: (() => void) | undefined;
  private nextId = 1;
  private activeRun: number | undefined;
  // Events can arrive before `send` has told us the run's id.
  private early: ChatEvent[] = [];
  private starting = false;
  private currentAgent: string | undefined;
  private gotText = false;
  private gotResult = false;
  // The note of each tool call, by the call's id, so its input and result can be added to it.
  private toolNotes = new Map<string, string>();

  constructor(
    private api: ChatApi,
    private settings: SingleValue<ChatSettings>,
    private server: AgentServer,
    /** Tells Claude Code where it is and what to do, e.g. "You work inside the app Koiban". */
    private system: string,
  ) {}

  /** Starts listening to Claude Code's output. Call once. */
  async start(): Promise<void> {
    this.stopListening = await this.api.onEvent((event) => this.handle(event));
  }

  dispose(): void {
    this.stopListening?.();
    if (this.activeRun !== undefined) void this.api.cancel(this.activeRun).catch(() => {});
  }

  getSnapshot(): ChatState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Switches the agent server on if it is off (the chat needs it), and says so in the chat. Call when the chat opens. */
  async prepare(): Promise<void> {
    try {
      const { switchedOn } = await this.server.ensureRunning();
      if (switchedOn) {
        this.note("Switched on the AI server for this chat. Other agents with your token can connect to it too; see Settings.");
      }
    } catch (error) {
      this.note(`Could not start the AI server: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async send(text: string): Promise<void> {
    if (this.state.busy) return;
    this.currentAgent = undefined;
    this.gotText = false;
    this.gotResult = false;
    this.early = [];
    this.toolNotes.clear();
    this.starting = true;
    this.set({ messages: [...this.state.messages, { id: this.newId(), role: "user", text }], busy: true });
    try {
      const { port, token } = await this.server.ensureRunning();
      const run = await this.api.send({ message: text, session: this.settings.get().session, system: this.system, port, token });
      this.activeRun = run;
      this.starting = false;
      for (const event of this.early.splice(0)) this.handle(event);
    } catch (error) {
      this.starting = false;
      this.note(String(error) === "not-found" ? NOT_FOUND : `Could not start Claude Code: ${error instanceof Error ? error.message : String(error)}`);
      this.set({ ...this.state, busy: false });
    }
  }

  /** Forgets the conversation (and stops a reply that is still coming). */
  async newChat(): Promise<void> {
    if (this.activeRun !== undefined) void this.api.cancel(this.activeRun).catch(() => {});
    this.activeRun = undefined;
    this.starting = false;
    this.early = [];
    this.set({ messages: [], busy: false });
    await this.settings.update({ session: undefined });
  }

  private handle(event: ChatEvent): void {
    if (this.starting && this.activeRun === undefined) {
      this.early.push(event);
      return;
    }
    if (event.run !== this.activeRun) return; // an old run, e.g. one stopped by New chat
    if (event.kind === "end") return this.finish(event);
    this.parseLine(event.line);
  }

  private finish(event: Extract<ChatEvent, { kind: "end" }>): void {
    this.activeRun = undefined;
    if (event.stopped) this.note("Stopped.");
    else if (event.code !== 0 && !this.gotResult) {
      this.note(`Claude Code stopped with an error${event.error ? `: ${event.error}` : ` (exit code ${event.code})`}`);
    }
    this.set({ ...this.state, busy: false });
  }

  /** One line of Claude Code's `stream-json` output. */
  private parseLine(line: string): void {
    let data: Record<string, any>;
    try {
      data = JSON.parse(line);
    } catch {
      return; // not JSON: nothing for the chat
    }
    if (data.type === "system" && data.subtype === "init") return this.remember(data.session_id);
    if (data.type === "stream_event") return this.parseStreamEvent(data.event ?? {});
    if (data.type === "assistant" || data.type === "user") return this.parseToolDetails(data.message?.content);
    if (data.type === "result") {
      this.gotResult = true;
      if (data.is_error) {
        this.note(`Something went wrong: ${data.result ?? "no details"}`);
        void this.settings.update({ session: undefined }).catch(() => {}); // a broken conversation is not continued
        return;
      }
      this.remember(data.session_id);
      if (!this.gotText && data.result) this.appendAgent(String(data.result));
    }
  }

  private parseStreamEvent(event: Record<string, any>): void {
    if (event.type === "message_start") this.currentAgent = undefined;
    else if (event.type === "content_block_start" && event.content_block?.type === "tool_use") {
      this.currentAgent = undefined;
      const name = toolName(String(event.content_block.name));
      const id = this.add("tool", `Used ${name}`);
      this.setTool(id, { name });
      this.toolNotes.set(String(event.content_block.id), id);
    } else if (event.type === "content_block_delta" && event.delta?.type === "text_delta") {
      this.appendAgent(String(event.delta.text));
    }
  }

  /** The complete tool call (what it was given) and its result arrive in whole messages after the stream. */
  private parseToolDetails(content: unknown): void {
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (block?.type === "tool_use") {
        const noteId = this.toolNotes.get(String(block.id));
        if (noteId) this.setTool(noteId, { name: toolName(String(block.name)), input: block.input ?? {} });
        this.addDetails(String(block.id), `Input:\n${JSON.stringify(block.input ?? {}, null, 2)}`);
      } else if (block?.type === "tool_result") {
        const text = Array.isArray(block.content) ? block.content.map((part: { text?: string }) => part.text ?? "").join("\n") : String(block.content ?? "");
        this.addDetails(String(block.tool_use_id), `${block.is_error ? "Error" : "Result"}:\n${text}`);
      }
    }
  }

  private addDetails(toolUseId: string, text: string): void {
    const noteId = this.toolNotes.get(toolUseId);
    if (!noteId) return;
    this.set({
      ...this.state,
      messages: this.state.messages.map((message) => (message.id === noteId ? { ...message, details: message.details ? `${message.details}\n\n${text}` : text } : message)),
    });
  }

  private appendAgent(text: string): void {
    this.gotText = true;
    if (this.currentAgent === undefined) {
      this.currentAgent = this.newId();
      this.set({ ...this.state, messages: [...this.state.messages, { id: this.currentAgent, role: "agent", text }] });
      return;
    }
    const id = this.currentAgent;
    this.set({ ...this.state, messages: this.state.messages.map((message) => (message.id === id ? { ...message, text: message.text + text } : message)) });
  }

  /** Adds a small line to the chat, e.g. what an undo kept. Gives its id. */
  note(text: string): string {
    return this.add("note", text);
  }

  private setTool(messageId: string, tool: { name: string; input?: unknown }): void {
    this.set({ ...this.state, messages: this.state.messages.map((message) => (message.id === messageId ? { ...message, tool } : message)) });
  }

  /** Adds a note or tool line and gives its id. */
  private add(role: "note" | "tool", text: string): string {
    this.currentAgent = undefined;
    const id = this.newId();
    this.set({ ...this.state, messages: [...this.state.messages, { id, role, text }] });
    return id;
  }

  private remember(session: unknown): void {
    if (typeof session === "string" && session !== this.settings.get().session) {
      void this.settings.update({ session }).catch(() => {});
    }
  }

  private newId(): string {
    return String(this.nextId++);
  }

  private set(state: ChatState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
