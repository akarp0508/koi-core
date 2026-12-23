import { z } from "zod";
import type { SingleValue } from "./single-value.js";
import type { ToolBox } from "./tools.js";

/** The server in the app's Tauri part, as the page sees it (desktop only). */
export interface AgentServerApi {
  /** Starts listening on localhost. `about` is handed to every agent that connects. Rejects with the reason if the port is taken. */
  start(port: number, token: string, about?: string): Promise<void>;
  stop(): Promise<void>;
  /** Replaces the tool list agents see. */
  register(tools: { name: string; description: string; inputSchema: Record<string, unknown> }[]): Promise<void>;
  /** Calls `handler` for every tool call an agent makes; it answers with the result. Gives a function that stops listening. */
  onCall(handler: (call: { name: string; arguments: unknown }) => Promise<{ ok: true; text: string } | { ok: false; error: string }>): Promise<() => void>;
}

/** The device's AI settings, saved in its own config folder (never in the vault, never synced). */
export const agentServerSettings = z.object({
  enabled: z.boolean().default(false),
  /** Picked at random the first time and kept, so agents can be set up once. */
  port: z.number().int().optional(),
  /** Created the first time the server is switched on. */
  token: z.string().optional(),
});
export type AgentServerSettings = z.infer<typeof agentServerSettings>;

export type AgentServerState =
  | { status: "off" }
  | { status: "starting" }
  | { status: "running"; port: number; token: string }
  | { status: "error"; message: string };

const FIRST_PORT = 47000;
const PORT_COUNT = 2000;
const PORT_TRIES = 5;

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function randomPort(): number {
  return FIRST_PORT + Math.floor(Math.random() * PORT_COUNT);
}

/**
 * Switches the agent server on and off and keeps it in step with the settings. The page owns the
 * settings; the Rust part only listens. Use `getSnapshot`/`subscribe` to show the state.
 */
export class AgentServer {
  private state: AgentServerState = { status: "off" };
  private listeners = new Set<() => void>();
  private stopListening: (() => void) | undefined;
  // Switching on, off and the token change one at a time.
  private turn: Promise<unknown> = Promise.resolve();

  constructor(
    private api: AgentServerApi,
    private tools: ToolBox,
    private settings: SingleValue<AgentServerSettings>,
    private randomPortFn: () => number = randomPort,
    /** What the app is, for agents (the `about` option of createKoiApp). */
    private about?: string,
  ) {}

  /** Starts the server if the saved settings say it is on. Call once when the app starts. */
  start(): Promise<void> {
    return this.queue(async () => {
      if (this.settings.get().enabled) await this.run();
    });
  }

  enable(): Promise<void> {
    return this.queue(async () => {
      await this.settings.update({ enabled: true });
      await this.run();
    });
  }

  disable(): Promise<void> {
    return this.queue(async () => {
      await this.settings.update({ enabled: false });
      await this.halt();
    });
  }

  /** A new token: agents with the old one are refused until they are set up again. */
  regenerateToken(): Promise<void> {
    return this.queue(async () => {
      await this.settings.update({ token: randomToken() });
      if (this.settings.get().enabled) await this.run();
    });
  }

  /** Stops listening without changing the settings, e.g. when the app closes. */
  shutdown(): Promise<void> {
    return this.queue(() => this.halt());
  }

  /**
   * Gives the address of the running server, switching it on first if it is off (the in-app chat needs
   * it). `switchedOn` says whether this call had to switch it on.
   */
  async ensureRunning(): Promise<{ port: number; token: string; switchedOn: boolean }> {
    const switchedOn = this.state.status !== "running";
    if (switchedOn) await this.enable();
    const state = this.state;
    if (state.status !== "running") {
      throw new Error(state.status === "error" ? state.message : "The agent server is not running");
    }
    return { port: state.port, token: state.token, switchedOn };
  }

  getSnapshot(): AgentServerState {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private queue(work: () => Promise<void>): Promise<void> {
    const next = this.turn.then(work, work);
    this.turn = next.catch(() => {});
    return next;
  }

  private set(state: AgentServerState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }

  private async halt(): Promise<void> {
    this.stopListening?.();
    this.stopListening = undefined;
    await this.api.stop().catch(() => {});
    this.set({ status: "off" });
  }

  /** (Re)starts with the saved token and port; a taken port is replaced by another random one. */
  private async run(): Promise<void> {
    this.set({ status: "starting" });
    try {
      await this.halt();
      this.set({ status: "starting" });
      let { port, token } = this.settings.get();
      if (!token) token = randomToken();
      let failure = "no free port";
      for (let attempt = 0; attempt < PORT_TRIES; attempt++) {
        const candidate = port ?? this.randomPortFn();
        try {
          await this.api.start(candidate, token, this.about);
          port = candidate;
          failure = "";
          break;
        } catch (error) {
          failure = String(error);
          port = undefined; // the saved port is taken: try another
        }
      }
      if (failure || port === undefined) throw new Error(`Could not start the agent server: ${failure}`);
      await this.settings.update({ port, token });
      await this.api.register(
        this.tools.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
      );
      this.stopListening = await this.api.onCall((call) => this.tools.call(call.name, call.arguments));
      this.set({ status: "running", port, token });
    } catch (error) {
      await this.api.stop().catch(() => {});
      this.set({ status: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }
}
