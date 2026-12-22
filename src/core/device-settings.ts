import { z } from "zod";

/**
 * Settings that belong to this device and must not sync: window size, the chosen vault folder, ...
 * It is a SingleValue kept in the device's own config folder.
 */
export { SingleValue as DeviceSettings } from "./single-value.js";

/** The settings koi-core itself keeps per device: where the vault folder is. */
export const vaultLocationSchema = z.object({
  /** What the platform needs to reopen the folder: a path on desktop, an address on Android. */
  folder: z.string().optional(),
});
