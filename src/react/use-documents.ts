import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { LoadedDocuments } from "../core/document-collection.js";
import type { LiveDocuments } from "../core/live-documents.js";

/**
 * The current documents of a collection (re-rendering whenever they change), plus the actions to change
 * them. Each document is `{ id, ...header fields, body }`. `live` must be started by the app.
 */
export function useLiveDocuments<T extends object>(live: LiveDocuments<T>) {
  const subscribe = useCallback((onChange: () => void) => live.subscribe(onChange), [live]);
  const snapshot: LoadedDocuments<T> = useSyncExternalStore(subscribe, () => live.getSnapshot());

  const actions = useMemo(
    () => ({
      /** Adds a document. `id` may be given (it becomes the file name), else a random one is made. Gives the id. */
      create: (input: T & { id?: string; body?: string }) => live.create(input),
      /** Changes only the given header fields and/or the body. */
      update: (id: string, changes: Partial<T> & { body?: string }) => live.update(id, changes),
      remove: (id: string) => live.remove(id),
    }),
    [live],
  );

  return { documents: snapshot.documents, problems: snapshot.problems, ...actions };
}
