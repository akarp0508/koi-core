import { Button, Checkbox, CopyField } from "koi-ui";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { AgentServer, agentServerSettings } from "../core/agent-server.js";
import { ChatSession, chatSettings } from "../core/chat.js";
import type { ApprovalQueue } from "../core/approvals.js";
import { SingleValue } from "../core/single-value.js";
import type { ToolBox } from "../core/tools.js";
import { describeKept, describeStep, timeAgo, type UndoLog, type UndoStep } from "../core/undo-log.js";
import type { VaultPlatform } from "../core/vault-setup.js";

/** What Claude Code is told in the in-app chat. */
export function chatInstructions(appName: string, about: string | undefined): string {
  const intro = `You work inside the app "${appName}", for its user. Use the app's tools to read or change their data, and keep answers short.`;
  return about ? `${intro}\n\nAbout the app: ${about}` : intro;
}

const AgentServerContext = createContext<{ server: AgentServer; approvals?: ApprovalQueue; chat?: ChatSession; undo?: UndoLog } | undefined>(undefined);

/** The steps of an undo log, newest first, re-rendering when they change. */
export function useUndoSteps(undo: UndoLog | undefined): UndoStep[] {
  return useSyncExternalStore(
    (listener) => undo?.subscribe(listener) ?? (() => {}),
    () => undo?.getSnapshot() ?? NO_STEPS,
  );
}
const NO_STEPS: UndoStep[] = [];

/** What AI agents changed on this device, for the chat's Undo buttons. Undefined where there is no agent server. */
export function useAgentUndo(): UndoLog | undefined {
  return useContext(AgentServerContext)?.undo;
}

/**
 * Runs the agent server for an app that offers tools, on platforms that have one. Put it inside the
 * app's data (it needs the tools). It starts the server if this device has it switched on, and stops
 * it when the app closes. The settings popup then shows its section.
 */
export function AgentServerProvider({ platform, tools, approvals, undo, appName, about, chat: withChat, children }: { platform: VaultPlatform; tools: ToolBox; approvals?: ApprovalQueue; undo?: UndoLog; appName: string; about?: string; chat: boolean; children: ReactNode }) {
  const [running, setRunning] = useState<{ server: AgentServer; chat?: ChatSession }>();

  useEffect(() => {
    const api = platform.agentServer;
    if (!api) return;
    let current = true;
    let created: AgentServer | undefined;
    let chat: ChatSession | undefined;
    (async () => {
      const files = await platform.configFileSystem();
      const settings = await SingleValue.open(files, agentServerSettings, "ai.json");
      if (!current) return;
      created = new AgentServer(api, tools, settings, undefined, about);
      if (withChat && platform.chat) {
        const saved = await SingleValue.open(files, chatSettings, "chat.json");
        if (!current) return;
        chat = new ChatSession(platform.chat, saved, created, chatInstructions(appName, about));
        await chat.start();
        if (!current) return chat.dispose();
      }
      setRunning({ server: created, chat });
      await created.start();
    })().catch(() => {}); // settings that can't be read leave the server off
    return () => {
      current = false;
      chat?.dispose();
      void created?.shutdown();
      setRunning(undefined);
    };
  }, [platform, tools, appName, about, withChat]);

  if (!running) return <>{children}</>;
  return <AgentServerContext.Provider value={{ ...running, approvals, undo }}>{children}</AgentServerContext.Provider>;
}

const groupStyle: CSSProperties = { display: "grid", gap: "var(--space-3)" };
const groupTitleStyle: CSSProperties = { fontSize: "var(--font-m)", margin: "0 0 var(--space-1)" };
const errorStyle: CSSProperties = { color: "var(--danger)" };

/** The in-app chat, or undefined where there is none (a phone, an app without tools, `chat: false`). */
export function useChatSession(): ChatSession | undefined {
  return useContext(AgentServerContext)?.chat;
}

/** The settings group for agents, or nothing where there is no server. */
export function useAgentServerSection(appName: string): ReactNode {
  const context = useContext(AgentServerContext);
  if (!context) return null;
  return <AgentServerSection appName={appName} server={context.server} approvals={context.approvals} undo={context.undo} />;
}

function AgentServerSection({ appName, server, approvals, undo }: { appName: string; server: AgentServer; approvals?: ApprovalQueue; undo?: UndoLog }) {
  const state = useSyncExternalStore(
    (listener) => server.subscribe(listener),
    () => server.getSnapshot(),
  );
  const [remembered, setRemembered] = useState(false);
  const allAllowed = useSyncExternalStore(
    (listener) => approvals?.subscribe(listener) ?? (() => {}),
    () => approvals?.isAllowingAll() ?? false,
  );
  const allForGood = useSyncExternalStore(
    (listener) => approvals?.subscribe(listener) ?? (() => {}),
    () => approvals?.isAllowingAllForGood() ?? false,
  );
  const on = state.status === "running" || state.status === "starting";
  const address = state.status === "running" ? `http://127.0.0.1:${state.port}/mcp` : "";
  const command =
    state.status === "running"
      ? `claude mcp add --transport http ${appName.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")} ${address} --header "Authorization: Bearer ${state.token}"`
      : "";

  return (
    <section style={groupStyle} aria-label="AI">
      <h3 style={groupTitleStyle}>AI</h3>
      <Checkbox
        label="Let AI agents use this app's tools"
        hint="Only on this device, only while the app is open. Changes ask for your approval. The in-app chat switches this on for itself."
        checked={on}
        onChange={(event) => void (event.target.checked ? server.enable() : server.disable())}
      />
      {state.status === "error" && <div role="alert" style={errorStyle}>{state.message}</div>}
      {allAllowed && (
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
          <span>{allForGood ? "All tools are allowed on this device, without asking." : "All tools are allowed until you close the app."}</span>
          <Button size="small" onClick={() => approvals?.stopAllowingAll()}>Ask again</Button>
        </div>
      )}
      {undo && <RecentChanges undo={undo} />}
      {state.status === "running" && (
        <>
          <CopyField label="Address" value={address} />
          <CopyField label="Token" value={state.token} hint="Agents send it as a Bearer token. Keep it private." />
          <CopyField label="Claude Code command" value={command} />
          <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
            <Button size="small" onClick={() => void server.regenerateToken()}>New token</Button>
            {approvals && (
              <Button
                size="small"
                onClick={() => {
                  approvals.reset();
                  setRemembered(true);
                }}
              >
                {remembered ? "Approvals forgotten" : "Forget remembered approvals"}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

const changeRowStyle: CSSProperties = { display: "flex", alignItems: "baseline", gap: "var(--space-2)", flexWrap: "wrap" };
const mutedStyle: CSSProperties = { color: "var(--muted)", fontSize: "var(--font-s)" };

/** The changes AI agents made on this device since the app started, newest first, each with Undo. */
function RecentChanges({ undo }: { undo: UndoLog }) {
  const steps = useUndoSteps(undo);
  const [message, setMessage] = useState<string>();
  if (steps.length === 0 && !message) return null;
  const run = async (undoing: Promise<{ undone: number; kept: string[] }>) => setMessage(describeKept(await undoing) ?? "Undone.");
  const now = Date.now();
  return (
    <div style={{ display: "grid", gap: "var(--space-2)" }} aria-label="Recent AI changes">
      <span>Recent AI changes</span>
      {steps.map((step, index) => (
        <div key={step.id} style={changeRowStyle}>
          <span>{describeStep(step)}</span>
          <span style={mutedStyle}>{timeAgo(step.at, now)}</span>
          <Button size="small" variant="link" onClick={() => void run(undo.undo(step.id))}>Undo</Button>
          {/* Older rows can also undo everything since, newest first. */}
          {index > 0 && <Button size="small" variant="link" onClick={() => void run(undo.undoSince(step.id))}>Undo all since</Button>}
        </div>
      ))}
      {message && <span style={mutedStyle} role="status">{message}</span>}
    </div>
  );
}
