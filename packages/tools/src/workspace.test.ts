import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { resolveWorkspacePath, WorkspacePathError } from "./workspace";

let base: string;
let workspace: string;
let workspaceReal: string;
let outside: string;

before(async () => {
  base = await mkdtemp(path.join(tmpdir(), "forge-tools-paths-"));
  workspace = path.join(base, "agents", "demo");
  outside = path.join(base, "outside");
  workspaceReal = await realpath(await mkdir(workspace, { recursive: true }).then(() => workspace));
  await mkdir(path.join(workspace, "notes"), { recursive: true });
  await mkdir(outside, { recursive: true });
  await writeFile(path.join(workspace, "notes", "todo.md"), "inside\n", "utf8");
  await writeFile(path.join(outside, "secret.txt"), "top secret\n", "utf8");
  await symlink(outside, path.join(workspace, "escape-dir"));
  await symlink(path.join(outside, "secret.txt"), path.join(workspace, "escape-file"));
  await symlink(path.join(workspace, "notes"), path.join(workspace, "inside-link"));
});

after(async () => {
  await rm(base, { recursive: true, force: true });
});

/** Resolves a path that must be refused, and returns the refusal message. */
async function refusal(userPath: string): Promise<string> {
  const error = await resolveWorkspacePath(workspace, userPath).then(
    (resolved) => `resolved to ${resolved}`,
    (reason: unknown) => reason,
  );
  if (typeof error === "string") assert.fail(`expected ${JSON.stringify(userPath)} to be refused, but it ${error}`);
  if (!(error instanceof WorkspacePathError)) {
    assert.fail(`expected a WorkspacePathError for ${JSON.stringify(userPath)}, got ${String(error)}`);
  }
  return error.message;
}

const TRAVERSAL = [
  "../outside/secret.txt",
  "notes/../../outside/secret.txt",
  "..",
  "notes/..",
  "..\\outside\\secret.txt",
  "notes/../../../etc/passwd",
  "./../outside/secret.txt",
];

const ABSOLUTE = ["/etc/passwd", "//outside/secret.txt", "\\\\server\\share\\secret.txt", "C:\\Windows\\win.ini", "C:Windows"];

describe("resolveWorkspacePath", () => {
  it("resolves a nested relative path inside the workspace", async () => {
    assert.equal(await resolveWorkspacePath(workspace, "notes/todo.md"), path.join(workspaceReal, "notes", "todo.md"));
  });

  it("normalises a leading ./ and a repeated separator", async () => {
    assert.equal(await resolveWorkspacePath(workspace, "./notes/todo.md"), path.join(workspaceReal, "notes", "todo.md"));
    assert.equal(await resolveWorkspacePath(workspace, "notes//todo.md"), path.join(workspaceReal, "notes", "todo.md"));
  });

  it("resolves a path that names a file yet to be created", async () => {
    assert.equal(
      await resolveWorkspacePath(workspace, "notes/new/deeper/plan.md"),
      path.join(workspaceReal, "notes", "new", "deeper", "plan.md"),
    );
  });

  for (const userPath of TRAVERSAL) {
    it(`refuses traversal: ${JSON.stringify(userPath)}`, async () => {
      const message = await refusal(userPath);
      assert.match(message, /traversal refused/);
    });
  }

  for (const userPath of ABSOLUTE) {
    it(`refuses an absolute path: ${JSON.stringify(userPath)}`, async () => {
      const message = await refusal(userPath);
      assert.match(message, /traversal refused/);
    });
  }

  it("refuses an empty path and a NUL byte", async () => {
    assert.match(await refusal("   "), /path is required/);
    assert.match(await refusal("notes/\0todo.md"), /NUL/);
  });

  it("refuses a symlinked file and a symlinked directory that leave the workspace", async () => {
    assert.match(await refusal("escape-file"), /traversal refused/);
    assert.match(await refusal("escape-dir/secret.txt"), /traversal refused/);
    assert.match(await refusal("escape-dir/new-file.md"), /traversal refused/);
  });

  it("allows a symlink that stays inside the workspace", async () => {
    const resolved = await resolveWorkspacePath(workspace, "inside-link/todo.md");
    assert.equal(resolved, path.join(workspaceReal, "inside-link", "todo.md"));
    assert.equal(await readFile(resolved, "utf8"), "inside\n");
  });
});
