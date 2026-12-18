import { Sandbox } from "e2b";

import type {
  BuildProvider,
  CreateSandboxOptions,
  ExecResult,
  SandboxHandle,
  SnapshotRef,
} from "./types";

/** Android 16 booted with adb ready; the template spike A builds the sample APK in. */
export const E2B_ANDROID_TEMPLATE = "android-16";

/**
 * E2B implementation of {@link BuildProvider}. Confirmed against the E2B docs:
 * `Sandbox.create(template, { timeoutMs })`, `sandbox.commands.run`, `sandbox.files.write/read`,
 * `sandbox.createSnapshot()`, `Sandbox.create(snapshotId)`, `sandbox.kill()`.
 */
export class E2bBuildProvider implements BuildProvider {
  readonly name = "e2b" as const;
  private readonly sandboxes = new Map<string, Sandbox>();

  async createSandbox(options: CreateSandboxOptions = {}): Promise<SandboxHandle> {
    const template = options.template ?? E2B_ANDROID_TEMPLATE;
    const sandbox = await (options.timeoutMs
      ? Sandbox.create(template, { timeoutMs: options.timeoutMs })
      : Sandbox.create(template));
    // E2B exposes the sandbox id as `sandboxId`; verified at runtime by spike A (OQ-6).
    const id = sandbox.sandboxId;
    this.sandboxes.set(id, sandbox);
    return { id, provider: this.name, raw: sandbox };
  }

  async exec(sandboxId: string, command: string, options?: { timeoutMs?: number }): Promise<ExecResult> {
    const sandbox = await this.get(sandboxId);
    const result = await sandbox.commands.run(
      command,
      options?.timeoutMs ? { timeoutMs: options.timeoutMs } : undefined,
    );
    return { exitCode: result.exitCode, stdout: result.stdout, stderr: result.stderr };
  }

  /** E2B holds a long command open, so this is the same call. */
  execLong(sandboxId: string, command: string, options?: { timeoutMs?: number }): Promise<ExecResult> {
    return this.exec(sandboxId, command, options);
  }

  async writeFile(sandboxId: string, path: string, content: string | Uint8Array): Promise<void> {
    const sandbox = await this.get(sandboxId);
    await sandbox.files.write(path, content);
  }

  async readFile(sandboxId: string, path: string): Promise<string> {
    const sandbox = await this.get(sandboxId);
    const content = await sandbox.files.read(path);
    return typeof content === "string" ? content : new TextDecoder().decode(content);
  }

  async snapshot(sandboxId: string): Promise<SnapshotRef> {
    const sandbox = await this.get(sandboxId);
    const snapshot = await sandbox.createSnapshot();
    return { id: snapshot.snapshotId };
  }

  async restore(snapshotId: string): Promise<SandboxHandle> {
    const sandbox = await Sandbox.create(snapshotId);
    const id = sandbox.sandboxId;
    this.sandboxes.set(id, sandbox);
    return { id, provider: this.name, raw: sandbox };
  }

  async destroy(sandboxId: string): Promise<void> {
    const sandbox = this.sandboxes.get(sandboxId);
    if (!sandbox) return;
    await sandbox.kill();
    this.sandboxes.delete(sandboxId);
  }

  /** Reconnect to a sandbox this process did not create (for example after a snapshot restore). */
  private async get(sandboxId: string): Promise<Sandbox> {
    const existing = this.sandboxes.get(sandboxId);
    if (existing) return existing;
    const connected = await Sandbox.connect(sandboxId);
    this.sandboxes.set(sandboxId, connected);
    return connected;
  }
}

