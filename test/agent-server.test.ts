import { describe, expect, test, vi } from "vitest";
import {
  AgentServer, InMemoryFileSystem, SingleValue, agentServerSettings,
  type AgentServerApi, type ToolBox,
} from "../src/internals";

function fakeApi(takenPorts: number[] = []) {
  let handler: Parameters<AgentServerApi["onCall"]>[0] | undefined;
  const api = {
    started: [] as { port: number; token: string }[],
    registered: [] as string[][],
    stops: 0,
    listening: false,
    start: vi.fn(async (port: number, token: string, _about?: string) => {
      if (takenPorts.includes(port)) throw new Error("address in use");
      api.started.push({ port, token });
      api.listening = true;
    }),
    stop: vi.fn(async () => {
      api.stops++;
      api.listening = false;
    }),
    register: vi.fn(async (tools: { name: string }[]) => void api.registered.push(tools.map((tool) => tool.name))),
    onCall: vi.fn(async (callback: typeof handler) => {
      handler = callback;
      return () => (handler = undefined);
    }),
    call: (name: string, args: unknown) => handler!({ name, arguments: args }),
    hasHandler: () => handler !== undefined,
  };
  return api;
}

const box: ToolBox = {
  tools: [{ name: "echo", description: "Echoes", inputSchema: { type: "object" }, approval: "never", validate: () => undefined, summary: async () => undefined, call: async (input) => ({ ok: true, text: JSON.stringify(input) }), run: async (input) => input }],
  call: async (name, input) => (name === "echo" ? { ok: true, text: JSON.stringify(input) } : { ok: false, error: "Unknown tool" }),
  summary: async () => undefined,
  run: async (_name, input) => input,
};

async function setup(api = fakeApi(), saved?: object, about?: string) {
  const fs = new InMemoryFileSystem();
  if (saved) await fs.writeText("ai.json", JSON.stringify(saved));
  const settings = await SingleValue.open(fs, agentServerSettings, "ai.json");
  const ports = [47100, 47200, 47300, 47400, 47500, 47600];
  const server = new AgentServer(api as unknown as AgentServerApi, box, settings, () => ports.shift()!, about);
  return { api, settings, server, fs };
}

describe("AgentServer", () => {
  test("is off by default and start() does nothing", async () => {
    const { api, server } = await setup();
    await server.start();
    expect(server.getSnapshot()).toEqual({ status: "off" });
    expect(api.start).not.toHaveBeenCalled();
  });

  test("enable picks a port and a token, saves them, registers the tools and answers calls", async () => {
    const { api, server, settings } = await setup();
    await server.enable();
    const state = server.getSnapshot();
    expect(state).toMatchObject({ status: "running", port: 47100 });
    expect(settings.get()).toMatchObject({ enabled: true, port: 47100, token: (state as { token: string }).token });
    expect((state as { token: string }).token).toHaveLength(48);
    expect(api.registered).toEqual([["echo"]]);
    expect(await api.call("echo", { a: 1 })).toEqual({ ok: true, text: '{"a":1}' });
  });

  test("the app's `about` text is given to the server, so every agent that connects gets it", async () => {
    const { api, server } = await setup(fakeApi(), undefined, "A kanban board.");
    await server.enable();
    expect(api.start).toHaveBeenCalledWith(expect.any(Number), expect.any(String), "A kanban board.");
  });

  test("a saved 'on' starts at the next launch with the same port and token", async () => {
    const { api, server } = await setup(fakeApi(), { enabled: true, port: 47555, token: "t0k" });
    await server.start();
    expect(api.started).toEqual([{ port: 47555, token: "t0k" }]);
    expect(server.getSnapshot()).toEqual({ status: "running", port: 47555, token: "t0k" });
  });

  test("a saved port that is taken is replaced by another one, which is saved", async () => {
    const { server, settings } = await setup(fakeApi([47555]), { enabled: true, port: 47555, token: "t0k" });
    await server.start();
    expect(server.getSnapshot()).toMatchObject({ status: "running", port: 47100 });
    expect(settings.get().port).toBe(47100);
  });

  test("gives up with a message when no port can be bound", async () => {
    const { server } = await setup(fakeApi([47100, 47200, 47300, 47400, 47500]));
    await server.enable();
    expect(server.getSnapshot()).toMatchObject({ status: "error", message: expect.stringContaining("Could not start") });
  });

  test("disable stops listening, forgets the handler and keeps the port and token", async () => {
    const { api, server, settings } = await setup();
    await server.enable();
    const { port, token } = settings.get();
    await server.disable();
    expect(server.getSnapshot()).toEqual({ status: "off" });
    expect(api.listening).toBe(false);
    expect(api.hasHandler()).toBe(false);
    expect(settings.get()).toMatchObject({ enabled: false, port, token });
  });

  test("regenerating the token restarts the server with a new one", async () => {
    const { api, server } = await setup();
    await server.enable();
    const first = api.started[0].token;
    await server.regenerateToken();
    expect(api.started).toHaveLength(2);
    expect(api.started[1].token).not.toBe(first);
    expect(api.started[1].port).toBe(api.started[0].port);
  });

  test("regenerating while off only changes the saved token", async () => {
    const { api, server, settings } = await setup(fakeApi(), { token: "old" });
    await server.regenerateToken();
    expect(settings.get().token).not.toBe("old");
    expect(api.start).not.toHaveBeenCalled();
  });

  test("shutdown stops listening but keeps the setting on", async () => {
    const { server, settings } = await setup();
    await server.enable();
    await server.shutdown();
    expect(server.getSnapshot()).toEqual({ status: "off" });
    expect(settings.get().enabled).toBe(true);
  });

  test("listeners hear about every state change", async () => {
    const { server } = await setup();
    const seen: string[] = [];
    server.subscribe(() => seen.push(server.getSnapshot().status));
    await server.enable();
    expect(seen[0]).toBe("starting");
    expect(seen.at(-1)).toBe("running");
  });
});
