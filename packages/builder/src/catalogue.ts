import type { PermissionLevel } from "@forge/agent-spec";
import { createDefaultTools, toModelToolSpecs, ToolRegistry, type ToolDefinition } from "@forge/tools";

import { isRecord } from "./json";

/** One entry of the real tool catalogue: what exists, and the level a grant must reach. */
export interface CatalogueTool {
  name: string;
  /** The level the tool itself declares. A grant below it never resolves against the registry. */
  level: PermissionLevel;
  description: string;
}

export interface ToolCatalogue {
  readonly tools: readonly CatalogueTool[];
  has(name: string): boolean;
  get(name: string): CatalogueTool | undefined;
  /** The names, in catalogue order, for feedback text. */
  names(): string[];
}

/** read < write < spend, mirroring @forge/tools. A grant must reach the tool's own level. */
const RANK: Record<PermissionLevel, number> = { read: 0, write: 1, spend: 2 };
const LEVELS: readonly PermissionLevel[] = ["read", "write", "spend"];

function asLevel(value: unknown): PermissionLevel | undefined {
  return typeof value === "string" && (LEVELS as readonly string[]).includes(value)
    ? (value as PermissionLevel)
    : undefined;
}

/**
 * The catalogue the builder constrains to. It is built from the same definitions the runtime
 * invokes, so a spec this catalogue accepts is a spec the tool layer can actually run.
 */
export function createToolCatalogue(
  definitions: readonly ToolDefinition[] = createDefaultTools(),
): ToolCatalogue {
  const registry = new ToolRegistry(definitions);
  const tools: CatalogueTool[] = toModelToolSpecs(registry.list()).map((spec) => ({
    name: spec.name,
    level: spec.permission,
    description: spec.description,
  }));
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  return {
    tools,
    has: (name) => byName.has(name),
    get: (name) => byName.get(name),
    names: () => tools.map((tool) => tool.name),
  };
}

export interface ConstraintReport {
  /** The candidate spec with its grants repaired, or the input unchanged when it had no grants. */
  candidate: unknown;
  /** Tool names the model asked for that no tool defines. Removed, and reported back to the model. */
  dropped: string[];
  /** Grants the model set below the tool's own level, raised to the level the tool needs. */
  raised: { tool: string; from: PermissionLevel; to: PermissionLevel }[];
}

/**
 * The builder's guard against a spec naming a tool that does not exist: a generated spec silently
 * loses the capability, because the runtime only offers tools it can resolve. Grants for unknown
 * tools are dropped and grants below a tool's level are raised, and both are reported so the retry
 * feedback can say exactly what changed.
 */
export function constrainGrants(candidate: unknown, catalogue: ToolCatalogue): ConstraintReport {
  const dropped: string[] = [];
  const raised: ConstraintReport["raised"] = [];
  if (!isRecord(candidate) || !Array.isArray(candidate.tools)) return { candidate, dropped, raised };

  const kept: unknown[] = [];
  for (const entry of candidate.tools) {
    const name = isRecord(entry) && typeof entry.tool === "string" ? entry.tool : undefined;
    if (name === undefined) {
      // Not a grant shape at all: leave it for schema validation to report in full.
      kept.push(entry);
      continue;
    }
    const tool = catalogue.get(name);
    if (tool === undefined) {
      dropped.push(name);
      continue;
    }
    const requested = (isRecord(entry) ? asLevel(entry.level) : undefined) ?? tool.level;
    const level = RANK[requested] >= RANK[tool.level] ? requested : tool.level;
    if (level !== requested) raised.push({ tool: name, from: requested, to: level });
    kept.push(isRecord(entry) ? { ...entry, tool: name, level } : { tool: name, level });
  }
  return { candidate: { ...candidate, tools: kept }, dropped, raised };
}
