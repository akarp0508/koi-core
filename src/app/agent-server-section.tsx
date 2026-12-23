import { Button, Checkbox, CopyField } from "koi-ui";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { AgentServer, agentServerSettings } from "../core/agent-server.js";
import type { ApprovalQueue } from "../core/approvals.js";
import { SingleValue } from "../core/single-value.js";
import type { ToolBox } from "../core/tools.js";
import type { VaultPlatform } from "../core/vault-setup.js";

const AgentServerContext = createContext<{ server: AgentServer; approvals?: ApprovalQueue } | undefined>(undefined);

/**
 * Runs the agent server for an app that offers tools, on platforms that have one. Put it inside the
 * app's data (it needs the tools). It starts the server if this device has it switched on, and stops
 * it when the app closes. The settings popup then shows its section.
 */
export function AgentServerProvider({ platform, tools, approvals, children }: { platform: VaultPlatform; tools: ToolBox; approvals?: ApprovalQueue; children: ReactNode }) {
  const [server, setServer] = useState<AgentServer>();

  useEffect(() => {
    const api = platform.agentServer;
    if (!api) return;
    let current = true;
    let created: AgentServer | undefined;
    (async () => {
      const settings = await SingleValue.open(await platform.configFileSystem(), agentServerSettings, "ai.json");
      if (!current) return;
      created = new AgentServer(api, tools, settings);
      setServer(created);
      await created.start();
    })().catch(() => {}); // settings that can't be read leave the server off
    return () => {
      current = false;
      void created?.shutdown();
      setServer(undefined);
    };
  }, [platform, tools]);

  if (!server) return <>{children}</>;
  return <AgentServerContext.Provider value={{ server, approvals }}>{children}</AgentServerContext.Provider>;
}

const groupStyle: CSSProperties = { display: "grid", gap: "var(--space-3)" };
const groupTitleStyle: CSSProperties = { fontSize: "var(--font-m)", margin: "0 0 var(--space-1)" };
const errorStyle: CSSProperties = { color: "var(--danger)" };

/** The settings group for agents, or nothing where there is no server. */
export function useAgentServerSection(appName: string): ReactNode {
  const context = useContext(AgentServerContext);
  if (!context) return null;
  return <AgentServerSection appName={appName} server={context.server} approvals={context.approvals} />;
}

function AgentServerSection({ appName, server, approvals }: { appName: string; server: AgentServer; approvals?: ApprovalQueue }) {
  const state = useSyncExternalStore(
    (listener) => server.subscribe(listener),
    () => server.getSnapshot(),
  );
  const [remembered, setRemembered] = useState(false);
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
        hint="Only on this device, only while the app is open. Changes ask for your approval."
        checked={on}
        onChange={(event) => void (event.target.checked ? server.enable() : server.disable())}
      />
      {state.status === "error" && <div role="alert" style={errorStyle}>{state.message}</div>}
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
