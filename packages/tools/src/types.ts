import { z } from "zod";
import type { PermissionLevel } from "@forge/agent-spec";

import type { McpConnectorRegistry } from "./mcp/registry";
import type { ImageProvider } from "./tools/image-generate";
import type { SearchProvider } from "./tools/web-search";

/** Mirrors the `tool` name rule in @forge/agent-spec's `ToolGrantSchema`. */
export const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]*$/;

/** read < write < spend. A grant must reach the tool's own level for `resolve` to return it. */
export const PERMISSION_RANK: Record<PermissionLevel, number> = { read: 0, write: 1, spend: 2 };

export type ProvenanceKind = "builtin" | "connector";

/** Where a result's text came from, so the runtime and the trace screen can show it. */
export interface Provenance {
  tool: string;
  kind: ProvenanceKind;
  /** A workspace-relative file path, `search:<provider>`, or an MCP identity such as `mcp:calendar`. */
  origin?: string;
}

export interface ToolResult {
  content: string;
  /** What the call cost, including a failed call that the backend still billed. */
  spendUsd?: number;
  isError?: boolean;
  provenance: Provenance;
}

/** Everything a tool may touch. `agentWorkspaceDir` is the only place it may read or write files. */
export interface ToolContext {
  agentWorkspaceDir: string;
  searchProvider?: SearchProvider;
  imageProvider?: ImageProvider;
  mcp?: McpConnectorRegistry;
  now?: () => Date;
  signal?: AbortSignal;
}

export interface ToolDefinition {
  name: string;
  /** Written for a model to read: when to use the tool, and what it will not do. */
  description: string;
  permission: PermissionLevel;
  inputSchema: z.ZodType;
  /** Runs only after `inputSchema` has accepted the arguments. */
  invoke(input: unknown, ctx: ToolContext): Promise<ToolResult>;
}

/**
 * Builds a `ToolDefinition` whose `invoke` sees typed arguments. The registry validates first,
 * so the parse here narrows the type and cannot fail.
 */
export function defineTool<S extends z.ZodType>(definition: {
  name: string;
  description: string;
  permission: PermissionLevel;
  inputSchema: S;
  invoke(input: z.output<S>, ctx: ToolContext): Promise<ToolResult>;
}): ToolDefinition {
  return {
    name: definition.name,
    description: definition.description,
    permission: definition.permission,
    inputSchema: definition.inputSchema,
    invoke: (input, ctx) => definition.invoke(definition.inputSchema.parse(input) as z.output<S>, ctx),
  };
}
