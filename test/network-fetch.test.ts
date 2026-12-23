import { afterEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { createKoiApp } from "../src/app/index";
import { records } from "../src/internals";
import { SETTINGS_KEY } from "../src/app/settings";

const collections = { notes: records(z.object({ text: z.string() })) };
afterEach(() => vi.unstubAllGlobals());

test("with network: true the app's fetch is the normal fetch outside Tauri (so tests mock it), and the setting reaches the command", async () => {
  const fake = vi.fn(async () => new Response("<html>price</html>"));
  vi.stubGlobal("fetch", fake);
  const app = createKoiApp({ name: "prices", network: true, collections });
  expect((globalThis as unknown as Record<string, { network?: boolean }>)[SETTINGS_KEY].network).toBe(true);
  const response = await app.fetch("https://www.example.com/quote", { headers: { accept: "text/html" } });
  expect(await response.text()).toBe("<html>price</html>");
  expect(fake).toHaveBeenCalledWith("https://www.example.com/quote", { headers: { accept: "text/html" } });
});

test("without network the app's fetch says what to add", async () => {
  const app = createKoiApp({ name: "offline", collections });
  await expect(app.fetch("https://www.example.com")).rejects.toThrow("offline can't reach websites: add network: true to createKoiApp");
});
