import { isTauri } from "@tauri-apps/api/core";

/**
 * The app's `fetch` (with `network: true`): like the web's `fetch`, but in Tauri the request is made by the Rust
 * side through Tauri's http plugin, so the browser's CORS rule doesn't block reading other sites. Outside Tauri
 * (tests, a plain browser) it is the normal `fetch`, so tests can mock `globalThis.fetch`.
 */
export function networkFetch(appName: string, allowed: boolean): typeof globalThis.fetch {
  return async (input, init) => {
    if (!allowed) throw new Error(`${appName} can't reach websites: add network: true to createKoiApp in src/data.ts`);
    if (!isTauri()) return globalThis.fetch(input, init);
    const { fetch } = await import("@tauri-apps/plugin-http"); // loaded only when used
    return fetch(input, init);
  };
}
