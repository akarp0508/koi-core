// koi-core's command line (the `koi-core` command). See `usage` below.
import { resolve } from "node:path";
import { android, build, createApp, dev, eject, prepare, web } from "./commands.js";

const usage = `Usage: koi-core <command>

  new <folder> [--title "My App"] [--id dev.example.app] [--no-install]   create an app
  dev                       run the app on desktop (makes .koi/ first)
  build                     build the desktop app
  android init|dev|build    the same for Android (init once, needs the Android SDK);
                            dev uses the USB cable; more options go to the Tauri CLI
  prepare                   only make .koi/ (the Tauri project, page and entry)
  eject                     write those files into the app for good, to edit them by hand`;

/** Takes `--flag value` out of `args`; gives the value, or undefined if the flag isn't there. */
function takeOption(args: string[], flag: string): string | undefined {
  const at = args.indexOf(flag);
  if (at === -1) return undefined;
  const [, value] = args.splice(at, 2);
  if (value === undefined) throw new Error(`${flag} needs a value`);
  return value;
}

export async function main(argv: string[]): Promise<void> {
  const [command, ...args] = argv;
  const here = process.cwd();
  switch (command) {
    case "new": {
      const title = takeOption(args, "--title");
      const id = takeOption(args, "--id");
      const install = !args.includes("--no-install");
      const rest = args.filter((arg) => arg !== "--no-install");
      if (rest.length !== 1) throw new Error(usage);
      return createApp(rest[0], { title, id, install });
    }
    case "dev":
      return dev(here);
    case "build":
      return build(here);
    case "android": {
      const action = args[0];
      if (action !== "init" && action !== "dev" && action !== "build") throw new Error(usage);
      return android(here, action, args.slice(1));
    }
    case "prepare":
      await prepare(here);
      return;
    case "eject":
      return eject(here);
    case "web": {
      // Called by Tauri before dev and build: `koi-core web dev|build <app folder>`.
      const [mode, appDir] = args;
      if ((mode !== "dev" && mode !== "build") || !appDir) throw new Error(usage);
      return web(resolve(appDir), mode); // given relative to .koi/, where Tauri runs it
    }
    default:
      throw new Error(usage);
  }
}
