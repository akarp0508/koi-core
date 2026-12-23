import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { checkSeriesName, type LiveSeries } from "../core/live-series.js";
import type { SeriesKey } from "../core/series-file.js";
import { pointsInRange, type SeriesRange } from "../core/series-store.js";

/**
 * The points of one series (re-rendering whenever they change), and the actions to change it. The series is
 * read the first time a screen asks for it: until then `loading` is true and `points` is empty.
 * `range` picks what is given back: `{ from, to }` by key, or `{ last: N }`.
 */
export function useSeriesPoints<T>(live: LiveSeries<T>, series: string, range: SeriesRange = {}) {
  checkSeriesName(series); // a wrong name is a mistake in the screen: say so at once
  const subscribe = useCallback((onChange: () => void) => live.subscribe(onChange), [live]);
  const snapshot = useSyncExternalStore(subscribe, () => live.snapshot(series));

  useEffect(() => {
    live.open(series).catch((error) => console.error(`Reading the series ${live.name}/${series} failed`, error));
  }, [live, series]);

  const { from, to, last } = range;
  const points = useMemo(() => pointsInRange(snapshot.points, live.key, { from, to, last }), [snapshot, live, from, to, last]);
  const actions = useMemo(
    () => ({
      add: (points: T[]) => live.add(series, points),
      remove: (keys: SeriesKey[]) => live.remove(series, keys),
      /** Removes every point of this series (on every device). */
      removeSeries: () => live.removeSeries(series),
    }),
    [live, series],
  );
  return { points, problems: snapshot.problems, loading: snapshot.loading === true, ...actions };
}

/** The names of the series of a collection, sorted (re-rendering when they change). */
export function useSeriesNameList<T>(live: LiveSeries<T>): string[] {
  const subscribe = useCallback((onChange: () => void) => live.subscribe(onChange), [live]);
  return useSyncExternalStore(subscribe, () => live.names());
}
