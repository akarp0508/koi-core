import { useEffect, useState, type ReactNode } from "react";
import type { CollectionDefinition } from "../core/collections.js";
import type { VaultPlatform } from "../core/vault-setup.js";
import { createKoiApp as createBareKoiApp } from "../react/create-koi-app.js";
import { useVaultSetup } from "../react/use-vault-setup.js";
import { detectPlatform } from "./detect-platform.js";
import { StartupScreen } from "./startup-screen.js";

export interface KoiAppConfig<C> {
  /** The app's folder in the vault, e.g. "tasks". A plain name. */
  name: string;
  /** The name shown to people, e.g. "Tasks". Default: `name`. */
  title?: string;
  collections: C;
}

/**
 * Declares an app and gives back a `<KoiApp>` that needs no props: it finds out whether it runs on
 * desktop or Android, walks the user through choosing the vault folder (screens from koi-ui), then
 * loads the data and shows the children.
 *
 *   export const { KoiApp, useCollection, useSingle } = createKoiApp({
 *     name: "tasks",
 *     title: "Tasks",
 *     collections: { tasks: records(taskSchema), settings: single(settingsSchema) },
 *   });
 *   // main.tsx: <KoiApp><App /></KoiApp>
 */
export function createKoiApp<C extends Record<string, CollectionDefinition>>(config: KoiAppConfig<C>) {
  const bare = createBareKoiApp(config);
  const appName = config.title ?? config.name;

  function Startup({ platform, fallback, children }: { platform: VaultPlatform; fallback: ReactNode; children: ReactNode }) {
    const { choose, tryAgain, confirmSetup, setUpAgain, cancel, ...state } = useVaultSetup(platform);
    if (state.step !== "ready") {
      return <StartupScreen appName={appName} state={state} actions={{ choose, tryAgain, confirmSetup, setUpAgain, cancel }} />;
    }
    return <bare.KoiApp vault={state.vault} deviceId={state.deviceId} fallback={fallback}>{children}</bare.KoiApp>;
  }

  /**
   * The whole app: start-up screens, then the children once the data is loaded.
   * `platform` is only for tests and special cases (it must not change); by default it is detected.
   * `fallback` is shown while the data loads after the vault is open (nothing by default).
   */
  function KoiApp({ platform, fallback = null, children }: { platform?: VaultPlatform; fallback?: ReactNode; children: ReactNode }) {
    const [detected, setDetected] = useState<VaultPlatform | undefined>(platform);
    const [error, setError] = useState<unknown>();
    useEffect(() => {
      if (platform) return;
      let current = true;
      detectPlatform().then((found) => current && setDetected(found), (failure) => current && setError(failure));
      return () => {
        current = false;
      };
    }, [platform]);
    if (error) throw error;
    if (!detected) return null;
    return <Startup platform={detected} fallback={fallback}>{children}</Startup>;
  }

  return { ...bare, KoiApp };
}
