import { expect, test } from "vitest";
import * as koiCore from "../src/internals";

test("the package entry point loads", () => {
  expect(koiCore).toBeDefined();
});
