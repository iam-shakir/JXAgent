import { z } from "zod";
import type { ZodError, ZodType } from "zod";

import type { Provenance, ToolResult } from "./types";

export function builtinProvenance(tool: string, origin?: string): Provenance {
  return origin === undefined ? { tool, kind: "builtin" } : { tool, kind: "builtin", origin };
}

export function connectorProvenance(tool: string, origin: string): Provenance {
  return { tool, kind: "connector", origin };
}

export function toolOk(content: string, provenance: Provenance, spendUsd?: number): ToolResult {
  return spendUsd === undefined ? { content, provenance } : { content, provenance, spendUsd };
}

/**
 * A failure that still cost money. A provider throws this when the call was billed even though it
 * failed, so the runtime's spend cap counts it instead of losing it.
 */
export class MeteredProviderError extends Error {
  constructor(
    message: string,
    readonly spendUsd: number,
  ) {
    super(message);
    this.name = "MeteredProviderError";
  }
}

/** The charge a thrown error reports, if it reports one. Never invents a figure. */
export function meteredSpendOf(error: unknown): number | undefined {
  const value = (error as { spendUsd?: unknown } | null | undefined)?.spendUsd;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * `spendUsd` on an error is reported only when the backend says the failed call was billed. A
 * failure that cost nothing carries no figure, so the runtime's accounting stays truthful.
 */
export function toolError(content: string, provenance: Provenance, spendUsd?: number): ToolResult {
  return spendUsd === undefined
    ? { content, isError: true, provenance }
    : { content, isError: true, provenance, spendUsd };
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Field-by-field text a model can act on, in the style of @forge/agent-spec's `describeSpecErrors`. */
export function describeInputFailure(tool: string, error: ZodError): string {
  const lines = error.issues.map((issue) => {
    const path = issue.path.join(".");
    return `- ${path === "" ? "(input)" : path}: ${issue.message}`;
  });
  return [`Invalid input for tool "${tool}":`, ...lines].join("\n");
}

/** The argument names the schema expects, so a model can correct itself in one step. */
export function describeInputShape(schema: ZodType): string {
  try {
    const json = z.toJSONSchema(schema, { io: "input" }) as {
      properties?: Record<string, unknown>;
      required?: readonly string[];
    };
    const required = new Set(json.required ?? []);
    const names = Object.keys(json.properties ?? {});
    if (names.length === 0) return "";
    return `expected arguments: ${names.map((name) => (required.has(name) ? name : `${name}?`)).join(", ")}`;
  } catch {
    return "";
  }
}
