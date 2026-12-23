import type { Tool, ToolBox, ToolResult } from "./tools.js";

/**
 * How long an approval lasts: just this call ("every"), this tool until the app closes ("session"), this
 * tool for good on this device ("always"), or every tool until the app closes ("all").
 */
export type ApprovalChoice = "every" | "session" | "always" | "all";

/** A tool call waiting for the user's answer. */
export interface ApprovalRequest {
  id: number;
  tool: string;
  /** One sentence for the dialog, if the tool has one. */
  summary: string | undefined;
  input: unknown;
}

export type ApprovalAnswer = { approved: true } | { approved: false; reason: "rejected" | "no answer" | "closed" };

export interface ApprovalQueueOptions {
  /** How long a request waits for an answer. Default 5 minutes. */
  timeoutMs?: number;
  /** Tool names approved "for good" earlier on this device. */
  always?: string[];
  /** Called with the new list whenever the "for good" names change, so the app can save them. */
  onAlwaysChange?: (names: string[]) => void;
}

/**
 * Tool calls that ask first wait here until the user answers. Requests are answered one at a time, oldest
 * first (`getSnapshot()[0]` is the one to show). An approved tool can be remembered until the app closes
 * ("session", kept in memory) or for good (kept by the app through `onAlwaysChange`).
 */
export class ApprovalQueue {
  private timeoutMs: number;
  private always: Set<string>;
  private session = new Set<string>();
  // Every tool is approved, until the app closes (never saved).
  private allowAll = false;
  private onAlwaysChange: ((names: string[]) => void) | undefined;
  private waiting = new Map<number, { request: ApprovalRequest; settle: (answer: ApprovalAnswer) => void; timer: ReturnType<typeof setTimeout> }>();
  // Replaced (never changed in place) when something changes: React compares it by identity.
  private snapshot: ApprovalRequest[] = [];
  private listeners = new Set<() => void>();
  private nextId = 1;

  constructor(options: ApprovalQueueOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 5 * 60 * 1000;
    this.always = new Set(options.always);
    this.onAlwaysChange = options.onAlwaysChange;
  }

  /** Waits for the user to approve the call. Approved at once if the tool was remembered. */
  request(tool: string, input: unknown, summary: string | undefined): Promise<ApprovalAnswer> {
    if (this.allowAll || this.isRemembered(tool)) return Promise.resolve({ approved: true });
    return new Promise((resolve) => {
      const request: ApprovalRequest = { id: this.nextId++, tool, summary, input };
      const settle = (answer: ApprovalAnswer) => {
        clearTimeout(entry.timer);
        this.waiting.delete(request.id);
        this.publish();
        resolve(answer);
      };
      const entry = { request, settle, timer: setTimeout(() => settle({ approved: false, reason: "no answer" }), this.timeoutMs) };
      this.waiting.set(request.id, entry);
      this.publish();
    });
  }

  /** Answers a waiting request. Approving can remember the tool, which also approves its other waiting requests. */
  answer(id: number, approved: boolean, choice: ApprovalChoice = "every"): void {
    const entry = this.waiting.get(id);
    if (!entry) return;
    if (!approved) return entry.settle({ approved: false, reason: "rejected" });

    const tool = entry.request.tool;
    if (choice === "all") {
      this.allowAll = true;
      entry.settle({ approved: true });
      for (const other of [...this.waiting.values()]) other.settle({ approved: true });
      this.publish(); // the settings show that everything is allowed
      return;
    }
    if (choice === "session") this.session.add(tool);
    if (choice === "always" && !this.always.has(tool)) {
      this.always.add(tool);
      this.onAlwaysChange?.([...this.always]);
    }
    entry.settle({ approved: true });
    if (choice !== "every") {
      for (const other of [...this.waiting.values()]) if (other.request.tool === tool) other.settle({ approved: true });
    }
  }

  /** Fails every waiting request, e.g. when the app closes. */
  cancelAll(reason: "closed" = "closed"): void {
    for (const entry of [...this.waiting.values()]) entry.settle({ approved: false, reason });
  }

  /** Forgets everything remembered, for this session and for good, and stops allowing all tools. */
  reset(): void {
    this.session.clear();
    this.stopAllowingAll();
    if (this.always.size > 0) {
      this.always.clear();
      this.onAlwaysChange?.([]);
    }
  }

  /** Stops approving every tool; tools remembered one by one stay remembered. */
  stopAllowingAll(): void {
    if (!this.allowAll) return;
    this.allowAll = false;
    this.publish();
  }

  /** Whether every tool is approved until the app closes ("All tools" was chosen). */
  isAllowingAll(): boolean {
    return this.allowAll;
  }

  /** The tool names approved for good. */
  rememberedAlways(): string[] {
    return [...this.always];
  }

  /** The waiting requests, oldest first. Same array until something changes. */
  getSnapshot(): ApprovalRequest[] {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private isRemembered(tool: string): boolean {
    return this.session.has(tool) || this.always.has(tool);
  }

  private publish(): void {
    this.snapshot = [...this.waiting.values()].map((entry) => entry.request);
    for (const listener of this.listeners) listener();
  }
}

const REFUSALS: Record<"rejected" | "no answer" | "closed", string> = {
  rejected: "The user rejected this. Nothing was changed.",
  "no answer": "The user did not answer in time. Nothing was changed.",
  closed: "The app was closed before the user answered. Nothing was changed.",
};

/**
 * The same tools, but a tool that asks waits for the user's approval first. An invalid input is
 * answered at once, without bothering the user.
 */
export function guardTools(box: ToolBox, queue: ApprovalQueue): ToolBox {
  const guarded = async (tool: Tool, input: unknown): Promise<ToolResult> => {
    if (tool.approval === "never") return tool.call(input);
    const problem = tool.validate(input);
    if (problem) return { ok: false, error: problem };
    const answer = await queue.request(tool.name, input, await tool.summary(input));
    return answer.approved ? tool.call(input) : { ok: false, error: REFUSALS[answer.reason] };
  };
  const tools = box.tools.map((tool) => ({ ...tool, call: (input: unknown) => guarded(tool, input) }));
  return {
    tools,
    call: async (name, input) => {
      const tool = tools.find((candidate) => candidate.name === name);
      return tool ? tool.call(input) : box.call(name, input);
    },
    summary: box.summary,
    run: box.run, // the app's own screens: the user is the one acting, so no approval
  };
}
