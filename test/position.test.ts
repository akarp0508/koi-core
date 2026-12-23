import { describe, expect, test } from "vitest";
import { isPosition, positionAt, positionBetween, positionsFor, sortByPosition } from "../src/internals";

describe("positionBetween", () => {
  test("the first key of an empty list is a valid key in the middle", () => {
    const first = positionBetween();
    expect(isPosition(first)).toBe(true);
    expect(positionBetween("", "")).toBe(first);
  });

  test("goes after, before and between", () => {
    const a = positionBetween();
    const after = positionBetween(a);
    const before = positionBetween(undefined, a);
    const between = positionBetween(a, after);
    expect(before < a && a < between && between < after).toBe(true);
    for (const key of [after, before, between]) expect(isPosition(key)).toBe(true);
  });

  test("always finds room, also right next to each other and at the ends", () => {
    expect(positionBetween("V", "W") > "V").toBe(true);
    expect(positionBetween("V", "W") < "W").toBe(true);
    expect(positionBetween("Vz", "W")).toBe("Vz1");
    expect(positionBetween("", "1")).toBe("0z");
    expect(positionBetween("z")).toBe("z1");
    expect(positionBetween("Vz")).toBe("W"); // after the last: one digit up is enough
    expect(positionBetween("a", "a1") < "a1").toBe(true);
  });

  test("refuses keys that are not valid or not in order", () => {
    expect(() => positionBetween("a0")).toThrow("Not a position key");
    expect(() => positionBetween("a b")).toThrow("Not a position key");
    expect(() => positionBetween(undefined, "x0")).toThrow("Not a position key");
    expect(() => positionBetween("b", "a")).toThrow("not before");
    expect(() => positionBetween("a", "a")).toThrow("not before");
  });

  test("random inserts (at the ends and in the middle) always keep the order and the rules", () => {
    let seed = 12345;
    const random = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const keys: string[] = [];
    for (let step = 0; step < 3000; step++) {
      const index = Math.floor(random() * (keys.length + 1));
      const key = positionBetween(keys[index - 1], keys[index]);
      expect(isPosition(key)).toBe(true);
      keys.splice(index, 0, key);
    }
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(keys.length);
  });

  test("many inserts at the same spot make keys a little longer, not huge", () => {
    let after = positionBetween();
    let before = positionBetween(undefined, after);
    for (let step = 0; step < 200; step++) after = positionBetween(before, after);
    expect(after.length).toBeLessThan(205);
    expect(after > before).toBe(true);
    // and at the end of a list
    let last = positionBetween();
    for (let step = 0; step < 500; step++) last = positionBetween(last);
    expect(last.length).toBeLessThan(10);
    // and at the start of a list
    let first = positionBetween();
    for (let step = 0; step < 500; step++) first = positionBetween(undefined, first);
    expect(first.length).toBeLessThan(10);
  });
});

describe("positionsFor", () => {
  test("gives increasing keys for the start of a list", () => {
    const keys = positionsFor(100);
    expect(keys).toHaveLength(100);
    expect(keys).toEqual([...keys].sort());
    expect(new Set(keys).size).toBe(100);
    expect(positionsFor(0)).toEqual([]);
  });
});

describe("positionAt", () => {
  const items = ["b", "d", "f"].map((position) => ({ position }));

  test("a drop at an index goes between the items around it", () => {
    expect(positionAt(items, 0) < "b").toBe(true);
    expect(positionAt(items, 1) > "b" && positionAt(items, 1) < "d").toBe(true);
    expect(positionAt(items, 2) > "d" && positionAt(items, 2) < "f").toBe(true);
    expect(positionAt(items, 3) > "f").toBe(true);
    expect(isPosition(positionAt([], 0))).toBe(true);
  });

  test("two neighbours with the same key (made on two devices) do not make it fail: the item goes after both", () => {
    const tied = [{ position: "b" }, { position: "b" }, { position: "f" }];
    const key = positionAt(tied, 1);
    expect(key > "b" && key < "f").toBe(true);
  });
});

describe("sortByPosition", () => {
  test("orders by key, then by id, and leaves the input alone", () => {
    const items = [
      { id: "z", position: "b" },
      { id: "a", position: "c" },
      { id: "m", position: "b" },
      { id: "q", position: "B" },
    ];
    const sorted = sortByPosition(items);
    expect(sorted.map((item) => item.id)).toEqual(["q", "m", "z", "a"]);
    expect(items[0].id).toBe("z");
  });

  test("uses plain text order, so digits sort before capitals before small letters on every device", () => {
    expect(sortByPosition([{ id: "1", position: "a" }, { id: "2", position: "A" }, { id: "3", position: "9" }]).map((item) => item.id)).toEqual(["3", "2", "1"]);
  });
});
