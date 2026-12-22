/**
 * Like `items.map(task)`, but never runs more than `limit` tasks at the same time.
 * The results are in the same order as `items`.
 */
export async function mapAtOnce<Item, Result>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<Result>,
): Promise<Result[]> {
  const results = new Array<Result>(items.length);
  let next = 0;
  // Each worker takes the next item as soon as it is done with its current one.
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, worker));
  return results;
}
