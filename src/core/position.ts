// Sort keys for items that have a place in a list (cards in a column, rows in a playlist).
//
// Instead of the parent holding a list of ids, each item carries a short text key, and the list is the
// items sorted by it. Putting an item between two others gives it a key that sorts between theirs, so no
// other item changes, and two devices moving different items never get in each other's way.
//
// A key is made of the digits below, in ASCII order (0-9, then A-Z, then a-z), so the plain text
// comparison of JavaScript (`<`) orders keys. Keys never end with "0", which keeps room before any key.

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ZERO = DIGITS[0];

/** Whether `key` is a valid position key: not empty, only digits and letters, and not ending with "0". */
export function isPosition(key: string): boolean {
  return key.length > 0 && !key.endsWith(ZERO) && [...key].every((character) => DIGITS.includes(character));
}

/**
 * A key that sorts strictly between `before` and `after`. Leave `before` out to go first, `after` out to go
 * last, both out for the first item of a list. An empty key counts as "left out". Throws if the keys are not
 * valid or `before` is not smaller than `after` (e.g. two items that ended up with the same key).
 */
export function positionBetween(before?: string, after?: string): string {
  const low = before || "";
  const high = after || null;
  if (low !== "" && !isPosition(low)) throw new Error(`Not a position key: "${low}"`);
  if (high !== null && !isPosition(high)) throw new Error(`Not a position key: "${high}"`);
  if (high !== null && low >= high) throw new Error(`Position "${low}" is not before "${high}"`);
  return midpoint(low, high);
}

/** A key between two valid keys, where `low` is "" for "from the start" and `high` is null for "no end". */
function midpoint(low: string, high: string | null): string {
  if (high !== null) {
    // Keep the digits both keys start with, and find a middle for what is left.
    let shared = 0;
    while ((low[shared] ?? ZERO) === high[shared]) shared++;
    if (shared > 0) return high.slice(0, shared) + midpoint(low.slice(shared), high.slice(shared));
  }
  // The first digits (or the lack of one) differ.
  const lowDigit = low === "" ? 0 : DIGITS.indexOf(low[0]);
  const highDigit = high === null ? DIGITS.length : DIGITS.indexOf(high[0]);
  // The ends of a list are where most inserts happen, so step by one digit there, not by halves:
  // a thousand cards added one after another then get keys of a few characters.
  if (high === null && low !== "" && lowDigit < DIGITS.length - 1) return DIGITS[lowDigit + 1];
  if (low === "" && high !== null && highDigit >= 2) return DIGITS[highDigit - 1];
  if (highDigit - lowDigit > 1) return DIGITS[Math.round((lowDigit + highDigit) / 2)];
  // Next to each other: the key has to be longer.
  if (high !== null && high.length > 1) return high.slice(0, 1); // a prefix of `high` sorts just before it
  const first = DIGITS[lowDigit];
  const rest = low.slice(1);
  // At the ends the new digits start where the next insert will have the most room: low when adding
  // after the last item, high when adding before the first one.
  if (high === null) return first + (rest === "" ? DIGITS[1] : midpoint(rest, null));
  if (low === "") return first + DIGITS[DIGITS.length - 1];
  return first + midpoint(rest, null);
}

/** The keys for the start of a list of `count` items, in order. */
export function positionsFor(count: number): string[] {
  const keys: string[] = [];
  for (let index = 0; index < count; index++) keys.push(positionBetween(keys[index - 1]));
  return keys;
}

/**
 * The key for an item dropped at `index` in a list. `items` are the list's other items (without the dropped
 * one), in order; `index` counts them, like koi-ui's `Move.index`. If the two neighbours have the same key
 * (two devices made the same one), the item goes after all the items that share it.
 */
export function positionAt(items: { position: string }[], index: number): string {
  const before = items[index - 1]?.position;
  if (before === undefined) return positionBetween(undefined, items[index]?.position);
  const after = items.slice(index).find((item) => item.position > before)?.position;
  return positionBetween(before, after);
}

/** The items in list order: by key, and by id when keys are equal, so every device shows the same order. */
export function sortByPosition<T extends { id: string; position: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.position < b.position ? -1 : a.position > b.position ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
