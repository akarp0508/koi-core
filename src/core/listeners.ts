/** The functions to call when something changes (the `subscribe` side of a live object). */
export class Listeners {
  private all = new Set<() => void>();

  /** Adds `listener`. Gives the function that takes it away again (what `subscribe` returns). */
  add(listener: () => void): () => void {
    this.all.add(listener);
    return () => this.all.delete(listener);
  }

  /** Calls every listener. */
  notify(): void {
    for (const listener of this.all) listener();
  }
}
