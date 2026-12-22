import { afterEach, expect, test } from "vitest";
import { androidDeviceName, modelFromUserAgent } from "../src/android/device-name";

test("the model is read from an Android web view's user agent", () => {
  const ua = "Mozilla/5.0 (Linux; Android 16; Pixel 8 Build/AP4A.250105.002; wv) AppleWebKit/537.36";
  expect(modelFromUserAgent(ua)).toBe("Pixel 8");
  expect(modelFromUserAgent("Mozilla/5.0 (Linux; Android 16; 24129PN74G) AppleWebKit/537.36")).toBe("24129PN74G");
});

test("a hidden or missing model gives undefined", () => {
  expect(modelFromUserAgent("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36")).toBeUndefined();
  expect(modelFromUserAgent("Mozilla/5.0 (X11; Linux x86_64)")).toBeUndefined();
});

afterEach(() => {
  delete (globalThis as { koiDevice?: unknown }).koiDevice;
});

test("the name from Settings, given by koi-core's activity, comes first", async () => {
  (globalThis as { koiDevice?: unknown }).koiDevice = { name: () => " POCO X6 5G " };
  expect(await androidDeviceName()).toBe("POCO X6 5G");
});
