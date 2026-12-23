import { z } from "zod";
import { FileNotFoundError, type FileSystem } from "./file-system.js";
import { startPolling } from "./polling.js";

/**
 * A theme file in the vault's shared area, `.koi-core/shared/themes/<id>.json`, for every app:
 *   { "name": "forest", "base": "dark", "tokens": { "--bg": "#0f1a14", "--accent": "#5fd38d" } }
 * A name of a built-in theme overrides its colours; a new name adds a theme. Which tokens and colours
 * are used is checked by koi-ui when it turns the files into CSS.
 */
export const themeFileSchema = z.object({
  name: z.string(),
  base: z.enum(["light", "dark"]).optional(),
  tokens: z.record(z.string(), z.string()),
});

export type ThemeFileData = z.infer<typeof themeFileSchema>;

/** The folder of the theme files inside the vault's shared area. */
export const THEMES_FOLDER = "themes";

export interface LoadedThemes {
  themes: ThemeFileData[];
  /** Files that aren't valid theme files, and why. */
  problems: { file: string; reason: string }[];
}

/**
 * The theme files of a vault, kept up to date: re-reads the folder every few seconds while started, and only
 * the files that changed. The files are plain JSON, one per theme, so people (and agents) can edit them.
 */
export class LiveThemes {
  private snapshot: LoadedThemes = { themes: [], problems: [] };
  private read = new Map<string, { modified: number; result: ThemeFileData | string }>();
  private listeners = new Set<() => void>();
  private stopPolling: (() => void) | undefined;
  private checking = false;

  constructor(private fs: FileSystem, private intervalMs = 3000) {}

  /** Reads the folder, then keeps checking it. */
  async start(): Promise<void> {
    await this.refresh();
    this.stopPolling ??= startPolling("themes", this.intervalMs, () => this.refresh());
  }

  stop(): void {
    this.stopPolling?.();
    this.stopPolling = undefined;
  }

  getSnapshot(): LoadedThemes {
    return this.snapshot;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Reads what changed since the last check. */
  async refresh(): Promise<void> {
    if (this.checking) return;
    this.checking = true;
    try {
      const files = (await this.list()).filter((entry) => entry.kind === "file" && entry.name.endsWith(".json"));
      let changed = files.length !== this.read.size;
      const next = new Map<string, { modified: number; result: ThemeFileData | string }>();
      for (const file of files) {
        const known = this.read.get(file.name);
        if (known && known.modified === file.modified) {
          next.set(file.name, known);
          continue;
        }
        next.set(file.name, { modified: file.modified, result: await this.readTheme(file.name) });
        changed = true;
      }
      this.read = next;
      if (changed) this.publish();
    } finally {
      this.checking = false;
    }
  }

  private async list() {
    try {
      return await this.fs.list(THEMES_FOLDER);
    } catch (error) {
      if (error instanceof FileNotFoundError) return []; // no themes yet
      throw error;
    }
  }

  /** A theme, or what is wrong with the file. */
  private async readTheme(name: string): Promise<ThemeFileData | string> {
    let json: unknown;
    try {
      json = JSON.parse(await this.fs.readText(`${THEMES_FOLDER}/${name}`));
    } catch (error) {
      return error instanceof SyntaxError ? "not valid JSON" : String(error);
    }
    const parsed = themeFileSchema.safeParse(json);
    return parsed.success ? parsed.data : "not a theme file (needs a name and tokens)";
  }

  private publish(): void {
    const snapshot: LoadedThemes = { themes: [], problems: [] };
    for (const [file, { result }] of [...this.read].sort(([a], [b]) => a.localeCompare(b))) {
      if (typeof result === "string") snapshot.problems.push({ file: `${THEMES_FOLDER}/${file}`, reason: result });
      else snapshot.themes.push(result);
    }
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}
