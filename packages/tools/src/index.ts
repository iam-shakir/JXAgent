export * from "./types";
export * from "./results";
export * from "./workspace";
export * from "./registry";
export * from "./model-tools";
export * from "./tools/files";
export * from "./tools/web-search";
export * from "./tools/image-generate";
export * from "./tools/calendar";
export * from "./mcp/client";
export * from "./mcp/mock-transport";
export * from "./mcp/registry";

import type { ToolDefinition } from "./types";
import { createCalendarTool, type CalendarToolOptions } from "./tools/calendar";
import { fileReadTool, fileWriteTool } from "./tools/files";
import { imageGenerateTool } from "./tools/image-generate";
import { webSearchTool } from "./tools/web-search";

export interface DefaultToolsOptions {
  calendar?: CalendarToolOptions;
}

/** The built-in tool set. A caller can register a subset, or add its own on top. */
export function createDefaultTools(options: DefaultToolsOptions = {}): ToolDefinition[] {
  return [
    webSearchTool,
    fileReadTool,
    fileWriteTool,
    imageGenerateTool,
    createCalendarTool(options.calendar),
  ];
}
