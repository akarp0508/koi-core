import { AppShell, Button, ConfirmDialog, ThemePicker } from "koi-ui";
import { createContext, useContext, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { useAgentServerSection } from "./agent-server-section.js";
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

export interface KoiShellProps {
  /** NavItem (and NavGroup) elements from koi-ui. */
  nav: ReactNode;
  /** The app's own settings: their own group in the settings popup, above the standard ones. */
  settings?: ReactNode;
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
          { value: "session", label: "Not until I close the app" },
          { value: "always", label: "Never (this device)" },
        ],
      }}
      onConfirm={(choice) => queue.answer(request.id, true, choice)}
      onReject={() => queue.answer(request.id, false)}
    />
  );
}

const groupStyle: CSSProperties = { display: "grid", gap: "var(--space-3)" };
const groupTitleStyle: CSSProperties = { fontSize: "var(--font-m)", margin: "0 0 var(--space-1)" };
const dividerStyle: CSSProperties = { border: 0, borderTop: "var(--border-width) solid var(--border)", margin: "var(--space-4) 0" };
const labelStyle: CSSProperties = { color: "var(--muted)", fontSize: "var(--font-s)" };
const valueStyle: CSSProperties = { fontFamily: "var(--font-mono)", wordBreak: "break-all" };

/** The settings every app gets: theme, the vault folder (and switching it) and this device's name. */
function StandardSettings({ context }: { context: ShellContextValue }) {
  return (
    <section style={groupStyle} aria-label="General">
      <h3 style={groupTitleStyle}>General</h3>
      <ThemePicker theme={context.theme.theme} themes={context.theme.themes} onChange={context.theme.setTheme} />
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

/** The settings popup: the app's own group (if it has settings), then the standard group. */
function SettingsGroups({ context, own }: { context: ShellContextValue; own: ReactNode }) {
  const ai = useAgentServerSection(context.appName);
  return (
    <>
      {own && (
        <>
          <section style={groupStyle} aria-label={context.appName}>
            <h3 style={groupTitleStyle}>{context.appName}</h3>
            {own}
          </section>
          <hr style={dividerStyle} />
        </>
      )}
      {ai && (
        <>
          {ai}
          <hr style={dividerStyle} />
        </>
      )}
      <StandardSettings context={context} />
    </>
  );
}

/**
 * koi-ui's AppShell for a koi-core app: the app's name, its navigation and screens, and a settings
 * popup with the app's own settings plus the standard ones. Use it inside `<KoiApp>`.
 */
export function KoiShell({ nav, settings, phoneNav, children }: KoiShellProps) {
  const context = useContext(ShellContext);
  if (!context) throw new Error("KoiShell must be used inside <KoiApp> from koi-core/app");
  return (
    <AppShell
      name={context.appName}
      nav={nav}
      phoneNav={phoneNav}
      settings={<SettingsGroups context={context} own={settings} />}
    >
      {children}
      {context.approvals && <ApprovalDialog queue={context.approvals} />}
    </AppShell>
  );
}
