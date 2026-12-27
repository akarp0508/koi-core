// koi-core: what an app needs to describe its data and its own AI tools. The app itself comes from
// `koi-core/app` (createKoiApp), tests from `koi-core/testing`; everything else is in `koi-core/internals`.

// The kinds of collections, for createKoiApp's `collections`.
export { records, single, documents, series } from "./core/collections.js";
export type { CollectionDefinition, RecordsDefinition, SingleDefinition, DocumentsDefinition, SeriesDefinition, VersionOptions, ValueOf } from "./core/collections.js";

// Position keys: an order that two devices can change at once.
export { isPosition, positionAt, positionBetween, positionsFor, sortByPosition } from "./core/position.js";

// The app's own AI tools (also run by its screens with useAction).
export { toolFor } from "./core/tools.js";
export type { ToolDefinition, ToolsConfig, ToolContext, RecordsHandle, SingleHandle, SeriesHandle, DocumentsHandle } from "./core/tools.js";
export { LANGUAGES, type LanguageCode } from "./core/languages.js";
