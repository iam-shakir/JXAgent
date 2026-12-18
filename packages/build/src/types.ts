/** A handle to one running build sandbox. `raw` is the provider's own object. */
export interface SandboxHandle {
  id: string;
  provider: BuildProviderName;
  raw: unknown;
}

export type BuildProviderName = "e2b" | "daytona" | "runcloud";

export interface CreateSandboxOptions {
  /** Provider template or image name. */
  template?: string;
  /** Lifetime cap in milliseconds. */
  timeoutMs?: number;
  /** Requested cores, where the provider lets you size the machine. */
  cpu?: number;
  /** Requested memory in MiB, where the provider lets you size the machine. */
  memoryMb?: number;
  /** Requested disk in GiB, where the provider lets you size the machine. */
  diskGb?: number;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface SnapshotRef {
  id: string;
}

/**
 * The only place in the product that may talk to a build-sandbox provider. Implemented in
 * `e2b.ts` (default) and `daytona.ts` (fallback) — see DECISIONS.md D4.
 */
export interface BuildProvider {
  readonly name: BuildProviderName;
  createSandbox(options?: CreateSandboxOptions): Promise<SandboxHandle>;
  exec(sandboxId: string, command: string, options?: { timeoutMs?: number }): Promise<ExecResult>;
  /**
   * Run a command that may outlive one request. Providers differ: E2B and Daytona hold a command
   * open, while a run.cloud `exec` stream is closed partway through a long build (observed at about
   * 4.3 minutes), so that provider detaches the command and polls for its exit code.
   */
  execLong(sandboxId: string, command: string, options?: { timeoutMs?: number }): Promise<ExecResult>;
  writeFile(sandboxId: string, path: string, content: string | Uint8Array): Promise<void>;
  readFile(sandboxId: string, path: string): Promise<string>;
  snapshot(sandboxId: string): Promise<SnapshotRef>;
  /** Boot a new sandbox from a snapshot. */
  restore(snapshotId: string): Promise<SandboxHandle>;
  destroy(sandboxId: string): Promise<void>;
}

/** Thrown where a provider call is believed to exist but is not confirmed by published docs. */
export class UnconfirmedApiError extends Error {
  constructor(provider: string, what: string, openQuestionId: string) {
    super(
      `${provider} ${what} is not confirmed by the published documentation; see ${openQuestionId} in OPEN_QUESTIONS.md`,
    );
    this.name = "UnconfirmedApiError";
  }
}

