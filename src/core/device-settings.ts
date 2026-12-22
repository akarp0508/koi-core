import { z } from "zod";

/**
 * Settings that belong to this device and must not sync: window size, the chosen vault folder, ...
 * It is a SingleValue kept in the device's own config folder.
 */
export { SingleValue as DeviceSettings } from "./single-value.js";

/** The settings koi-core itself keeps per device: where the vault folder is, and this device's id. */
export const vaultLocationSchema = z.object({
  /** What the platform needs to reopen the folder: a path on desktop, an address on Android. */
  folder: z.string().optional(),
  /** Names this device's files in the vault, e.g. "laptop-7f3a". Created once, on first need. */
  deviceId: z.string().optional(),
});
