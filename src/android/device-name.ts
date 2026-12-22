/**
 * The phone's model, the readable start of its device id. Android offers no call for it without
 * native code, but the web view's user agent usually contains it:
 * "Mozilla/5.0 (Linux; Android 16; Pixel 8 Build/...; wv) ..." gives "Pixel 8".
 */
export async function androidDeviceName(): Promise<string> {
  return modelFromUserAgent(navigator.userAgent) ?? "android";
}

/** The model in an Android user agent, or undefined if it has none (some browsers hide it as "K"). */
export function modelFromUserAgent(userAgent: string): string | undefined {
  const match = /Android [^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/.exec(userAgent);
  const model = match?.[1].trim();
  if (!model || model === "K" || model === "wv") return undefined;
  return model;
}
