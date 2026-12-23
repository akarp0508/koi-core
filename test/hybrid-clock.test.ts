import { describe, expect, test } from "vitest";
import { HybridClock, cleanDeviceName, makeDeviceId, readStamp } from "../src/internals";

describe("HybridClock", () => {
  test("stamps grow with the time, and sort as plain strings", () => {
    let now = 1000;
    const clock = new HybridClock("a", () => now);
    const first = clock.next();
    now = 2000;
    const second = clock.next();
    expect(second > first).toBe(true);
    expect(readStamp(second)).toEqual({ time: 2000, counter: 0 });
  });

  test("in the same millisecond, or when the clock goes back, the counter grows", () => {
    let now = 5000;
    const clock = new HybridClock("a", () => now);
    const first = clock.next();
    const second = clock.next();
    now = 4000; // the system clock jumped back
    const third = clock.next();
    expect(first < second && second < third).toBe(true);
    expect(readStamp(third)).toEqual({ time: 5000, counter: 2 });
  });

  test("after observing a stamp from a device whose clock is ahead, new stamps come after it", () => {
    const ahead = new HybridClock("fast", () => 9_000_000).next();
    const clock = new HybridClock("slow", () => 1000);
    clock.observe(ahead);
    expect(clock.next() > ahead).toBe(true);
  });

  test("the device id breaks ties between two devices", () => {
    const a = new HybridClock("a", () => 1).next();
    const b = new HybridClock("b", () => 1).next();
    expect(a).not.toBe(b);
    expect(a < b).toBe(true);
  });

  test("readStamp rejects text that isn't a stamp", () => {
    expect(readStamp("yesterday")).toBeUndefined();
  });
});

describe("device ids", () => {
  test("a readable part plus four random characters", () => {
    expect(makeDeviceId("My Laptop")).toMatch(/^my-laptop-[0-9a-f]{4}$/);
  });

  test("the name is cleaned for file names", () => {
    expect(cleanDeviceName("  Café's PC (2)  ")).toBe("cafe-s-pc-2");
    expect(cleanDeviceName("a-very-long-host-name-that-goes-on")).toBe("a-very-long-host-name-th");
    expect(cleanDeviceName("???")).toBe("device");
  });
});
