import type { AgentSpec, ToolGrant } from "@forge/agent-spec";

import {
  builtinProvenance,
  describeInputFailure,
  describeInputShape,
  meteredSpendOf,
  messageOf,
  toolError,
} from "./results";
import {
  PERMISSION_RANK,
  TOOL_NAME_PATTERN,
  type ToolContext,
  type ToolDefinition,
  type ToolResult,
} from "./types";

/**
 * Validates the arguments, then invokes. Every failure - malformed input, a tool that throws, a
 * tool-level error - comes back as an `isError` result the model can read, never as a throw.
 */
export async function invokeTool(
  tool: ToolDefinition,
  input: unknown,
  ctx: ToolContext,
): Promise<ToolResult> {
  const parsed = tool.inputSchema.safeParse(input);
  if (!parsed.success) {
    const content = [describeInputFailure(tool.name, parsed.error), describeInputShape(tool.inputSchema)]
      .filter((part) => part !== "")
      .join("\n");
    return toolError(content, builtinProvenance(tool.name));
  }
  try {
    return await tool.invoke(parsed.data, ctx);
  } catch (error) {
    // A tool that throws a metered failure still reports the charge, so spend is never lost.
    return toolError(
      `${tool.name} failed before returning a result: ${messageOf(error)}`,
      builtinProvenance(tool.name),
      meteredSpendOf(error),
    );
  }
}

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  constructor(tools: readonly ToolDefinition[] = []) {
    for (const tool of tools) this.register(tool);
  }

  register(tool: ToolDefinition): void {
    if (!TOOL_NAME_PATTERN.test(tool.name)) {
      throw new Error(`tool name must be lower_snake_case: ${JSON.stringify(tool.name)}`);
    }
    if (this.tools.has(tool.name)) {
      throw new Error(`tool is already registered: ${tool.name}`);
    }
    this.tools.set(tool.name, tool);
  }

  list(): ToolDefinition[] {
    return [...this.tools.values()];
  }

  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  /**
   * The tool only when the agent's grant reaches its permission level, so a `read` grant never
   * reaches a `write` or `spend` tool, and an unknown tool never resolves.
   */
  resolve(grant: ToolGrant): ToolDefinition | undefined {
    const tool = this.tools.get(grant.tool);
    if (tool === undefined) return undefined;
    return PERMISSION_RANK[grant.level] >= PERMISSION_RANK[tool.permission] ? tool : undefined;
  }

  resolveForSpec(spec: AgentSpec): ToolDefinition[] {
    const resolved: ToolDefinition[] = [];
    for (const grant of spec.tools) {
      const tool = this.resolve(grant);
      if (tool !== undefined) resolved.push(tool);
    }
    return resolved;
  }

  /** Grants a spec asks for that this registry cannot honour, for the builder's feedback. */
  unresolvedForSpec(spec: AgentSpec): string[] {
    return spec.tools
      .filter((grant) => this.resolve(grant) === undefined)
      .map((grant) => `${grant.tool} (granted at ${grant.level})`);
  }

  async run(name: string, input: unknown, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (tool === undefined) {
      const available = this.list()
        .map((candidate) => candidate.name)
        .join(", ");
      return toolError(
        `unknown tool ${JSON.stringify(name)}. Available tools: ${available === "" ? "none" : available}.`,
        builtinProvenance(name),
      );
    }
    return invokeTool(tool, input, ctx);
  }
}
