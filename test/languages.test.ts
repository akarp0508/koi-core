import { expect, test } from "vitest";
import { languageToShow } from "../src/internals";

test("the app's override wins, else the all-apps language, and English when the app lacks it", () => {
  expect(languageToShow(["en", "pl"], "", "pl")).toBe("pl");
  expect(languageToShow(["en", "pl"], "en", "pl")).toBe("en"); // this app overrides
  expect(languageToShow(["pl"], "pl", "en")).toBe("pl");
  expect(languageToShow([], "", "pl")).toBe("en"); // the app has only English
  expect(languageToShow(["pl"], "", "de")).toBe("en");
});
