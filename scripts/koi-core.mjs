#!/usr/bin/env node
// The `koi-core` command. The work is in src/cli/ (built to dist/cli/); run `koi-core` for the usage.
import { main } from "../dist/cli/index.js";

main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
