import { describe, expect, test } from "vitest";
import { OneAtATime } from "../src/internals";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("OneAtATime", () => {
  test("runs tasks one after another, in the order they were asked for", async () => {
    const queue = new OneAtATime();
    const log: string[] = [];
    await Promise.all([
      queue.run(async () => { log.push("a start"); await pause(20); log.push("a end"); }),
      queue.run(async () => { log.push("b start"); await pause(1); log.push("b end"); }),
    ]);
    expect(log).toEqual(["a start", "a end", "b start", "b end"]);
  });

  test("gives each caller its own result", async () => {
    const queue = new OneAtATime();
    const results = await Promise.all([queue.run(async () => 1), queue.run(async () => 2)]);
    expect(results).toEqual([1, 2]);
  });

  test("a failing task rejects its own caller but does not block the next one", async () => {
    const queue = new OneAtATime();
    const failing = queue.run(async () => { throw new Error("boom"); });
    const next = queue.run(async () => "still runs");
    await expect(failing).rejects.toThrow("boom");
    await expect(next).resolves.toBe("still runs");
  });
});
