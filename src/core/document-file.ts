import { parse, stringify } from "yaml";

/** A document file split into its header fields and its Markdown body. */
export interface ParsedDocument {
  fields: Record<string, unknown>;
  body: string;
}

const FENCE = "---";

/**
 * Splits `---`-fenced front matter from the body:
 *
 *   ---
 *   title: Apple
 *   tags: [tech]
 *   ---
 *   The body, exactly as written.
 *
 * A file without a header is all body. Throws an Error saying what is wrong with a header that is
 * not closed or not YAML.
 */
export function parseDocument(text: string): ParsedDocument {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text; // a byte order mark some editors add
  const firstLineEnd = source.indexOf("\n");
  const firstLine = firstLineEnd === -1 ? source : source.slice(0, firstLineEnd);
  if (firstLine.trimEnd() !== FENCE) return { fields: {}, body: source };

  // Find the closing fence: a line that is exactly "---".
  let lineStart = firstLineEnd + 1;
  while (lineStart > 0 && lineStart <= source.length) {
    const lineEnd = source.indexOf("\n", lineStart);
    const line = source.slice(lineStart, lineEnd === -1 ? source.length : lineEnd);
    if (line.trimEnd() === FENCE) {
      const header = source.slice(firstLineEnd + 1, lineStart);
      const body = lineEnd === -1 ? "" : source.slice(lineEnd + 1);
      return { fields: parseHeader(header), body };
    }
    if (lineEnd === -1) break;
    lineStart = lineEnd + 1;
  }
  throw new Error("the header starts with --- but is never closed with ---");
}

function parseHeader(header: string): Record<string, unknown> {
  if (header.trim() === "") return {};
  let value: unknown;
  try {
    value = parse(header);
  } catch (error) {
    throw new Error(`the header is not valid YAML (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("the header must be a list of fields (key: value)");
  return value as Record<string, unknown>;
}

/** The file text for some fields and a body. The body is written exactly as given. */
export function formatDocument(fields: Record<string, unknown>, body: string): string {
  const header = Object.keys(fields).length === 0 ? "" : stringify(fields);
  return `${FENCE}\n${header}${FENCE}\n${body}`;
}
