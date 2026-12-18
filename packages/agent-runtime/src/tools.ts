import type { PermissionLevel } from "@forge/agent-spec";

/** Where a tool's output came from: a built-in, a connector, or an MCP server. */
export interface ToolProvenance {
  tool: string;
  kind: "builtin" | "connector" | "mcp";
  /** The connector or MCP server identity, for example `mcp:calendar`. */
  origin?: string;
}

/**
 * What a tool returns: the level it ran at, and, when the call cost money of its own (a metered
 * device minute, a paid API), the amount, so the run can count it against the spend cap.
 *
 * This is a port only. `@forge/tools` builds the real implementations; the runtime depends on this
 * interface and nothing else.
 */
export interface ToolResult {
  ok: boolean;
  /** The tool's output, treated as data by the runtime. */
  output?: unknown;
  error?: string;
  /**
   * The level the tool ran at, when the tool layer reports one. The runtime cross-checks it against
   * the spec's grant and discards the output if they disagree.
   *
   * Optional, and never the source of authority: approval for `write`/`spend` is decided from
   * `spec.tools`, so omitting or misreporting this cannot let a tool run without the approval its
   * grant requires. Leave it out rather than inventing a level for a call that never reached a tool.
   */
  permissionLevel?: PermissionLevel;
  spendUsd?: number;
  /** Passed through to the trace, so a screen can show which server said this. */
  provenance?: ToolProvenance;
}

export interface ToolInvoker {
  invoke(name: string, input: unknown): Promise<ToolResult>;
}
