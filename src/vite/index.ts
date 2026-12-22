// Imported as "koi-core/vite", in an app's vite.config.ts:  export default koiVite();
import react from "@vitejs/plugin-react";
import { mergeConfig, type UserConfig } from "vite";

/**
 * The Vite settings every koi-core app needs: React, and the dev server the way Tauri expects it
 * (a fixed port, reachable from a phone during `cargo tauri android dev`). Pass `extra` to add or
 * change settings; it is merged on top.
 */
export function koiVite(extra: UserConfig = {}): UserConfig {
  // Set by `cargo tauri android dev`, so the phone can reach the dev server on this computer.
  const host = process.env.TAURI_DEV_HOST;
  const base: UserConfig = {
    plugins: [react()],
    // Keep Rust errors visible: Vite would otherwise clear the terminal.
    clearScreen: false,
    server: {
      port: 1420,
      strictPort: true, // Tauri waits on this port, so never move to another one
      host: host || false,
      hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
      watch: { ignored: ["**/src-tauri/**"] },
    },
    // One copy of these even when koi-core is linked from a checkout (its own node_modules has them too).
    resolve: { dedupe: ["react", "react-dom", "koi-ui", "zod", "@tauri-apps/api"] },
  };
  return mergeConfig(base, extra);
}
