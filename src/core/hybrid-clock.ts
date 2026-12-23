/**
 * A change's timestamp, e.g. "000001766400000000-000003-laptop-7f3a": the time in milliseconds,
 * a counter, and the device id. Fixed-width numbers, so comparing two stamps as plain strings
 * gives their order, and the device id at the end means two stamps are never equal.
 */
export type Stamp = string;

const TIME_DIGITS = 18;
const COUNTER_DIGITS = 6;

function makeStamp(time: number, counter: number, deviceId: string): Stamp {
  return `${String(time).padStart(TIME_DIGITS, "0")}-${String(counter).padStart(COUNTER_DIGITS, "0")}-${deviceId}`;
}

/**
 * The stamp of seed data (starting records an app declares): older than any real change, so a seed never
 * wins over an edit or a delete made on any device. Every device writes the same one, so seeds never conflict.
 */
export const SEED_STAMP: Stamp = makeStamp(0, 0, "seed");

/** The time and counter of a stamp, or undefined if it isn't one. */
export function readStamp(stamp: string): { time: number; counter: number } | undefined {
  const match = /^(\d{18})-(\d{6})-.+$/.exec(stamp);
  if (!match) return undefined;
  return { time: Number(match[1]), counter: Number(match[2]) };
}

/**
 * A "hybrid logical clock": gives stamps that always grow on this device, even if the system clock
 * jumps back, and that come after every stamp this device has seen from others. So a change made
 * after reading another device's change always wins over it, even when that device's clock is ahead.
 */
export class HybridClock {
  private deviceId: string;
  private now: () => number;
  private time = 0;
  private counter = 0;

  /** `now` gives the system time in milliseconds; tests pass their own. */
  constructor(deviceId: string, now: () => number = Date.now) {
    this.deviceId = deviceId;
    this.now = now;
  }

  /** A new stamp for a change made on this device. */
  next(): Stamp {
    const wall = this.now();
    if (wall > this.time) {
      this.time = wall;
      this.counter = 0;
    } else {
      this.counter++; // same millisecond, or the clock went back: count on from the last stamp
    }
    return makeStamp(this.time, this.counter, this.deviceId);
  }

  /** Takes note of a stamp from another device, so later stamps from this one come after it. */
  observe(stamp: Stamp): void {
    const seen = readStamp(stamp);
    if (!seen) return;
    if (seen.time > this.time || (seen.time === this.time && seen.counter > this.counter)) {
      this.time = seen.time;
      this.counter = seen.counter;
    }
  }
}
