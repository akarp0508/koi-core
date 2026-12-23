// Vault paths are "/"-separated and relative to the vault, e.g. "tasks/devices/laptop.json".

/** "tasks/a.json" -> "tasks", "a.json" -> "" (the vault root). */
export function parentOf(path: string): string {
  const lastSlash = path.lastIndexOf("/");
  return lastSlash === -1 ? "" : path.slice(0, lastSlash);
}

/** "tasks/a.json" -> "a.json". */
export function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}
