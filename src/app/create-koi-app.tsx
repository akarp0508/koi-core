import { useTheme, useThemeFiles } from "koi-ui";
import { StrictMode, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { CollectionDefinition, RecordNames, SingleNames, ValueOf } from "../core/collections.js";
import { RecordFormView, RecordModalView, type RecordFormProps, type RecordModalProps } from "./record-form.js";
import type { ApprovalQueue } from "../core/approvals.js";
import type { ToolsConfig } from "../core/tools.js";
import type { VaultPlatform } from "../core/vault-setup.js";
import { APP_INTERNALS } from "../react/app-internals.js";
import { createBareKoiApp } from "../react/create-koi-app.js";
import { useVaultSetup } from "../react/use-vault-setup.js";
import { AgentServerProvider } from "./agent-server-section.js";
import { detectPlatform } from "./detect-platform.js";
import { KoiShell } from "./koi-shell.js";
import { ShellContext, type ShellContextValue } from "./koi-shell.js";
import { SETTINGS_KEY, type KoiAppSettings } from "./settings.js";
import { StartupScreen } from "./startup-screen.js";
import { networkFetch } from "./network-fetch.js";
import { ErrorCatcher, ErrorScreen } from "./error-screen.js";
import { useApprovalQueue } from "./use-approval-queue.js";
import { useSharedThemes } from "./use-shared-themes.js";
import { LanguageContext, useLanguage, useLanguageSettings } from "./use-language-settings.js";
import type { LanguageCode } from "../core/languages.js";
import type { Vault } from "../core/vault.js";

export interface KoiAppConfig<C, T extends ToolsConfig<C> = ToolsConfig<C>> extends KoiAppSettings {
  collections: C;
  /**
   * Passing this offers the app's data to AI agents. Generated tools only read; `"write"` under a collection's name
   * lets agents change it too, `false` switches tools off, and the app's own definitions add tools that its
   * screens can also run with `useAction`. See `ToolsConfig`.
   */
  // `& NoInfer<...>` types the parameters of tools written inline here; T itself is taken from the value only.
  tools?: T & NoInfer<ToolsConfig<C>>;
  /** `false` leaves out the in-app chat (the agent server stays). Only matters for apps that pass `tools`. */
  chat?: false;
  /** What the app is, for AI agents: a sentence or two on the data (e.g. "A kanban board: columns hold cards in order"). Given to the in-app chat and to every agent that connects. */
  about?: string;
  /**
   * `true` lets the app read websites (e.g. prices from a bank's page) with the app's `fetch`, which the browser's
   * CORS rule would block for a plain `fetch`. Any http or https site; without it the app has no network plugin.
   */
  network?: true;
  /**
   * The languages the app has its texts in, from koi-core's list (`LANGUAGES`); English always counts. The
   * screens read the one to show with `useLanguage()`: the language chosen in the settings, or English.
   */
  languages?: LanguageCode[];
}



/**
 * Declares an app and gives back a `<KoiApp>` that needs no props: it finds out whether it runs on
 * desktop or Android, walks the user through choosing the vault folder (screens from koi-ui), then
 * loads the data and shows the children.
 *
 *   export const { KoiApp, KoiShell, useCollection, useSingle } = createKoiApp({
 *     name: "tasks",
 *     title: "Tasks",
 *     collections: { tasks: records(taskSchema), settings: single(settingsSchema) },
 *   });
 *   // main.tsx: <KoiApp><App /></KoiApp>, and App draws <KoiShell nav={...}>{screen}</KoiShell>
 */
export function createKoiApp<C extends Record<string, CollectionDefinition>, T extends ToolsConfig<C> = Record<never, never>>(config: KoiAppConfig<C, T>) {
  // Given explicitly: inferred from `config` here, T would become `T & ToolsConfig<C>` and lose the tool names.
  const bare = createBareKoiApp<C, T>(config);
  const settings: KoiAppSettings = { name: config.name, title: config.title, id: config.id, window: config.window, ai: config.tools !== undefined, chat: config.chat, network: config.network === true };
  (globalThis as Record<string, unknown>)[SETTINGS_KEY] = settings;
  const appName = config.title ?? config.name;

  /** Runs the agent server, inside the loaded data (it needs the tools). */
  function Agents({ platform, approvals, children }: { platform: VaultPlatform; approvals?: ApprovalQueue; children: ReactNode }) {
    return <AgentServerProvider platform={platform} tools={bare.useToolBox()} undo={bare.useUndoLog()} approvals={approvals} appName={appName} chat={config.chat !== false} about={config.about}>{children}</AgentServerProvider>;
  }

  /** Keeps the language settings for the loaded app and its settings popup. */
  function Language({ vault, deviceId, children }: { vault: Vault; deviceId: string; children: ReactNode }) {
    const settings = useLanguageSettings(vault, config.name, deviceId, config.languages ?? []);
    return <LanguageContext.Provider value={settings}>{children}</LanguageContext.Provider>;
  }

  function Startup({ platform, fallback, children }: { platform: VaultPlatform; fallback: ReactNode; children: ReactNode }) {
    const { choose, tryAgain, confirmSetup, setUpAgain, cancel, changeFolder, ...state } = useVaultSetup(platform);
    // The theme is applied here, so the start-up screens have it too; KoiShell offers the picker.
    // Themes from the vault's shared area: extra ones for the picker, and overrides of built-in ones.
    const shared = useThemeFiles(useSharedThemes(state.step === "ready" ? state.vault : undefined));
    const { theme, setTheme, themes } = useTheme(shared.names, shared.bases);
    const approvals = useApprovalQueue(platform);
    // A new number loads the data from scratch (the error screen's Try again).
    const [attempt, setAttempt] = useState(0);
    if (state.step !== "ready") {
      return <StartupScreen appName={appName} state={state} actions={{ choose, tryAgain, confirmSetup, setUpAgain, cancel }} />;
    }
    const vault = state.vault;
    const shell: ShellContextValue = {
      appName,
      theme: { theme, themes, setTheme },
      folder: state.folder,
      deviceId: state.deviceId,
      changeFolder: () => void changeFolder(),
      approvals,
    };
    return (
      <ShellContext.Provider value={shell}>
        <Language vault={vault} deviceId={state.deviceId}>
          <ErrorCatcher
            key={attempt}
            fallback={(error) => (
              <ErrorScreen
                appName={appName}
                folder={state.folder}
                error={error}
                actions={{
                  tryAgain: () => setAttempt((count) => count + 1),
                  restart: () => location.reload(),
                  chooseFolder: () => void changeFolder(),
                  startBlank: async () => {
                    const aside = await vault.freeAsideName(config.name);
                    await vault.moveApp(config.name, aside);
                    setAttempt((count) => count + 1);
                    return aside;
                  },
                }}
              />
            )}
          >
            <bare.KoiApp vault={vault} deviceId={state.deviceId} fallback={fallback} approvals={approvals}>
              {config.tools ? <Agents platform={platform} approvals={approvals}>{children}</Agents> : children}
            </bare.KoiApp>
          </ErrorCatcher>
        </Language>
      </ShellContext.Provider>
    );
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

  /**
   * A dialog that adds a record to `collection` (no `record`) or edits `record`, with boxes from the
   * collection's schema. It saves through the collection unless `onSave` / `onDelete` are given.
   *   <RecordModal collection="cards" title="New card" fields={{ description: { long: true } }} onClose={close} />
   */
  function RecordModal<K extends RecordNames<C>>({ collection, ...props }: RecordModalProps<ValueOf<C[K]>> & { collection: K }) {
    const { create, update, remove } = bare.useCollection(collection);
    return <RecordModalView<ValueOf<C[K]>> schema={config.collections[collection].schema} actions={{ create, update, remove }} {...props} />;
  }

  /** The boxes for a record of `collection` (or a single's value) without a dialog; the app keeps and saves the values. */
  function RecordForm<K extends RecordNames<C> | SingleNames<C>>({ collection, ...props }: RecordFormProps<ValueOf<C[K]>> & { collection: K }) {
    return <RecordFormView<ValueOf<C[K]>> schema={config.collections[collection].schema} {...props} />;
  }

  /**
   * Starts the app: draws `<App />` inside `<KoiApp>` into the page's `#root` element.
   * The whole of an app's main.tsx:  import "koi-ui/style.css"; start(App);
   */
  function start(App: ComponentType, rootId = "root"): void {
    const root = document.getElementById(rootId);
    if (!root) throw new Error(`No element with id "${rootId}" in index.html`);
    createRoot(root).render(
      <StrictMode>
        <KoiApp>
          <App />
        </KoiApp>
      </StrictMode>,
    );
  }

  /** Like the web's `fetch`, but able to read other sites (needs `network: true`): `await fetch(url)`. */
  const fetch = networkFetch(appName, config.network === true);

  return { ...bare, KoiApp, KoiShell, RecordModal, RecordForm, useLanguage, start, fetch, [APP_INTERNALS]: { ...bare[APP_INTERNALS], appName } };
}
