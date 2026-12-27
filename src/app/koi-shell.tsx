import { AppShell, Button, Chat, ConfirmDialog, Drawer, Field, Select, Tabs, ThemePicker, type Tab } from "koi-ui";
import { LANGUAGES } from "../core/languages.js";
import { LanguageContext, type LanguageSettings } from "./use-language-settings.js";
import { createContext, isValidElement, useContext, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useAgentServerSection, useAgentUndo, useChatSession, useUndoSteps } from "./agent-server-section.js";
import { describeKept, describeStep, undoStepsOfLines } from "../core/undo-log.js";
import type { ChatSession } from "../core/chat.js";
import type { ApprovalChoice, ApprovalQueue } from "../core/approvals.js";

/** What the shell's standard settings need from the app around it. */
export interface ShellContextValue {
  appName: string;
  theme: { theme: string; themes: string[]; setTheme(theme: string): void };
  /** Readable name of the vault folder. */
  folder: string;
  deviceId: string;
  /** Opens the picker to switch to another vault folder. */
  changeFolder(): void;
  /** Where tool calls wait for the user's approval; the shell shows them one by one. */
  approvals?: ApprovalQueue;
}

export const ShellContext = createContext<ShellContextValue | undefined>(undefined);

/** One tab of the app's own settings in the settings popup. */
export interface SettingsTab {
  label: string;
  content: ReactNode;
}

export interface KoiShellProps {
  /** NavItem (and NavGroup) elements from koi-ui. */
  nav: ReactNode;
  /**
   * The app's own settings, as tabs of the settings popup before koi-core's General (and AI) tabs:
   * `[{ label: "Prices", content: <PriceSettings /> }, ...]`, or one node for a single tab named after the app.
   */
  settings?: ReactNode | SettingsTab[];
  /** How navigation looks on a phone: a bottom bar (default) or a drawer. */
  phoneNav?: "bar" | "drawer";
  children: ReactNode;
}

/** Asks the user to approve the oldest waiting tool call (an agent wants to change something). */
function ApprovalDialog({ queue }: { queue: ApprovalQueue }) {
  const pending = useSyncExternalStore(
    (listener) => queue.subscribe(listener),
    () => queue.getSnapshot(),
  );
  const request = pending[0];
  if (!request) return null;
  return (
    <ConfirmDialog<ApprovalChoice>
      key={request.id}
      open
      title="An agent wants to make a change"
      summary={request.summary ?? `Run ${request.tool}`}
      details={`Tool: ${request.tool} · Input: ${JSON.stringify(request.input)}`}
      choice={{
        label: "Ask again",
        defaultValue: "every",
        options: [
          { value: "every", label: "Every time" },
          { value: "session", label: "This tool, until I close the app" },
          { value: "all", label: "All tools, until I close the app", hint: "Includes deleting things" },
          { value: "always", label: "This tool, never ask (this device)" },
          { value: "all-always", label: "All tools, never ask (this device)", hint: "Includes deleting things" },
        ],
      }}
      onConfirm={(choice) => queue.answer(request.id, true, choice)}
      onReject={() => queue.answer(request.id, false)}
    />
  );
}

/** The chat panel: Claude Code answering with the app's tools, one message at a time. */
function ChatPanel({ session, open, onClose }: { session: ChatSession; open: boolean; onClose: () => void }) {
  const state = useSyncExternalStore(
    (listener) => session.subscribe(listener),
    () => session.getSnapshot(),
  );
  const undo = useAgentUndo();
  const steps = useUndoSteps(undo);
  // A tool line that changed data gets Undo, until that step is undone.
  const stepOf = undoStepsOfLines(state.messages, steps);
  const messages = state.messages.map((message) => {
    const step = stepOf.get(message.id);
    if (!step || !undo) return message;
    const action = { label: "Undo", onClick: () => void undo.undo(step.id).then((result) => session.note(describeKept(result) ?? `Undone: ${describeStep(step)}`)) };
    return { ...message, action };
  });
  return (
    <Drawer open={open} title="Chat" onClose={onClose}>
      <Chat
        messages={messages}
        busy={state.busy}
        onSend={(text) => void session.send(text)}
        onNewChat={() => void session.newChat()}
        empty="Ask about your data, or ask for a change. Changes need your approval."
      />
    </Drawer>
  );
}

const groupStyle: CSSProperties = { display: "grid", gap: "var(--space-3)" };
const labelStyle: CSSProperties = { color: "var(--muted)", fontSize: "var(--font-s)" };
const valueStyle: CSSProperties = { fontFamily: "var(--font-mono)", wordBreak: "break-all" };

/** The two language settings: for every koi app, and this app's own override. */
function LanguageSettingsFields() {
  const settings = useContext(LanguageContext);
  if (!settings) return null;
  const wanted = settings.override || settings.allApps;
  const options = Object.entries(LANGUAGES).map(([code, name]) => <option key={code} value={code}>{name}</option>);
  return (
    <>
      <Field label="Language (all koi apps)">
        <Select value={settings.allApps} onChange={(event) => settings.setAllApps(event.target.value)}>{options}</Select>
      </Field>
      <Field label="This app's language" hint={missingNote(settings, wanted)}>
        <Select value={settings.override} onChange={(event) => settings.setOverride(event.target.value)}>
          <option value="">Same as all apps</option>
          {options}
        </Select>
      </Field>
    </>
  );
}

/** Says when the app has no texts in the chosen language, so it shows English. */
function missingNote(settings: LanguageSettings, wanted: string): string | undefined {
  if (settings.language === wanted) return undefined;
  const name = LANGUAGES[wanted as keyof typeof LANGUAGES] ?? wanted;
  return `This app isn't in ${name} yet, so it shows English.`;
}

/** The settings every app gets: theme, the vault folder (and switching it) and this device's name. */
function StandardSettings({ context }: { context: ShellContextValue }) {
  return (
    <section style={groupStyle} aria-label="General">
      <ThemePicker theme={context.theme.theme} themes={context.theme.themes} onChange={context.theme.setTheme} />
      <LanguageSettingsFields />
      <div>
        <div style={labelStyle}>Vault folder</div>
        <div style={valueStyle}>{context.folder}</div>
        <Button size="small" onClick={context.changeFolder} style={{ marginTop: "var(--space-2)" }}>Change folder…</Button>
      </div>
      <div>
        <div style={labelStyle}>This device</div>
        <div style={valueStyle}>{context.deviceId}</div>
      </div>
    </section>
  );
}

/** Whether `settings` is a list of tabs rather than one node (which could itself be a list of elements). */
function isTabList(settings: ReactNode | SettingsTab[]): settings is SettingsTab[] {
  return Array.isArray(settings) && settings.length > 0 && settings.every((item) => typeof item === "object" && item !== null && !isValidElement(item) && "content" in item);
}

/**
 * The settings popup: the app's own tabs, then General, then AI (for apps with tools). A single tab is shown
 * without the row of tabs. It opens on the first tab every time.
 */
function SettingsTabs({ context, own }: { context: ShellContextValue; own: ReactNode | SettingsTab[] }) {
  const ai = useAgentServerSection(context.appName);
  const appTabs: SettingsTab[] = own === undefined || own === null || own === false ? [] : isTabList(own) ? own : [{ label: context.appName, content: own }];
  const tabs: Tab[] = [
    ...appTabs.map((tab, index) => ({ id: `app-${index}`, label: tab.label, content: tab.content })),
    { id: "general", label: "General", content: <StandardSettings context={context} /> },
    ...(ai ? [{ id: "ai", label: "AI", content: ai }] : []),
  ];
  const [chosen, setChosen] = useState(tabs[0].id);
  // The popup's dialog stays mounted while closed, so go back to the first tab whenever it closes.
  const ref = useRef<HTMLDivElement>(null);
  const first = tabs[0].id;
  useEffect(() => {
    const dialog = ref.current?.closest("dialog");
    const reset = () => setChosen(first);
    dialog?.addEventListener("close", reset);
    return () => dialog?.removeEventListener("close", reset);
  }, [first]);
  return <div ref={ref}>{tabs.length === 1 ? tabs[0].content : <Tabs label="Settings" tabs={tabs} value={chosen} onChange={setChosen} />}</div>;
}

/**
 * koi-ui's AppShell for a koi-core app: the app's name, its navigation and screens, and a settings
 * popup with the app's own settings plus the standard ones. Use it inside `<KoiApp>`.
 */
export function KoiShell({ nav, settings, phoneNav, children }: KoiShellProps) {
  const context = useContext(ShellContext);
  if (!context) throw new Error("KoiShell must be used inside <KoiApp> from koi-core/app");
  const chat = useChatSession();
  const [chatOpen, setChatOpen] = useState(false);
  const openChat = () => {
    setChatOpen(true);
    void chat?.prepare(); // switches the agent server on if it is off
  };
  return (
    <AppShell
      sidebarActions={
        chat && (
          <button onClick={openChat}>
            <span aria-hidden="true">✦</span> Chat
          </button>
        )
      }
      name={context.appName}
      nav={nav}
      phoneNav={phoneNav}
      settings={<SettingsTabs context={context} own={settings} />}
    >
      {children}
      {chat && <ChatPanel session={chat} open={chatOpen} onClose={() => setChatOpen(false)} />}
      {context.approvals && <ApprovalDialog queue={context.approvals} />}
    </AppShell>
  );
}
