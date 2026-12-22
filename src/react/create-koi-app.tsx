import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { checkDeclaredName, type CollectionDefinition, type RecordNames, type SingleNames, type ValueOf } from "../core/collections.js";
import { LiveRecords } from "../core/live-records.js";
import { LiveSingle } from "../core/live-single.js";
import { RecordCollection } from "../core/record-collection.js";
import type { Vault } from "../core/vault.js";
import { useRecords } from "./use-records.js";
import { useSingle as useLiveSingle } from "./use-single.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */
interface LiveData {
  records: Map<string, LiveRecords<any>>;
  singles: Map<string, LiveSingle<any>>;
}

/**
 * Declares an app's data and gives back what the app needs: the `KoiApp` wrapper and typed hooks.
 *
 *   export const { KoiApp, useCollection, useSingle } = createKoiApp({
 *     name: "koiban",
 *     collections: { board: single(...), columns: records(...), cards: records(...) },
 *   });
 */
export function createKoiApp<C extends Record<string, CollectionDefinition>>(config: { name: string; collections: C }) {
  for (const name of Object.keys(config.collections)) checkDeclaredName(name);

  const DataContext = createContext<LiveData | undefined>(undefined);

  /** Builds (but does not start) the live objects of every declaration, in the app's folder of the vault. */
  function build(vault: Vault): LiveData {
    const appFolder = vault.app(config.name);
    const data: LiveData = { records: new Map(), singles: new Map() };
    for (const [name, definition] of Object.entries(config.collections)) {
      if (definition.kind === "records") {
        const options = { readAtOnce: definition.readAtOnce };
        const collection = new RecordCollection(appFolder, name, definition.schema, options);
        data.records.set(name, new LiveRecords(collection, options));
      } else {
        data.singles.set(name, new LiveSingle(appFolder, definition.schema, `${name}.json`));
      }
    }
    return data;
  }

  const startable = (data: LiveData) => [...data.records.values(), ...data.singles.values()];

  /**
   * Loads every collection and single of the app from the vault and keeps them up to date.
   * Shows `fallback` (nothing by default) until everything has loaded, so screens only see real data.
   * If loading fails, the error is thrown during render: wrap the app in an error boundary.
   */
  function KoiApp({ vault, fallback = null, children }: { vault: Vault; fallback?: ReactNode; children: ReactNode }) {
    const [data, setData] = useState<LiveData | undefined>();
    const [error, setError] = useState<unknown>();

    useEffect(() => {
      let current = true;
      const built = build(vault);
      Promise.all(startable(built).map((live) => live.start())).then(
        () => current && setData(built),
        (failure) => current && setError(failure ?? new Error("Loading the vault failed")),
      );
      return () => {
        current = false;
        for (const live of startable(built)) live.stop();
        setData(undefined);
      };
    }, [vault]);

    if (error) throw error;
    if (!data) return <>{fallback}</>;
    return <DataContext.Provider value={data}>{children}</DataContext.Provider>;
  }

  function useData(hook: string): LiveData {
    const data = useContext(DataContext);
    if (!data) throw new Error(`${hook} must be used inside <KoiApp>`);
    return data;
  }

  /** The records of a collection declared with `records(...)`, plus create, update and remove. */
  function useCollection<K extends RecordNames<C>>(name: K) {
    const live = useData("useCollection").records.get(name) as LiveRecords<ValueOf<C[K]>>;
    return useRecords(live);
  }

  /** The value of a `single(...)` and an `update` action. */
  function useSingle<K extends SingleNames<C>>(name: K) {
    const live = useData("useSingle").singles.get(name) as LiveSingle<ValueOf<C[K]>>;
    return useLiveSingle(live);
  }

  return { KoiApp, useCollection, useSingle };
}
