/** Small JSON helpers shared by the reply parser and the grant constraint. */

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The first `{` to the last `}`, so a model that wraps its JSON in prose or a code fence still
 * parses. It does not try to balance braces: the shape check that follows rejects anything odd.
 */
export function extractJson(text: string): string | undefined {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  return text.slice(start, end + 1);
}

export function snippet(text: string, max = 200): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length > max ? `${collapsed.slice(0, max)}...` : collapsed;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
