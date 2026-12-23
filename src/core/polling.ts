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
 * A failed check is not fatal: the next one tries again. `label` names it in the log. Gives a function that stops.
 */
export function startPolling(label: string, intervalMs: number, check: () => Promise<unknown>): () => void {
  const run = async () => {
    const started = performance.now();
    try {
      await check();
    } catch {
      // tried again next time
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
