/**
 * Runs tasks one after another, in the order they were asked for. Used so that two
 * changes to the same data never overlap (they would share a temp file, or each read
 * the old value and the last one would wipe out the other's change).
 */
export class OneAtATime {
  // Always resolves (never rejects), so one failed task cannot block the next.
  private last: Promise<void> = Promise.resolve();

  /** Starts `task` when the previous one has finished. Gives back the task's own result or error. */
  run<R>(task: () => Promise<R>): Promise<R> {
    const result = this.last.then(task);
    this.last = result.then(() => undefined, () => undefined);
    return result;
  }
}
