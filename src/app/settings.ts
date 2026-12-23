/** The values `koi-core dev/build` needs to generate the app's Tauri project. */
export interface KoiAppSettings {
  /** The app's folder in the vault, and its package name, e.g. "tasks". Lower case, digits, dashes. */
  name: string;
  /** The name shown to people, e.g. "Tasks". Default: `name`. */
  title?: string;
  /** The app id on the system and in app stores, e.g. "dev.example.tasks". Default: `dev.koi.<name>`. */
  id?: string;
  /** The desktop window's size at the first start. Default 1100 x 720. */
  window?: { width?: number; height?: number };
  /** True when the app offers tools to agents (it passed `tools`): its Tauri project then gets the agent server. */
  ai?: boolean;
  /** True (the default when `ai` is true) for the in-app chat; false leaves out its Rust code and its button. */
  chat?: boolean;
  /** True when the app fetches from websites (`network: true`): its Tauri project then gets the http plugin. */
  network?: boolean;
}

/** Where createKoiApp leaves its settings, so the koi-core command can read them after loading data.ts. */
export const SETTINGS_KEY = "__koiCoreAppSettings";
