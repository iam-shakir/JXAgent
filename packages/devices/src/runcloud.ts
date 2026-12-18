import { Client } from "@run-cloud/sdk";

import {
  UnconfirmedApiError,
  type AppAsset,
  type DeviceLogEntry,
  type DevicePlatform,
  type DeviceProvider,
  type DeviceSession,
  type IosBuild,
  type IosBuildOptions,
  type Point,
  type SessionMetering,
  type StartDeviceOptions,
} from "./types";

/**
 * run.cloud implementation of {@link DeviceProvider}.
 *
 * Confirmed against https://docs.run.cloud/sdk/latest: `cloud.android` / `cloud.ios` share
 * `create(options)`, `screenshot(id)`, `tap(id, point)`, `typeText(id, text)`, `logs(id)`,
 * `accessibilityTree(id)` and `delete(id, { saveState })`; plus `cloud.assets.upload(file, options)`,
 * `cloud.xcode.build/rebundle` and `cloud.mobile.launch(source, { idempotencyKey })`.
 */
export class RunCloudDeviceProvider implements DeviceProvider {
  readonly name = "run.cloud";
  private readonly cloud: Client;
  /** run.cloud addresses sessions per platform, so remember which platform each session belongs to. */
  private readonly platforms = new Map<string, DevicePlatform>();

  constructor(cloud: Client = new Client()) {
    this.cloud = cloud;
  }

  async startDevice(options: StartDeviceOptions): Promise<DeviceSession> {
    const session = await this.namespace(options.platform).create({
      ...(options.installAssets ? { installAssets: options.installAssets } : {}),
      inactivityTimeout: options.inactivityTimeout ?? null,
      hardTimeout: options.hardTimeout ?? null,
    });
    this.platforms.set(session.id, options.platform);
    return {
      id: session.id,
      platform: options.platform,
      viewerUrl: session.url ?? undefined,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt ?? undefined,
      metering: meter(session),
      raw: session,
    };
  }

  async installApp(sessionId: string, assetId: string): Promise<void> {
    await this.namespaceFor(sessionId).installAsset(sessionId, assetId);
  }

  async screenshot(sessionId: string): Promise<Uint8Array> {
    return this.namespaceFor(sessionId).screenshot(sessionId);
  }

  async tap(sessionId: string, point: Point): Promise<unknown> {
    // A point is { x, y }, normalised 0-1 from the top-left (docs.run.cloud/platform/simulator-interactions).
    return this.namespaceFor(sessionId).tap(sessionId, point);
  }

  async typeText(sessionId: string, text: string): Promise<unknown> {
    return this.namespaceFor(sessionId).typeText(sessionId, text);
  }

  async accessibilityTree(sessionId: string): Promise<unknown> {
    return this.namespaceFor(sessionId).accessibilityTree(sessionId);
  }

  async logs(sessionId: string, options?: { tail?: number }): Promise<DeviceLogEntry[]> {
    const snapshot = await this.namespaceFor(sessionId).logs(sessionId, options);
    const entries = (snapshot as { entries?: { message?: string }[] }).entries ?? [];
    return entries.map((entry) => ({ message: entry.message ?? "" }));
  }

  async stop(sessionId: string): Promise<SessionMetering | undefined> {
    const released = await this.namespaceFor(sessionId).delete(sessionId);
    this.platforms.delete(sessionId);
    // The release response carries the final billing, which is where the preview price comes from.
    return meter(released);
  }

  async buildIos(options: IosBuildOptions): Promise<IosBuild> {
    const build = options.rebundleFromBuildId
      ? await this.cloud.xcode.rebundle(options.sourcePath ?? ".", options.rebundleFromBuildId, {
          ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        })
      : await this.cloud.xcode.build(options.sourcePath, {
          ...(options.scheme ? { scheme: options.scheme } : {}),
          ...(options.configuration ? { configuration: options.configuration } : {}),
          ...(options.expoAppDir ? { reactNative: { expoAppDir: options.expoAppDir } } : {}),
          ...(options.timeoutSeconds ? { timeoutSeconds: options.timeoutSeconds } : {}),
          ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
        });
    return this.describeBuild(options.wait ? await this.cloud.xcode.wait(build.id) : build);
  }

  /** One mapping, so a build looks the same whether it came back queued or awaited. */
  private describeBuild(build: { id: string; status: string }): IosBuild {
    const raw = build as {
      artifact?: { assetId?: string | null; filename?: string; byteSize?: number | null };
      failure?: { reason?: string };
      error?: { message?: string };
    };
    return {
      id: build.id,
      status: build.status,
      ...(raw.artifact?.assetId ? { artifactAssetId: raw.artifact.assetId } : {}),
      ...(raw.artifact?.filename ? { artifactFilename: raw.artifact.filename } : {}),
      ...(typeof raw.artifact?.byteSize === "number" ? { artifactBytes: raw.artifact.byteSize } : {}),
      ...(raw.failure?.reason ?? raw.error?.message
        ? { failureReason: raw.failure?.reason ?? raw.error?.message }
        : {}),
      raw: build,
    };
  }

  async uploadAsset(file: Blob, options?: { name?: string; filename?: string }): Promise<AppAsset> {
    const asset = await this.cloud.assets.upload(file, options);
    return { id: asset.id, name: asset.name };
  }

  private namespace(platform: DevicePlatform) {
    return platform === "ios" ? this.cloud.ios : this.cloud.android;
  }

  /** A run.cloud id does not carry its platform, so sessions started here are remembered. */
  private namespaceFor(sessionId: string) {
    const platform = this.platforms.get(sessionId);
    if (!platform) {
      throw new Error(
        `unknown run.cloud session ${sessionId}: it was not started by this process, and ids are addressed per platform`,
      );
    }
    return this.namespace(platform);
  }
}

function meter(session: {
  metering?: {
    status: "accruing" | "final";
    billedSeconds: number;
    currency: string;
    totalUsd?: string;
  };
}): SessionMetering | undefined {
  const metering = session.metering;
  if (!metering) return undefined;
  return {
    status: metering.status,
    billedSeconds: metering.billedSeconds,
    currency: metering.currency,
    ...(metering.totalUsd ? { totalUsd: metering.totalUsd } : {}),
  };
}

