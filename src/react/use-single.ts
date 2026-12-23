import { useCallback, useMemo, useSyncExternalStore } from "react";
import type { LiveSingle, SingleSnapshot } from "../core/live-single.js";

/**
 * The current value of a single (re-rendering whenever it changes) and an `update`
 * action. `live` must be started by the app.
 */
export function useLiveSingle<T extends object>(live: LiveSingle<T>) {
  const subscribe = useCallback((onChange: () => void) => live.subscribe(onChange), [live]);
  const snapshot: SingleSnapshot<T> = useSyncExternalStore(subscribe, () => live.getSnapshot());
  const update = useMemo(() => (changes: Partial<T>) => live.update(changes), [live]);
  return { value: snapshot.value, problem: snapshot.problem, update };
}
