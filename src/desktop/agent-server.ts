import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { AgentServerApi } from "../core/agent-server.js";

interface McpCall {
  id: number;
  name: string;
  arguments?: unknown;
}

/** The agent server in the app's Tauri part (its `mcp_*` commands and `mcp-call` events). Only for apps that pass `tools`. */
export const desktopAgentServer: AgentServerApi = {
  start: (port, token, about) => invoke("mcp_start", { port, token, about }),
  stop: () => invoke("mcp_stop"),
  register: (tools) => invoke("mcp_register", { tools }),
  onCall: (handler) =>
    listen<McpCall>("mcp-call", async ({ payload }) => {
      const result = await handler({ name: payload.name, arguments: payload.arguments ?? {} });
      await invoke("mcp_result", { id: payload.id, result });
    }),
};
