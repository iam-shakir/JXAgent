import { Daytona, type DaytonaV0Client } from "@daytona/sdk";

import type {
  BuildProvider,
  CreateSandboxOptions,
  ExecResult,
  SandboxHandle,
  SnapshotRef,
} from "./types";

type V0Sandbox = Awaited<ReturnType<DaytonaV0Client["create"]>>;

/** The default 60s snapshot timeout expired on a sandbox mid-Android-build in spike A. */
const SNAPSHOT_TIMEOUT_SECONDS = 600;

/**
 * Daytona implementation of {@link BuildProvider}.
 *
 * SDK 2.x keeps the 0.x members on `daytona.v0` (the root exports the moved-member list as
 * `MOVED_TO_V0`), so everything here is called through that namespace: `create`, `get`, `delete`,
 * `sandbox.process.executeCommand`, `sandbox.fs.uploadFile`/`downloadFile` and
 * `sandbox.createSnapshot`. `new Daytona()` reads `DAYTONA_API_KEY`.
 *
 * `ExecuteResponse` exposes one combined output field (`result`) and no separate stderr, so a
 * failing command reports its message through `stdout` here; spike A prints both.
 */
export class DaytonaBuildProvider implements BuildProvider {
  readonly name = "daytona" as const;
  private readonly sandboxes = new Map<string, V0Sandbox>();
  private daytona?: Daytona;

  async createSandbox(options: CreateSandboxOptions = {}): Promise<SandboxHandle> {
    const sandbox = await this.client().create(
      {
        language: "typescript",
        ...(options.template ? { snapshot: options.template } : {}),
      },
      options.timeoutMs ? { timeout: Math.ceil(options.timeoutMs / 1000) } : undefined,
    );
    this.sandboxes.set(sandbox.id, sandbox);
    return { id: sandbox.id, provider: this.name, raw: sandbox };
  }

  async exec(sandboxId: string, command: string, options?: { timeoutMs?: number }): Promise<ExecResult> {
    const sandbox = await this.get(sandboxId);
    const response = await sandbox.process.executeCommand(
      command,
      undefined,
      undefined,
      options?.timeoutMs ? Math.ceil(options.timeoutMs / 1000) : undefined,
    );
    return { exitCode: response.exitCode, stdout: response.result, stderr: "" };
  }

  /** Daytona holds a long command open, so this is the same call. */
  execLong(sandboxId: string, command: string, options?: { timeoutMs?: number }): Promise<ExecResult> {
    return this.exec(sandboxId, command, options);
  }

  async writeFile(sandboxId: string, path: string, content: string | Uint8Array): Promise<void> {
    const sandbox = await this.get(sandboxId);
    const buffer = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
    await sandbox.fs.uploadFile(buffer, path);
  }

  async readFile(sandboxId: string, path: string): Promise<string> {
    const sandbox = await this.get(sandboxId);
    const buffer = await sandbox.fs.downloadFile(path);
    return buffer.toString("utf8");
  }

  async snapshot(sandboxId: string): Promise<SnapshotRef> {
    const sandbox = await this.get(sandboxId);
    // createSnapshot captures the filesystem under a name we choose; the name is the handle.
    const name = `forge-${Date.now()}`;
    await sandbox.createSnapshot(name, SNAPSHOT_TIMEOUT_SECONDS);
    return { id: name };
  }

  async restore(snapshotId: string): Promise<SandboxHandle> {
    const sandbox = await this.client().create({ snapshot: snapshotId });
    this.sandboxes.set(sandbox.id, sandbox);
    return { id: sandbox.id, provider: this.name, raw: sandbox };
  }

  async destroy(sandboxId: string): Promise<void> {
    const sandbox = await this.get(sandboxId);
    await this.deleteWithRetry(sandbox);
    this.sandboxes.delete(sandboxId);
  }

  /**
   * A sandbox that is mid-snapshot refuses deletion with "state change in progress" (observed in
   * spike A), which would leak a running sandbox and its cost, so wait and try again.
   */
  private async deleteWithRetry(sandbox: V0Sandbox, attempts = 6): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.client().delete(sandbox);
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (attempt >= attempts || !/in progress/i.test(message)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        await sandbox.refreshData().catch(() => undefined);
      }
    }
  }

  private client(): DaytonaV0Client {
    this.daytona ??= new Daytona();
    return this.daytona.v0;
  }

  private async get(sandboxId: string): Promise<V0Sandbox> {
    const existing = this.sandboxes.get(sandboxId);
    if (existing) return existing;
    const sandbox = await this.client().get(sandboxId);
    this.sandboxes.set(sandboxId, sandbox);
    return sandbox;
  }
}

