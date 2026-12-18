import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";

/** Raised when a path would leave the agent's workspace. */
export class WorkspacePathError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspacePathError";
  }
}

const DRIVE_LETTER = /^[a-zA-Z]:/;

export async function ensureWorkspaceDir(rootDir: string): Promise<string> {
  await mkdir(rootDir, { recursive: true });
  return realpath(rootDir);
}

function assertInsideRoot(rootReal: string, candidate: string, userPath: string): void {
  const relative = path.relative(rootReal, candidate);
  if (relative === "") return;
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new WorkspacePathError(
      `path traversal refused: ${JSON.stringify(userPath)} resolves outside the agent workspace`,
    );
  }
}

/** Walks up to the first component that exists, so a not-yet-created file is still checked. */
async function deepestExistingRealPath(target: string): Promise<string> {
  let current = target;
  for (;;) {
    try {
      return await realpath(current);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return current;
      current = parent;
    }
  }
}

/**
 * Resolves a workspace-relative path, refusing anything that leaves the workspace.
 *
 * Refused: absolute paths (POSIX, Windows and drive-relative), `..` in any position, NUL bytes,
 * and symlink escapes. The deepest existing ancestor is realpath'd, which resolves symlinks in
 * every component, so a symlink inside the workspace cannot reach out of it.
 */
export async function resolveWorkspacePath(rootDir: string, userPath: string): Promise<string> {
  if (typeof userPath !== "string" || userPath.trim() === "") {
    throw new WorkspacePathError("path is required");
  }
  if (userPath.includes("\0")) {
    throw new WorkspacePathError("path must not contain a NUL byte");
  }

  // Backslashes count as separators too, so a Windows-style escape is refused on Linux as well.
  const asPosix = userPath.replace(/\\/g, "/");
  if (path.posix.isAbsolute(asPosix) || path.win32.isAbsolute(userPath) || DRIVE_LETTER.test(userPath)) {
    throw new WorkspacePathError(
      `path traversal refused: absolute paths are not allowed (${JSON.stringify(userPath)})`,
    );
  }

  const segments = asPosix.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.length === 0) {
    throw new WorkspacePathError(`path does not name a file: ${JSON.stringify(userPath)}`);
  }
  if (segments.includes("..")) {
    throw new WorkspacePathError(`path traversal refused: ${JSON.stringify(userPath)} contains ".."`);
  }

  const rootReal = await ensureWorkspaceDir(rootDir);
  const target = path.resolve(rootReal, ...segments);
  assertInsideRoot(rootReal, target, userPath);
  assertInsideRoot(rootReal, await deepestExistingRealPath(target), userPath);
  return target;
}

/** Post-write check: the file that landed on disk is still inside the workspace. */
export async function assertRealPathInWorkspace(rootDir: string, absolutePath: string): Promise<void> {
  const rootReal = await realpath(rootDir);
  assertInsideRoot(rootReal, await realpath(absolutePath), absolutePath);
}
