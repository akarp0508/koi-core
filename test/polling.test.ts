// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LOG_CHECKS_KEY, startPolling } from "../src/internals";

let visibility: DocumentVisibilityState = "visible";
const show = (state: DocumentVisibilityState) => {
  visibility = state;
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
  localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("checks every interval while visible, not while hidden, and once at once when shown again", async () => {
  const check = vi.fn(async () => {});
  const stop = startPolling("tasks", 3000, check);
  await vi.advanceTimersByTimeAsync(6000);
  expect(check).toHaveBeenCalledTimes(2);

  show("hidden");
  await vi.advanceTimersByTimeAsync(30_000);
  expect(check).toHaveBeenCalledTimes(2);

  show("visible");
  await vi.advanceTimersByTimeAsync(0);
  expect(check).toHaveBeenCalledTimes(3);

  stop();
  show("hidden");
  show("visible");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(check).toHaveBeenCalledTimes(3);
});

test("a failed check doesn't stop the next one", async () => {
  const check = vi.fn(async () => {
    throw new Error("disk gone");
  });
  const stop = startPolling("tasks", 1000, check);
  await vi.advanceTimersByTimeAsync(3000);
  expect(check).toHaveBeenCalledTimes(3);
  stop();
});

test("with the log key set, each check's time is logged", async () => {
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  localStorage.setItem(LOG_CHECKS_KEY, "1");
  const stop = startPolling("notes", 1000, async () => {});
  await vi.advanceTimersByTimeAsync(1000);
  expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[koi-core\] check notes: \d+ ms$/));
  stop();
});

test("a run of failing checks is logged once, and again when checks work again", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  let fail = true;
  const stop = startPolling("tasks", 3000, async () => {
    if (fail) throw new Error("The folder is gone");
  });
  await vi.advanceTimersByTimeAsync(9000);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0][0]).toBe("[koi-core] check tasks failed, trying again every 3 s:");
  fail = false;
  await vi.advanceTimersByTimeAsync(6000);
  expect(info).toHaveBeenCalledTimes(1);
  expect(info).toHaveBeenCalledWith("[koi-core] check tasks works again");
  stop();
});
