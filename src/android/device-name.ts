/** Given to the page by the main activity koi-core generates for Android apps. */
interface KoiDevice {
  name(): string;
}

/**
 * The phone's name, the readable start of its device id: the name from Settings > About
 * (e.g. "POCO X6 5G", given by koi-core's main activity), else the model from the web view's
 * user agent ("Mozilla/5.0 (Linux; Android 16; Pixel 8 Build/...; wv)" gives "Pixel 8").
 */
export async function androidDeviceName(): Promise<string> {
  const koiDevice = (globalThis as { koiDevice?: KoiDevice }).koiDevice;
  const named = koiDevice?.name().trim();
  return named || modelFromUserAgent(navigator.userAgent) || "android";
}

/** The model in an Android user agent, or undefined if it has none (some browsers hide it as "K"). */
export function modelFromUserAgent(userAgent: string): string | undefined {
  const match = /Android [^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/.exec(userAgent);
  const model = match?.[1].trim();
  if (!model || model === "K" || model === "wv") return undefined;
  return model;
}
