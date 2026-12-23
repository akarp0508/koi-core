import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { checkDeclaredName, type CollectionDefinition, type DocumentNames, type RecordNames, type SeriesNames, type SingleNames, type ValueOf } from "../core/collections.js";
import { DocumentCollection } from "../core/document-collection.js";
import { LiveDocuments } from "../core/live-documents.js";
import { LiveRecords } from "../core/live-records.js";
import { LiveSeries } from "../core/live-series.js";
import type { SeriesRange } from "../core/series-store.js";
import { HybridClock } from "../core/hybrid-clock.js";
import { LiveSingle } from "../core/live-single.js";
import { ApprovalQueue, guardTools } from "../core/approvals.js";
import { buildToolBox, type ActionInput, type ActionNames, type ActionResult, type ToolBox, type ToolsConfig } from "../core/tools.js";
import { RecordCollection } from "../core/record-collection.js";
import { UndoLog } from "../core/undo-log.js";
import type { Vault } from "../core/vault.js";
import { useDocuments as useLiveDocuments } from "./use-documents.js";
import { useRecords } from "./use-records.js";
import { useSeriesNameList, useSeriesPoints } from "./use-series.js";
import { useSingle as useLiveSingle } from "./use-single.js";
import { APP_INTERNALS, type AppInternals, type LiveData } from "./app-internals.js";

/** Thrown (during render) by `KoiApp` when the vault's data could not be loaded; `cause` is what went wrong. */
export class DataLoadError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.name = "DataLoadError";
  }
}

interface KoiAppProps {
  vault: Vault;
  /** Names this device's files in the vault (from the start-up flow). */
  deviceId: string;
  fallback?: ReactNode;
  /** Where tool calls that need the user's approval wait. Default: a queue of its own, which nothing shows. */
  approvals?: ApprovalQueue;
  children: ReactNode;
}


/**
 * Declares an app's data and gives back what the app needs: the `KoiApp` wrapper and typed hooks.
 *
 *   export const { KoiApp, useCollection, useSingle } = createKoiApp({
 *     name: "tasks",
 *     collections: { settings: single(...), lists: records(...), tasks: records(...) },
 *   });
 */
export function createKoiApp<C extends Record<string, CollectionDefinition>, T extends ToolsConfig<C> = Record<never, never>>(config: { name: string; collections: C; tools?: T & NoInfer<ToolsConfig<C>> }) {
  for (const name of Object.keys(config.collections)) checkDeclaredName(name);

  const DataContext = createContext<LiveData | undefined>(undefined);

  /** Builds (but does not start) the live objects of every declaration, in the app's folder of the vault. */
  function build(vault: Vault, deviceId: string, approvals: ApprovalQueue): LiveData {
    const appFolder = vault.app(config.name);
    const data = { records: new Map(), singles: new Map(), documents: new Map(), series: new Map() } as LiveData;
    // One clock for the whole app, so stamps grow across all its collections.
    const clock = new HybridClock(deviceId);
    for (const [name, definition] of Object.entries(config.collections)) {
      if (definition.kind === "documents") {
        data.documents.set(name, new LiveDocuments(new DocumentCollection(appFolder, name, definition.schema)));
        continue;
      }
      if (definition.kind === "series") {
        data.series.set(name, new LiveSeries(appFolder, name, { deviceId, clock, schema: definition.schema, key: definition.key }));
        continue;
      }
      const readAtOnce = definition.kind === "records" ? definition.readAtOnce : undefined;
      const seed = definition.kind === "records" ? definition.seed : undefined;
      const collection = new RecordCollection(appFolder, name, definition.schema, { deviceId, clock, readAtOnce, migrations: definition.migrations });
      const live = new LiveRecords(collection, { readAtOnce, seed });
      if (definition.kind === "records") data.records.set(name, live);
      else data.singles.set(name, new LiveSingle(live, definition.schema));
    }
    // The tools act on these live collections once they are loaded.
    data.undo = new UndoLog(data);
    data.tools = guardTools(buildToolBox(config.collections, config.tools, data, { undo: data.undo }), approvals);
    return data;
  }

  const startable = (data: LiveData) => [...data.records.values(), ...data.singles.values(), ...data.documents.values(), ...data.series.values()];

  /**
   * Loads every collection and single of the app from the vault and keeps them up to date.
   * Shows `fallback` (nothing by default) until everything has loaded, so screens only see real data.
   * If loading fails, a `DataLoadError` is thrown during render: wrap the app in an error boundary
   * (`koi-core/app` has one, with a screen for it).
   */
  function KoiApp({ vault, deviceId, fallback = null, approvals, children }: KoiAppProps) {
    const queue = useMemo(() => approvals ?? new ApprovalQueue(), [approvals]);
    const [data, setData] = useState<LiveData | undefined>();
    const [error, setError] = useState<unknown>();

    useEffect(() => {
      let current = true;
      const built = build(vault, deviceId, queue);
      Promise.all(startable(built).map((live) => live.start())).then(
        () => current && setData(built),
        (failure) => current && setError(new DataLoadError(failure ?? new Error("Loading the vault failed"))),
      );
      return () => {
        current = false;
        for (const live of startable(built)) live.stop();
        queue.cancelAll(); // tool calls still waiting for an answer fail: nothing is left to run them on
        setData(undefined);
      };
    }, [vault, deviceId, queue]);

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

  /** The documents of a collection declared with `documents(...)`, plus create, update and remove. */
  function useDocuments<K extends DocumentNames<C>>(name: K) {
    const live = useData("useDocuments").documents.get(name) as LiveDocuments<ValueOf<C[K]>>;
    return useLiveDocuments(live);
  }

  /** The value of a `single(...)` and an `update` action. */
  function useSingle<K extends SingleNames<C>>(name: K) {
    const live = useData("useSingle").singles.get(name) as LiveSingle<ValueOf<C[K]>>;
    return useLiveSingle(live);
  }

  /**
   * The points of one series of a collection declared with `series(...)`, plus add, remove and removeSeries.
   * The series is read when first asked for (`loading` until then). `range`: `{ from, to }` by key, or `{ last: N }`.
   *   const { points, add } = useSeries("prices", "AAPL", { last: 90 });
   */
  function useSeries<K extends SeriesNames<C>>(name: K, series: string, range?: SeriesRange) {
    const live = useData("useSeries").series.get(name) as LiveSeries<ValueOf<C[K]>>;
    return useSeriesPoints(live, series, range);
  }

  /** The names of the series in a collection declared with `series(...)`, sorted. */
  function useSeriesNames<K extends SeriesNames<C>>(name: K): string[] {
    return useSeriesNameList(useData("useSeriesNames").series.get(name)!);
  }

  /** The app's tools (generated for the collections, plus the config's own), bound to the loaded data. Tools that change data wait for the user's approval first. */
  function useToolBox(): ToolBox {
    return useData("useToolBox").tools;
  }

  /** The changes AI agents made on this device since the app started (newest first), with undo. */
  function useUndoLog(): UndoLog {
    return useData("useUndoLog").undo;
  }

  /**
   * Runs one of the app's own tools (a definition in `tools`) from a screen: the same code an agent runs,
   * with the same input check, but asking no approval. Gives the tool's value; throws if it fails.
   *   const moveCard = useAction("cards_move");  await moveCard({ id, columnId });
   */
  function useAction<K extends ActionNames<T>>(name: K): (input: ActionInput<T[K]>) => Promise<ActionResult<T[K]>> {
    const { tools } = useData("useAction");
    // The tool box gives `unknown`; the value is what the tool's own `run` returned, so its type is ActionResult.
    return useCallback((input) => tools.run(name, input) as Promise<ActionResult<T[K]>>, [tools, name]);
  }

  const internals: AppInternals<C, T> = { config, build, DataContext };
  return { KoiApp, useCollection, useSingle, useDocuments, useSeries, useSeriesNames, useToolBox, useUndoLog, useAction, [APP_INTERNALS]: internals };
}
