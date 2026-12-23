import { describe, expect, test } from "vitest";
import { mapAtOnce } from "../src/internals";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("mapAtOnce", () => {
  test("never runs more than the limit at the same time, and does use the limit", async () => {
    let active = 0;
    let most = 0;
    await mapAtOnce(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
      active++;
      most = Math.max(most, active);
      await pause(3);
      active--;
    });
    expect(most).toBe(4);
  });

  test("results keep the order of the items", async () => {
    const results = await mapAtOnce([30, 1, 15], 3, async (ms) => {
      await pause(ms);
      return ms;
    });
    expect(results).toEqual([30, 1, 15]);
  });

  test("handles no items, and a limit larger than the number of items", async () => {
    expect(await mapAtOnce([], 8, async (n: number) => n)).toEqual([]);
    expect(await mapAtOnce([1, 2], 50, async (n) => n * 2)).toEqual([2, 4]);
  });

  test("a limit below 1 still runs everything, one at a time", async () => {
    expect(await mapAtOnce([1, 2, 3], 0, async (n) => n)).toEqual([1, 2, 3]);
  });
});
