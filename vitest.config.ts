import { defineConfig } from "vitest/config";

// The tests are in test/. The template's test only runs inside an app made from it (it imports koi-core by name).
export default defineConfig({
  test: { include: ["test/**/*.test.{ts,tsx}"] },
  // One React, also when koi-ui is linked from a local folder (which has its own copy).
  resolve: { dedupe: ["react", "react-dom"] },
});
