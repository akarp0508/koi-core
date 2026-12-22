import { z } from "zod";
import type { FileSystem } from "./file-system.js";
import { FileNotFoundError } from "./file-system.js";
import { OneAtATime } from "./one-at-a-time.js";

/**
 * Settings that belong to this device and must not sync: window size, the
 * chosen vault folder, ... One typed object saved as one JSON file.
 * The schema supplies the defaults, e.g. z.object({ theme: z.string().default("light") }).
 */
export class DeviceSettings<T extends object> {
  private fileSystem: FileSystem;
  private schema: z.ZodType<T>;
  private file: string;
  private values: T;
  // Updates run one at a time, so two at once both keep their changes.
  private updates = new OneAtATime();
  /** Why the saved file was ignored (the defaults are in use), or undefined if all is well. */
  problem: string | undefined;

  private constructor(fileSystem: FileSystem, schema: z.ZodType<T>, file: string, values: T, problem?: string) {
    this.fileSystem = fileSystem;
    this.schema = schema;
    this.file = file;
    this.values = values;
    this.problem = problem;
  }

  /**
   * Loads the settings from `file` in the given folder. A missing file gives the defaults;
   * a broken one gives the defaults too, with `problem` set (the file stays until the next update).
   */
  static async open<T extends object>(
    fileSystem: FileSystem,
    schema: z.ZodType<T>,
    file = "settings.json",
  ): Promise<DeviceSettings<T>> {
    const defaults = schema.safeParse({});
    if (!defaults.success) {
      throw new Error('The settings schema must accept {} (give every field a .default(...) or make it optional)');
    }
    let text: string;
    try {
      text = await fileSystem.readText(file);
    } catch (error) {
      if (error instanceof FileNotFoundError) return new DeviceSettings(fileSystem, schema, file, defaults.data);
      throw error;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return new DeviceSettings(fileSystem, schema, file, defaults.data, `${file} is not valid JSON`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      const reason = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
      return new DeviceSettings(fileSystem, schema, file, defaults.data, `${file}: ${reason}`);
    }
    return new DeviceSettings(fileSystem, schema, file, parsed.data);
  }

  /** The current settings. A new object after every update, so it is safe to compare by identity. */
  get(): T {
    return this.values;
  }

  /** Changes only the given settings and saves. Throws, and changes nothing, if the result is invalid. */
  update(changes: Partial<T>): Promise<void> {
    return this.updates.run(async () => {
      const result = this.schema.safeParse({ ...this.values, ...changes }); // merged inside our turn
      if (!result.success) {
        throw new Error(result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
      }
      // Temp file then rename, so the file is never half-written.
      const tempFile = `${this.file}.tmp`;
      await this.fileSystem.writeText(tempFile, JSON.stringify(result.data, null, 2) + "\n");
      await this.fileSystem.rename(tempFile, this.file);
      this.values = result.data;
      this.problem = undefined; // the bad file has been replaced
    });
  }
}

/** The settings koi-core itself keeps per device: where the vault folder is. */
export const vaultLocationSchema = z.object({
  /** What the platform needs to reopen the folder: a path on desktop, an address on Android. */
  folder: z.string().optional(),
});
