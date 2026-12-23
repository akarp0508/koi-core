// A stand-in for the Android plugin's storage: entries are named by content addresses
// (not paths), a duplicate name gets a number added, and the address of a replaced file stops working.
import type { FsUri } from "tauri-plugin-android-fs-api";

interface Entry {
  name: string;
  type: "Dir" | "File";
  parent: string | undefined;
  text: string;
  modified: number;
}

export class FakeAndroidStorage {
  private entries = new Map<string, Entry>();
  private counter = 0;
  /** How many times a folder was listed. */
  readDirCalls = 0;
  /** While set, listing any folder fails, like a provider that is not responding. */
  failListings = false;
  /** How the storage answers an append: does it, refuses it, or (like some providers) overwrites instead. */
  append: "works" | "throws" | "overwrites" = "works";
  /** How many appends were asked for. */
  appendCalls = 0;
  readonly root: FsUri;

  constructor() {
    this.root = this.add("picked", "Dir", undefined);
  }

  private add(name: string, type: "Dir" | "File", parent: string | undefined, text = ""): FsUri {
    const uri = `content://fake/${++this.counter}`;
    this.entries.set(uri, { name, type, parent, text, modified: Date.now() });
    return { uri, documentTopTreeUri: null };
  }

  private entry(uri: FsUri | string | URL): Entry {
    const found = this.entries.get(typeof uri === "object" && "uri" in uri ? uri.uri : String(uri));
    if (!found) throw new Error("No such entry (the address is no longer valid)");
    return found;
  }

  private children(parentUri: string) {
    return [...this.entries.entries()].filter(([, entry]) => entry.parent === parentUri);
  }

  /** Finds or creates the folders of a relative path below `base`. Returns the last folder's address. */
  private dirs(base: FsUri, segments: string[]): FsUri {
    let current = base;
    for (const name of segments) {
      const existing = this.children(current.uri).find(([, entry]) => entry.type === "Dir" && entry.name === name);
      current = existing ? { uri: existing[0], documentTopTreeUri: null } : this.add(name, "Dir", current.uri);
    }
    return current;
  }

  // What the code under test calls (same names as the plugin).
  api = {
    readDir: async (uri: FsUri) => {
      this.readDirCalls++;
      if (this.failListings) throw new Error("The provider is not responding");
      if (this.entry(uri).type !== "Dir") throw new Error("Not a directory");
      return this.children(uri.uri).map(([childUri, entry]) => ({
        type: entry.type,
        name: entry.name,
        lastModified: new Date(entry.modified),
        uri: { uri: childUri, documentTopTreeUri: null },
      }));
    },
    readTextFile: async (uri: FsUri) => this.entry(uri).text,
    writeTextFile: async (uri: FsUri, text: string, options?: { append?: boolean }) => {
      const entry = this.entry(uri);
      if (options?.append) {
        this.appendCalls++;
        if (this.append === "throws") throw new Error("This provider does not support append mode");
      }
      entry.text = options?.append && this.append === "works" ? entry.text + text : text;
      entry.modified = Date.now();
    },
    copyFile: async (source: FsUri, target: FsUri) => {
      const to = this.entry(target);
      to.text = this.entry(source).text;
      to.modified = Date.now();
    },
    removeFile: async (uri: FsUri) => {
      this.entry(uri);
      this.entries.delete(uri.uri);
    },
    createNewFile: async (base: FsUri, relativePath: string, _mimeType: string | null) => {
      const parts = relativePath.split("/");
      const name = parts.pop()!;
      const folder = this.dirs(base, parts);
      const taken = new Set(this.children(folder.uri).map(([, entry]) => entry.name));
      let unique = name;
      for (let n = 1; taken.has(unique); n++) unique = `${name} (${n})`; // like Android does
      return this.add(unique, "File", folder.uri);
    },
    createDir: async (base: FsUri, relativePath: string) => this.dirs(base, relativePath.split("/").filter(Boolean)),
  };

  /** Simulates sync replacing a file from outside: the old address becomes invalid. */
  replaceFile(folderPath: string, name: string, text: string): void {
    const folder = this.dirs(this.root, folderPath.split("/").filter(Boolean));
    const old = this.children(folder.uri).find(([, entry]) => entry.name === name);
    if (old) this.entries.delete(old[0]);
    this.add(name, "File", folder.uri, text);
  }
}
