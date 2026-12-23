import { defineConfig } from "vitest/config";

// The tests are in test/. The template's test only runs inside an app made from it (it imports koi-core by name).
export default defineConfig({
  test: { include: ["test/**/*.test.{ts,tsx}"] },
});
