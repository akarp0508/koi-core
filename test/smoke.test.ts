import { expect, test } from "vitest";
import * as koiCore from "../src/index";

test("the package entry point loads", () => {
  expect(koiCore).toBeDefined();
});
