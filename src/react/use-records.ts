import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { LiveRecords } from "../core/live-records.js";
import type { LoadedRecords } from "../core/record-collection.js";

/**
 * The current records of a collection (re-rendering whenever they change),
 * plus the actions to change them. `live` must be started by the app.
 */
export function useLiveRecords<T extends object>(live: LiveRecords<T>) {
  // useSyncExternalStore wants a subscribe function that stays the same between renders.
  const subscribe = useCallback((onChange: () => void) => live.subscribe(onChange), [live]);
  const snapshot: LoadedRecords<T> = useSyncExternalStore(subscribe, () => live.getSnapshot());

  const actions = useMemo(
    () => ({
      create: (fields: T) => live.create(fields),
      update: (id: string, changes: Partial<T>) => live.update(id, changes),
      remove: (id: string) => live.remove(id),
    }),
    [live],
  );

  return { records: snapshot.records, problems: snapshot.problems, ...actions };
}
