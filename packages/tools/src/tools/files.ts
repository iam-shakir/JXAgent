import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { builtinProvenance, messageOf, toolError, toolOk } from "../results";
import { defineTool, type ToolDefinition } from "../types";
import { assertRealPathInWorkspace, resolveWorkspacePath, WorkspacePathError } from "../workspace";

const DEFAULT_READ_CHARS = 20_000;
const MAX_READ_CHARS = 100_000;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_WRITE_CHARS = 1_000_000;

const FileReadInput = z.object({
  path: z
    .string()
    .min(1)
    .max(400)
    .describe('Path inside the agent workspace, for example "notes/todo.md".'),
  maxChars: z
    .number()
    .int()
    .min(1)
    .max(MAX_READ_CHARS)
    .optional()
    .describe(`Longest text to return, in characters. Defaults to ${DEFAULT_READ_CHARS}.`),
});

const FileWriteInput = z.object({
  path: z
    .string()
    .min(1)
    .max(400)
    .describe('Path inside the agent workspace, for example "notes/todo.md".'),
  content: z.string().max(MAX_WRITE_CHARS).describe("The full UTF-8 text to write."),
  mode: z
    .enum(["overwrite", "append"])
    .optional()
    .describe("overwrite (default) replaces the file, append adds to the end of it."),
});

function refusal(tool: string, origin: string, error: unknown) {
  const detail =
    error instanceof WorkspacePathError ? error.message : `could not use that path: ${messageOf(error)}`;
  return toolError(`${tool}: ${detail}`, builtinProvenance(tool, origin));
}

export const fileReadTool: ToolDefinition = defineTool({
  name: "file_read",
  description:
    "Read a UTF-8 text file from the agent's own workspace. The path is relative to the workspace " +
    'root; absolute paths and ".." are refused, as is anything that leaves the workspace through a ' +
    "symlink. Returns the file text, shortened to maxChars. Fails with a readable message when the " +
    "file is missing, is a directory, or looks like a binary file.",
  permission: "read",
  inputSchema: FileReadInput,
  async invoke(args, ctx) {
    const origin = args.path;
    const tool = "file_read";
    let target: string;
    try {
      target = await resolveWorkspacePath(ctx.agentWorkspaceDir, args.path);
    } catch (error) {
      return refusal(tool, origin, error);
    }

    const info = await stat(target).catch(() => undefined);
    if (info === undefined) {
      return toolError(
        `${tool}: no such file in the workspace: ${origin}. Use file_write to create it.`,
        builtinProvenance(tool, origin),
      );
    }
    if (info.isDirectory()) {
      return toolError(
        `${tool}: ${origin} is a directory, not a file. Ask for a specific file inside it.`,
        builtinProvenance(tool, origin),
      );
    }
    if (info.size > MAX_FILE_BYTES) {
      return toolError(
        `${tool}: ${origin} is ${info.size} bytes, larger than the ${MAX_FILE_BYTES}-byte read limit.`,
        builtinProvenance(tool, origin),
      );
    }

    const buffer = await readFile(target);
    if (buffer.includes(0)) {
      return toolError(
        `${tool}: ${origin} looks like a binary file (it contains NUL bytes), so it was not read.`,
        builtinProvenance(tool, origin),
      );
    }
    const text = buffer.toString("utf8");
    const limit = args.maxChars ?? DEFAULT_READ_CHARS;
    if (text.length <= limit) return toolOk(text, builtinProvenance(tool, origin));
    return toolOk(
      `${text.slice(0, limit)}\n\n[truncated: ${text.length - limit} more characters]`,
      builtinProvenance(tool, origin),
    );
  },
});

export const fileWriteTool: ToolDefinition = defineTool({
  name: "file_write",
  description:
    "Write a UTF-8 text file in the agent's own workspace, creating parent directories as needed. " +
    'The path is relative to the workspace root; absolute paths and ".." are refused, as is anything ' +
    'that leaves the workspace through a symlink. Use mode "append" to add to the end of an ' +
    "existing file. Writing needs the user's approval.",
  permission: "write",
  inputSchema: FileWriteInput,
  async invoke(args, ctx) {
    const origin = args.path;
    const tool = "file_write";
    let target: string;
    try {
      target = await resolveWorkspacePath(ctx.agentWorkspaceDir, args.path);
    } catch (error) {
      return refusal(tool, origin, error);
    }

    const existing = await stat(target).catch(() => undefined);
    if (existing?.isDirectory() === true) {
      return toolError(`${tool}: ${origin} is a directory, not a file.`, builtinProvenance(tool, origin));
    }

    const mode = args.mode ?? "overwrite";
    try {
      await mkdir(path.dirname(target), { recursive: true });
      if (mode === "append") await appendFile(target, args.content, "utf8");
      else await writeFile(target, args.content, "utf8");
      await assertRealPathInWorkspace(ctx.agentWorkspaceDir, target);
    } catch (error) {
      return toolError(
        `${tool}: writing ${origin} failed: ${messageOf(error)}`,
        builtinProvenance(tool, origin),
      );
    }

    const bytes = Buffer.byteLength(args.content, "utf8");
    return toolOk(
      `${tool}: wrote ${bytes} bytes to ${origin} (mode: ${mode}).`,
      builtinProvenance(tool, origin),
    );
  },
});
