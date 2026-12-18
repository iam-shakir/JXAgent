export type DevicePlatform = "android" | "ios";

/** Normalised display coordinates: origin top-left, each axis 0–1 inclusive (OQ-1). */
export interface Point {
  x: number;
  y: number;
}

export interface StartDeviceOptions {
  platform: DevicePlatform;
  /** App asset ids installed while the session is created; a running session uses `installApp`. */
  installAssets?: string[];
  /** Idle timeout such as "60s"; null disables it. */
  inactivityTimeout?: string | null;
  /** Hard lifetime cap such as "30m". */
  hardTimeout?: string | null;
}

export interface SessionMetering {
  status: "accruing" | "final";
  billedSeconds: number;
  currency: string;
  totalUsd?: string;
}

export interface DeviceSession {
  id: string;
  platform: DevicePlatform;
  /** Signed viewer URL for a browser embed. Treat it as a bearer secret: never log it. */
  viewerUrl?: string;
  createdAt?: string;
  expiresAt?: string;
  /** Billed time and cost, when run.cloud reports it — the source of the Phase 0 price answer. */
  metering?: SessionMetering;
  raw: unknown;
}

export interface DeviceLogEntry {
  message: string;
}

export interface IosBuildOptions {
  /** Path or archive holding the project, when the provider takes one. */
  sourcePath?: string;
  scheme?: string;
  /** Mirrors the SDK's `XcodeConfiguration`. */
  configuration?: "Debug" | "Release";
  /** Expo projects: the directory holding the app, so run.cloud applies its React Native handling. */
  expoAppDir?: string;
  /** Poll until the build settles instead of returning the queued job. */
  wait?: boolean;
  /** JavaScript-only change applied to a compatible native shell. */
  rebundleFromBuildId?: string;
  timeoutSeconds?: number;
  idempotencyKey?: string;
}

export interface IosBuild {
  id: string;
  status: string;
  artifactAssetId?: string;
  artifactFilename?: string;
  artifactBytes?: number;
  /** Present when the build failed; the tail of the build's own output. */
  failureReason?: string;
  raw: unknown;
}

export interface AppAsset {
  id: string;
  name: string;
}

/**
 * The only place in the product that may talk to a device provider. Implemented by
 * {@link RunCloudDeviceProvider}.
 */
export interface DeviceProvider {
  readonly name: string;
  startDevice(options: StartDeviceOptions): Promise<DeviceSession>;
  installApp(sessionId: string, assetId: string): Promise<void>;
  screenshot(sessionId: string): Promise<Uint8Array>;
  tap(sessionId: string, point: Point): Promise<unknown>;
  typeText(sessionId: string, text: string): Promise<unknown>;
  accessibilityTree(sessionId: string): Promise<unknown>;
  logs(sessionId: string, options?: { tail?: number }): Promise<DeviceLogEntry[]>;
  stop(sessionId: string): Promise<SessionMetering | undefined>;
  buildIos(options: IosBuildOptions): Promise<IosBuild>;
  uploadAsset(file: Blob, options?: { name?: string; filename?: string }): Promise<AppAsset>;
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

