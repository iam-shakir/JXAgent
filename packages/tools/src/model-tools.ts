import { z } from "zod";
import type { PermissionLevel } from "@forge/agent-spec";

import type { ToolDefinition } from "./types";

/**
 * The neutral shape a model port needs. Wrap it per provider, for example OpenAI's
 * `{ type: "function", function: { name, description, parameters } }`.
 */
export interface ModelToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  permission: PermissionLevel;
}

export function toModelToolSpecs(tools: readonly ToolDefinition[]): ModelToolSpec[] {
  return tools.map((tool) => {
    const { $schema: _schema, ...parameters } = z.toJSONSchema(tool.inputSchema, {
      io: "input",
    }) as Record<string, unknown>;
    return {
      name: tool.name,
      description: tool.description,
      parameters,
      permission: tool.permission,
    };
  });
}
