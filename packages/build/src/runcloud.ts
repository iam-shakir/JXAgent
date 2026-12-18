import { Client } from "@run-cloud/sdk";

import type {
  BuildProvider,
  CreateSandboxOptions,
  ExecResult,
  SandboxHandle,
  SnapshotRef,
} from "./types";

/**
 * Shell that makes a run.cloud sandbox able to build Android, run before any build step.
 *
 * The image has no `/usr/share/man`, so the openjdk post-install script fails and `java` never
 * reaches PATH; `mkdir` first, then set `JAVA_HOME` explicitly. Measured at about 46 s in total.
 */
export const ANDROID_TOOLCHAIN_SETUP = [
  "mkdir -p /usr/share/man/man1",
  "export DEBIAN_FRONTEND=noninteractive",
  "apt-get update -qq",
  "apt-get install -y -qq openjdk-17-jdk-headless unzip curl",
  "curl -sSL -o /tmp/ct.zip https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip",
  "mkdir -p /opt/android-sdk/cmdline-tools /tmp/ct",
  "unzip -q /tmp/ct.zip -d /tmp/ct",
  "mv /tmp/ct/cmdline-tools /opt/android-sdk/cmdline-tools/latest",
  "yes | /opt/android-sdk/cmdline-tools/latest/bin/sdkmanager --licenses >/dev/null",
  "/opt/android-sdk/cmdline-tools/latest/bin/sdkmanager 'platform-tools' 'platforms;android-35' 'build-tools;35.0.0'",
].join(" && ");

/** Exports every later command needs; prepend it to each build step. */
export const ANDROID_ENV =
  "export JAVA_HOME=/usr/lib/jvm/java-17-openjdk-amd64; " +
  "export ANDROID_HOME=/opt/android-sdk; " +
  "export PATH=$JAVA_HOME/bin:/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:$PATH; ";

/** 24 h, the documented ceiling. The 300 s default paused a sandbox mid-build. */
const DEFAULT_LIFETIME_SECONDS = 24 * 60 * 60;

/**
 * run.cloud sandboxes as a {@link BuildProvider}.
 *
 * Confirmed against the installed SDK: `sandboxes.create`, `exec`, `readFile`, `writeFile`,
 * `setTimeout`, `destroy`, `snapshot`, and `snapshots.restore`.
 */
export class RunCloudBuildProvider implements BuildProvider {
  readonly name = "runcloud" as const;
  private readonly cloud: Client;

  constructor(cloud: Client = new Client()) {
    this.cloud = cloud;
  }

  async createSandbox(options: CreateSandboxOptions = {}): Promise<SandboxHandle> {
    const sandbox = await this.cloud.sandboxes.create({
      ...(options.template ? { image: options.template } : {}),
      ...(options.cpu ? { cpu: options.cpu } : {}),
      ...(options.memoryMb ? { memory: options.memoryMb } : {}),
      ...(options.diskGb ? { disk: options.diskGb } : {}),
      timeoutSeconds: options.timeoutMs
        ? Math.max(1, Math.ceil(options.timeoutMs / 1000))
        : DEFAULT_LIFETIME_SECONDS,
      // A sandbox holds a whole Android toolchain, so an idle pause costs a rebuild to undo.
      idlePauseSeconds: DEFAULT_LIFETIME_SECONDS,
    });
    return { id: sandbox.id, provider: this.name, raw: sandbox };
  }

  async exec(sandboxId: string, command: string, options?: { timeoutMs?: number }): Promise<ExecResult> {
    const result = await this.cloud.sandboxes.exec(
      sandboxId,
      command,
      options?.timeoutMs ? { timeoutSeconds: Math.ceil(options.timeoutMs / 1000) } : undefined,
    );
    return {
      exitCode: result.exitCode,
      stdout: String(result.stdout ?? ""),
      stderr: String(result.stderr ?? ""),
    };
  }

  /**
   * A single run.cloud `exec` stream is closed before a long build finishes, so the command runs
   * detached inside the sandbox and this polls the exit file it writes. The sandbox's lifetime is
   * extended on every poll, because the timer fires on wall-clock even while the sandbox is busy.
   */
  async execLong(sandboxId: string, command: string, options?: { timeoutMs?: number }): Promise<ExecResult> {
    const timeoutMs = options?.timeoutMs ?? 30 * 60 * 1000;
    const logPath = "/tmp/forge-exec.log";
    const exitPath = "/tmp/forge-exec.exit";
    const wrapped =
      `rm -f ${exitPath} ${logPath}; ` +
      `nohup sh -c ${shellQuote(`(${command}) > ${logPath} 2>&1; echo $? > ${exitPath}`)} >/dev/null 2>&1 & ` +
      "sleep 2; echo detached";
    const launched = await this.exec(sandboxId, wrapped, { timeoutMs: 60_000 });
    if (launched.exitCode !== 0) {
      throw new Error(`could not start the detached command: ${launched.stderr || launched.stdout}`);
    }

    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      await this.cloud.sandboxes.setTimeout(sandboxId, 0).catch(() => undefined);
      const probe = await this.exec(
        sandboxId,
        `cat ${exitPath} 2>/dev/null || echo pending; echo '===LOG==='; tail -c 4000 ${logPath} 2>/dev/null`,
      );
      const [exitPart, logPart = ""] = probe.stdout.split("===LOG===");
      const exitCode = (exitPart ?? "").trim();
      if (/^\d+$/.test(exitCode)) {
        return { exitCode: Number(exitCode), stdout: logPart, stderr: "" };
      }
    }
    throw new Error(`command did not finish within ${Math.round(timeoutMs / 1000)}s`);
  }

  async writeFile(sandboxId: string, path: string, content: string | Uint8Array): Promise<void> {
    const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
    await this.cloud.sandboxes.writeFile(sandboxId, path, bytes);
  }

  async readFile(sandboxId: string, path: string): Promise<string> {
    const bytes = await this.cloud.sandboxes.readFile(sandboxId, path);
    return new TextDecoder().decode(bytes);
  }

  async snapshot(sandboxId: string): Promise<SnapshotRef> {
    // A prepared Android toolchain takes about 46 s to rebuild, so snapshotting pays for itself.
    const snapshot = await this.cloud.sandboxes.snapshot(sandboxId, { timeoutSeconds: 900 });
    return { id: snapshot.id };
  }

  async restore(snapshotId: string, options: CreateSandboxOptions = {}): Promise<SandboxHandle> {
    const sandbox = await this.cloud.snapshots.restore(snapshotId, {
      ...(options.cpu ? { cpu: options.cpu } : {}),
      ...(options.memoryMb ? { memory: options.memoryMb } : {}),
      ...(options.diskGb ? { disk: options.diskGb } : {}),
      idlePauseSeconds: DEFAULT_LIFETIME_SECONDS,
    });
    return { id: sandbox.id, provider: this.name, raw: sandbox };
  }

  async destroy(sandboxId: string): Promise<void> {
    await this.cloud.sandboxes.destroy(sandboxId);
  }
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

