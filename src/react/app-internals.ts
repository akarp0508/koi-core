import type { Context } from "react";
import type { ApprovalQueue } from "../core/approvals.js";
import type { CollectionDefinition } from "../core/collections.js";
import type { LiveDocuments } from "../core/live-documents.js";
import type { LiveRecords } from "../core/live-records.js";
import type { LiveSeries } from "../core/live-series.js";
import type { LiveSingle } from "../core/live-single.js";
import type { ToolBox, ToolsConfig } from "../core/tools.js";
import type { UndoLog } from "../core/undo-log.js";
import type { Vault } from "../core/vault.js";

// `any` is deliberate: which record type belongs to which name is only known per declaration.
/* eslint-disable @typescript-eslint/no-explicit-any */
/** The live objects of an app's declarations, by name. */
export interface LiveData {
  records: Map<string, LiveRecords<any>>;
  singles: Map<string, LiveSingle<any>>;
  documents: Map<string, LiveDocuments<any>>;
  series: Map<string, LiveSeries<any>>;
  tools: ToolBox;
  /** What AI agents changed on this device since the app started, to undo. */
  undo: UndoLog;
}

/**
 * What `koi-core/testing` needs from an app: kept on the object `createKoiApp` returns, under a symbol,
 * so it stays out of the app's own API.
 */
export interface AppInternals<C extends Record<string, CollectionDefinition>, T extends ToolsConfig<C>> {
  config: { name: string; collections: C; tools?: T };
  /** Builds (but does not start) the live objects of every declaration. */
  build(vault: Vault, deviceId: string, approvals: ApprovalQueue): LiveData;
  DataContext: Context<LiveData | undefined>;
  /** The app's shown name, for KoiShell (set by `koi-core/app`). */
  appName?: string;
}

export const APP_INTERNALS = Symbol.for("koi-core.app-internals");
