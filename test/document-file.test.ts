import { describe, expect, test } from "vitest";
import { formatDocument, parseDocument } from "../src/internals";

describe("parseDocument", () => {
  test("splits the header fields from the body, which is kept exactly", () => {
    const text = "---\ntitle: Apple\ntags: [tech, us]\n---\n\n# Notes\n\nSome text.\n";
    expect(parseDocument(text)).toEqual({ fields: { title: "Apple", tags: ["tech", "us"] }, body: "\n# Notes\n\nSome text.\n" });
  });

  test("a file without a header is all body", () => {
    expect(parseDocument("Just text\n")).toEqual({ fields: {}, body: "Just text\n" });
    expect(parseDocument("")).toEqual({ fields: {}, body: "" });
  });

  test("an empty header, no body, Windows line endings and a byte order mark all work", () => {
    expect(parseDocument("---\n---\nbody")).toEqual({ fields: {}, body: "body" });
    expect(parseDocument("---\ntitle: x\n---")).toEqual({ fields: { title: "x" }, body: "" });
    expect(parseDocument("\uFEFF---\r\ntitle: x\r\n---\r\nbody\r\n")).toEqual({ fields: { title: "x" }, body: "body\r\n" });
  });

  test("a --- line inside the body, or a horizontal rule, is not a second header", () => {
    expect(parseDocument("---\ntitle: x\n---\nabove\n---\nbelow\n").body).toBe("above\n---\nbelow\n");
  });

  test("says what is wrong with a header that is not closed or not YAML fields", () => {
    expect(() => parseDocument("---\ntitle: x\nno end")).toThrow("never closed");
    expect(() => parseDocument("---\ntitle: [unclosed\n---\n")).toThrow("not valid YAML");
    expect(() => parseDocument("---\n- a\n- b\n---\n")).toThrow("list of fields");
    expect(() => parseDocument("---\njust text\n---\n")).toThrow("list of fields");
  });
});

describe("formatDocument", () => {
  test("writes the header, then the body untouched, and reads back the same", () => {
    const fields = { title: "A: tricky title", tags: ["a", "b"], notes: "line one\nline two" };
    const body = "\n# Heading\n\nText with --- inside\n";
    const text = formatDocument(fields, body);
    expect(text.startsWith("---\n")).toBe(true);
    expect(parseDocument(text)).toEqual({ fields, body });
  });

  test("with no fields the header is empty", () => {
    expect(formatDocument({}, "hello")).toBe("---\n---\nhello");
    expect(parseDocument(formatDocument({}, "hello"))).toEqual({ fields: {}, body: "hello" });
  });
});
