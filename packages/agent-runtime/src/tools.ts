import type { PermissionLevel } from "@forge/agent-spec";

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
  permissionLevel: PermissionLevel;
  spendUsd?: number;
}

export interface ToolInvoker {
  invoke(name: string, input: unknown): Promise<ToolResult>;
}
