import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import { HybridClock } from "../core/hybrid-clock.js";
import { languageToShow, type LanguageCode } from "../core/languages.js";
import { LiveRecords } from "../core/live-records.js";
import { LiveSingle } from "../core/live-single.js";
import { RecordCollection } from "../core/record-collection.js";
import type { Vault } from "../core/vault.js";

/** The language for every koi app, in the vault's shared folder (`.koi-core/shared/settings/`). */
const allAppsSchema = z.object({ language: z.string().default("en") });
/** This app's own language, "" for "same as all apps", in the app's folder (`<app>/.settings/`, a name no collection can have). */
const overrideSchema = z.object({ language: z.string().default("") });

export interface LanguageSettings {
  /** The language this app shows. */
  language: LanguageCode;
  /** The language chosen for all koi apps. */
  allApps: string;
  /** This app's own choice, "" when it follows all apps. */
  override: string;
  setAllApps(language: string): void;
  setOverride(language: string): void;
}

/** The language settings of the loaded app; undefined on the start-up screens (they are in English). */
export const LanguageContext = createContext<LanguageSettings | undefined>(undefined);

/** The language the app shows now ("en" until the vault is open). Re-renders when it changes. */
export function useLanguage(): LanguageCode {
  return useContext(LanguageContext)?.language ?? "en";
}

/** Both language settings, synced like any data (per-device files, merged), kept up to date while mounted. */
export function useLanguageSettings(vault: Vault, appName: string, deviceId: string, appLanguages: readonly string[]): LanguageSettings {
  const { allApps, override } = useMemo(() => {
    const clock = new HybridClock(deviceId);
    const open = <T extends object>(folder: ReturnType<Vault["shared"]>, name: string, schema: z.ZodType<T>) =>
      new LiveSingle(new LiveRecords(new RecordCollection(folder, name, schema, { deviceId, clock })), schema);
    return { allApps: open(vault.shared(), "settings", allAppsSchema), override: open(vault.app(appName), ".settings", overrideSchema) };
  }, [vault, appName, deviceId]);
  useEffect(() => {
    // Settings that can't be read stay at their defaults (English, following all apps).
    void allApps.start().catch(() => {});
    void override.start().catch(() => {});
    return () => {
      allApps.stop();
      override.stop();
    };
  }, [allApps, override]);
  const all = useSyncExternalStore((listener) => allApps.subscribe(listener), () => allApps.getSnapshot()).value.language;
  const own = useSyncExternalStore((listener) => override.subscribe(listener), () => override.getSnapshot()).value.language;
  return {
    language: languageToShow(appLanguages, own, all),
    allApps: all,
    override: own,
    setAllApps: (language) => void allApps.update({ language }).catch(() => {}),
    setOverride: (language) => void override.update({ language }).catch(() => {}),
  };
}
