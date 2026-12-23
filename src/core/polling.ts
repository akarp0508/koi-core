// Checking for changes every few seconds, but not while the app is hidden (in the background, or the screen
// is off): that is where polling would cost battery for nothing. When the app shows again, it checks at once.

/** Set this localStorage key to "1" to log how long each check takes (e.g. to measure it on a phone). */
export const LOG_CHECKS_KEY = "koi-core.log-checks";

/** True while the page is hidden. Outside a browser (tests in Node) it is never hidden. */
export function pageHidden(): boolean {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

function loggingChecks(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(LOG_CHECKS_KEY) === "1";
  } catch {
    return false; // storage not allowed: no logging
  }
}

/**
 * Runs `check` every `intervalMs` while the page is visible, and once when it becomes visible again.
 * A failed check is not fatal: the next one tries again (the first failure of a run, and the recovery, are logged). `label` names it in the log. Gives a function that stops.
 */
export function startPolling(label: string, intervalMs: number, check: () => Promise<unknown>): () => void {
  // Whether the last check failed: a run of failures is logged once, and again when checks work again.
  let failing = false;
  const run = async () => {
    const started = performance.now();
    try {
      await check();
      if (failing) console.info(`[koi-core] check ${label} works again`);
      failing = false;
    } catch (error) {
      // Tried again next time; said once, so a vault that went away (unplugged, permission lost) isn't silent.
      if (!failing) console.warn(`[koi-core] check ${label} failed, trying again every ${Math.round(intervalMs / 1000)} s:`, error);
      failing = true;
    }
    if (loggingChecks()) console.info(`[koi-core] check ${label}: ${Math.round(performance.now() - started)} ms`);
  };
  const timer = setInterval(() => {
    if (!pageHidden()) void run();
  }, intervalMs);
  const onVisibility = () => {
    if (!pageHidden()) void run();
  };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  return () => {
    clearInterval(timer);
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
  };
}
