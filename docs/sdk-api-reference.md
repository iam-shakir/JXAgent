# SDK API Reference — run.cloud, e2b, Daytona (source-backed)

Compiled 2026-12-18 from official docs and the published npm packages' own type definitions. Every claim cites its source; anything not confirmed is NOT CONFIRMED.

Sources: npm packages https://www.npmjs.com/package/@run-cloud/sdk (0.84.1), /package/e2b (2.68.0), /package/@daytona/sdk (2.16.0), /package/@daytonaio/sdk (0.242.0, same 0.x surface), /package/@run-cloud/ui; docs pages cited inline: docs.run.cloud/*, docs.e2b.dev/docs + /sandbox/persistence.md + /use-cases/android, e2b.dev/pricing, daytona.io/pricing, daytona.io/docs/en/limits.

---

## 1. `@run-cloud/sdk` (npm v0.84.1, TypeScript, Node 20+)

### Client construction

```ts
import { Client } from "@run-cloud/sdk";
const cloud = new Client();                       // reads env
const cloud2 = new Client({ apiKey, apiUrl, fetch, webSocketFactory });
```

- `ClientOptions = { apiKey?: string; apiUrl?: string; fetch?: typeof fetch; webSocketFactory?: (url, { headers }) => WebSocket }` (package types).
- API key resolution (package `dist/index.js`): `options.apiKey` → `RUN_CLOUD_API_KEY` → `RUN_CLOUD_API_TOKEN` → `RUN_CLOUD_CI_ENVIRONMENT_TOKEN`. URL: `options.apiUrl` → `RUN_CLOUD_API_URL` → `https://api.run.cloud`.
- Docs agree: `export RUN_CLOUD_API_KEY="rc_live_..."` (https://docs.run.cloud/cli/typescript-sdk.md, https://docs.run.cloud/sdk/latest.md).
- Errors: `RunCloudError` = `{ status, detail, code?, retryable?, details?, requestId?, sessionId?, platform?, action?, suggestedAction? }`. Capacity creates narrow via `isSimulatorCapacityError` (503, codes `simulator_capacity_unavailable` | `expo_profile_capacity_unavailable` | `zone_capacity_unavailable`, retryable).

### Namespaces (package types)

`cloud.ios`, `cloud.android` (`SimulatorClient`), `cloud.simulators` (aggregates both with a `platform?: "ios" | "android"` option, default ios), `cloud.xcode`, `cloud.assets`, `cloud.sandboxes`, `cloud.snapshots`, `cloud.capabilities`, `cloud.mobile`, `cloud.states`, `cloud.zones`, plus `cloud.boxes`, `cloud.secrets`, `cloud.ci`, `cloud.images`, `cloud.remotion`. Account/usage: `cloud.account(): Promise<Account>`, `cloud.usage({ orgId? }): Promise<UsageReport>`, plus `credential()`, `overview()`, `iosCapacity()`.

### Create a device session with an installable app asset + timeouts

```ts
create(options?: CreateSessionOptions): Promise<SimulatorSession>   // on ios / android / simulators
```

`CreateSessionOptions` (package types; docs https://docs.run.cloud/cli/typescript-sdk.md):
- `installAssets?: string[]` — asset ids to install
- `inactivityTimeout?: string | null` — duration string, e.g. `"60s"`; default 60 s, `"none"` disables (https://docs.run.cloud/ios/run-simulator.md)
- `hardTimeout?: string | null` — duration string, e.g. `"10m"`; max NOT CONFIRMED
- `platformName?: "iOS" | "Android"`, `"runcloud:options"?: { capabilities?: IosSimulatorCapability[]; platformVersion?: "26.5" | "27.2"; deviceName?: "iPhone 17e" | "iPad (A16)" | "iPhone Duo" }` (iOS only)
- `orgId?, model?, region?, displayName?, tags?, idempotencyKey?` (retry-safe), `zone?`, `restoreState?`, `placementAssetId?`, `codec?: "auto" | "mjpeg" | "webrtc"`, `needsHostClipboard?`, `tokenCanEndSession?` (default true)

Returns `SimulatorSession`: `id, orgId, platform, status, tags, url? (signed viewer URL, see §2), device?, leaseId?, zone?, codec, stream, inactivityTimeoutSeconds?, inactivityCountdownSeconds?, capabilities? (iOS), placement?, metering? { status, billedSeconds, currency: "USD", totalUsd?/totalNanodollars?, endedAt }, createdAt, releasedAt?, expiresAt?, queue fields, warnings?, stateRestore?, savedState?`.
`session.url` is the signed viewer URL (see §2).

Install later: `installAsset(id: string, assetId: string): Promise<SimulatorInstallResult>`; `install(id: string, application: Blob, options?: { filename?; name? }): Promise<SimulatorInstallResult>`.

### Interactions (coordinates normalized 0–1, top-left origin — CONFIRMED)

Types: `SimulatorPoint` is a "Normalized display-space coordinate, inclusive from 0 (left) to 1 (right)" / "0 (top) to 1 (bottom)" (package types). Docs: "Coordinates use the current display, with `{ x: 0, y: 0 }` at the top-left and `{ x: 1, y: 1 }` at the bottom-right." (https://docs.run.cloud/cli/typescript-sdk.md)

All return `SimulatorInteractionResult<Action>` = `{ ok: true; requestId; sessionId; platform; action; status: "completed"; acceptedAt; completedAt; durationMs; result: <action-specific> }`; failures throw `RunCloudError` (e.g. `interaction_timeout`, `active_session_not_found`). Options: `{ requestId?, signal?, timeoutMs? }` (default 15,000 ms).

```ts
tap(id, point: { x: number; y: number }, options?)
typeText(id, text: string, options?)                    // 1–10,000 chars
pressKey(id, key: SimulatorKey, options?: { modifiers?: ("shift"|"control"|"alt"|"meta")[]; durationMs?: number /* 20–30000 */ })
pressButton(id, button: SimulatorButton, options?: { durationMs? })   // SimulatorButton = "home"|"back"|"appSwitcher"|"recents"|"power"|"volumeUp"|"volumeDown"|"menu"|"sideButton"|"actionButton"|"digitalCrown"
swipe(id, from: SimulatorPoint, to: SimulatorPoint, options?: { durationMs? /* 50–30000 */ })
gesture(id, steps: Array<{ phase: "begin"|"move"|"end"; points: [pt] | [pt, pt]; delayMs? /* 0–5000 */ }>, options?)   // 2–1,000 steps
scroll(id, { deltaX, deltaY, x?, y? }, options?)        // delta −1..1
rotate / reload / getClipboard / setClipboard / toggleSoftwareKeyboard / simulateMemoryWarning / rotateDigitalCrown / setRenderDebug / setHinge(degrees 0–180) / setPose("closed"|"book"|"open"|"keyboard"|"tent")
```

`SimulatorKey` = `"a"…"z"`, `"0"…"9"`, `"enter"`, `"escape"`, `"backspace"`, `"tab"`, `"space"`, arrows, `"home"`, `"end"`, `"pageUp"`, `"pageDown"`, `"delete"`, `"insert"`, `"f1"…"f12"`, `"capsLock"`, `"numLock"`, `"numpad*"`, … (full union in package types).

### Screenshot, logs, accessibility tree

```ts
screenshot(id: string, options?: { requestId?; signal?; timeoutMs? }): Promise<Uint8Array>       // PNG bytes
logs(id: string, options?: { tail?: number }): Promise<SimulatorLogSnapshot>
// SimulatorLogSnapshot = { since, capturedAt, entries: { timestamp, message }[], truncated }
followLogs(id: string, options?: { signal?: AbortSignal }): AsyncGenerator<SimulatorLogEntry>
accessibilityTree(id: string, options?: { signal?; timeoutMs? /* default 20,000 */ }): Promise<SimulatorAccessibilitySnapshot>
// Snapshot = { schemaVersion: 1, platform, capturedAt, screen: { width, height, unit: "points"|"pixels" }, nodeCount, truncated,
//              roots: Node[] }   Node = { id, path, role, label, value (null for secure fields), identifier, bounds, states, native, children }
```

### Delete / stop a session

```ts
delete(id: string, options?: { saveState?: boolean }): Promise<SimulatorSession>   // releases the lease; saveState archives apps+data
```
(Aggregate `cloud.simulators.delete(id, { platform })`.) There is no separate "stop" — delete releases; `keepAlive(id)` resets the idle timer.

### Assets (APK/IPA/any file)

```ts
upload(file: Blob, options?: { orgId?; name?; filename?; uploadBatchId?; uploadRunId?; partNumber? }): Promise<Asset>
uploadDirect(file: Blob, options?: { name?; filename? }): Promise<Asset>
list(options?: { orgId?; name? }): Promise<Asset[]>; get(id): Promise<Asset>
download(id): Promise<Uint8Array>; delete(id): Promise<{ deleted: boolean }>
createUpload(options: { filename; byteSize; md5; contentType?; ... }): Promise<AssetUploadTicket>   // + finishUpload
```
`Asset = { id, name, filename, contentType, byteSize, status?, downloadUrl, createdAt, origin? (upload | xcode-build { buildId }), ... }`. No dedicated APK/IPA method — any binary uploads as an Asset and installs via `installAsset`/`create({ installAssets })` (npm README: "Install an Android APK when your app needs a specific native runtime").

### Xcode builds

```ts
xcode.build(sourcePath?: string, options?: XcodeBuildOptions, submitOptions?: { signal? }): Promise<XcodeBuild>
xcode.buildFromGit(gitSource: XcodeGitSource, options?, submitOptions?): Promise<XcodeBuild>
xcode.rebundle(sourcePath, basisBuildId: string, options?: XcodeRebundleOptions): Promise<XcodeBuild>  // JS-only change; Release iphonesimulator output, new Asset; fingerprint mismatch fails
xcode.get(id): Promise<XcodeBuild>; xcode.list(options?: { orgId?; limit? }): Promise<XcodeBuild[]>
xcode.wait(id, options?: { until?: "terminal" | "installable"; onLog?: (text) => void; pollIntervalMs?; timeoutSeconds?; signal? }): Promise<XcodeBuild>
xcode.cancel(id): Promise<XcodeBuild>
xcode.downloadArtifact(id): Promise<Uint8Array>       // e.g. MyApp.tar.gz
xcode.logs(id, offset?, source?): Promise<XcodeBuildLogChunk>   // { text, nextOffset, complete, source? }
xcode.events(options?): Promise<XcodeBuildEventPage>; xcode.findByIdempotencyKey(key, submitOptions?): Promise<XcodeBuild | null>
```
`XcodeBuildOptions`: `workspace?, project?, scheme?, sdk?: "iphonesimulator"|"iphoneos"|"watchsimulator"|"watchos"|"macosx", configuration?: "Debug"|"Release", simulatorArchitecture?: "arm64"|"universal", applicationId?, orgId?, xcodegen?, reactNative?: { expoAppDir?; devServerUrl? }, buildSettings?, signing?, upload?: { assetName } | { signedUploadUrl }, gitInit?, timeoutSeconds?, source?: { ignore?; include?; additionalFiles? }, idempotencyKey?, reuse?: { basisBuildId }, artifactProvenance?, zone?`.
`XcodeBuild = { id, orgId, status: "uploading"|"queued"|"running"|"staged"|"succeeded"|"failed"|"cancelled", result?, artifact: { kind: "simulator-app"|"device-app"|"signed-ipa"|"watch-app"|"mac-app", filename, contentType, byteSize, available, installable?, assetId, downloadUrl }, reuse: { mode: "full"|"rebundle", basisBuildId, nativeFingerprint }, failure?, logs, timings, app?, zone? }`.
Source limits: 500 MiB compressed, 4 GiB expanded (https://docs.run.cloud/ios/build-with-xcode.md). Build time limit: NOT CONFIRMED (not published). Helper: `packXcodeSource(sourcePath, options?)` pre-builds the archive.

### Launch a build output or asset on a device

```ts
mobile.launch(source: { assetId: string } | { buildId: string }, options: MobileLaunchOptions): Promise<MobileLaunch>
getLaunch(id: string): Promise<MobileLaunch>
// MobileLaunchOptions = { idempotencyKey: string;   // REQUIRED
//   orgId?; platform?: "ios"|"android";
//   session?: Omit<CreateSessionOptions, "orgId"|"idempotencyKey"|"installAssets"|"platformName"|"runcloud:options"> }
// MobileLaunch = { id, orgId, idempotencyKey, status: "provisioning"|"succeeded"|"failed", platform,
//   source: { assetId, buildId: string | null }, sessionId, session: SimulatorSession | null,
//   failure: { reason, code, action } | null, createdAt, completedAt, updatedAt }
```
Same key + input → original launch; different input → 409 (https://docs.run.cloud/sdk/latest.md).

### Sandboxes / snapshots / capabilities / usage (run.cloud)

```ts
create(options?: { image?; cpu?; memory?; memoryLimit?; cpuLimit?; hardwareAcceleration?; disk?; idlePauseSeconds?; timeoutSeconds? /* default 300, ceiling 24h, 0 = none */; onTimeout?: "destroy"; region?; name?; orgId?; tags?; idempotencyKey?; wait? }): Promise<Sandbox>
sandboxes.exec(id, cmd: string | string[], options?: { cwd?; env?; timeoutSeconds?; onStdout?; onStderr?; bufferOutput?; signal? }): Promise<ExecResult>   // string → /bin/sh -c; array → direct; execOnce = buffered variant, ~2 min edge cap
// ExecResult = { exit_code, stdout, stderr, exitCode }
readFile(id, path): Promise<Uint8Array>
writeFile(id, path, content: Uint8Array, options?: { mode? /* default 0644 */ }): Promise<void>
pause/resume/stop/setTimeout/rename/setTags also exist; setTimeout re-arms the lifetime (`0` removes it).
sandboxes.snapshot(id, options?: { label?; timeoutSeconds?; pollIntervalMs? }): Promise<Snapshot>   // Snapshot = { id, state?: "pending"|"ready"|"failed" }
destroy(id) / delete(id)   // alias
snapshots.list({ sandboxId? }); snapshots.restore(id, { name?; region?; size?; cpu?; memory?; disk?; idlePauseSeconds?; timeoutSeconds?; idempotencyKey?; wait? }): Promise<Sandbox>; snapshots.delete(id)   // logs/usage/cost/metrics/desktop/openTunnel also exist
capabilities.create({ scopes: ("asset.read"|"mobile.launch"|"xcode.build.create"|"xcode.build.read")[]; resources?: { assetIds?; buildIds?; idempotencyKeys? }; orgId?; name?; expiresInSeconds? }): Promise<{ capability, token }>   // expiry 60–3,600 s; token returned only once (https://docs.run.cloud/sdk/latest.md)
capabilities.list({ orgId?; active? }) / revoke(id)
states.get(stateId, { waitMs? }) / delete(stateId)
usage({ orgId? }): Promise<{ items: { org_id, meter, seconds }[] }>
account(): Promise<Account>   // { userId, name?, email?, orgs?, balanceMinutes?, meteringStatus?, ... }
```

---

## 2. `@run-cloud/ui` React `RemoteControl`

- Import path (docs, verbatim): `import { RemoteControl, type RemoteControlHandle, type RemoteControlStatus } from "@run-cloud/ui";` — Next.js requires a `"use client"` boundary (https://docs.run.cloud/platform/embed-simulator.md).
- **The published npm package `@run-cloud/ui` v0.0.0-stage is an empty placeholder** ("Temporary Holding Version… awaiting a staged release", package README). Props are confirmed only from the docs page — NOT CONFIRMED from the package itself.
- Props (docs table): `url: string` (required, absolute signed URL from `session.url`), `loadingGuard?: boolean`, `reloadKey?: string | number`, `loadTimeoutMs?: number | null` (default 20,000; null disables), iframe passthroughs (`id?, title?, className?, style?, allow?, draggable?, allowTransparency?, onLoad?, onError?`), and callbacks `onStatus?, onReady?, onAuthError?, onSessionEnded?, onRestartRequested?, onCommandResult?, onInteractionResult?, onAccessibilityResult?, onAudioStatus?, onUnavailable?`. Full TS callback signatures: NOT CONFIRMED (docs describe payloads, not signatures).
- Signed URL: create the session **server-side** (`cloud.simulators.create({ ... })`), pass `session.url` to the browser component; the API key must never reach the browser bundle. Docs example: `createSimulatorSession()` returns `{ id, platform, url }`, deleting the session if no URL came back.
- Bearer secret: yes — "a bearer secret scoped to the session: do not put it in logs, analytics, screenshots, or public page URLs" (same page).

---

## 3. `e2b` (npm v2.68.0)

Env vars (package types): `E2B_API_KEY` (required), `E2B_DOMAIN` (default `e2b.app`), `E2B_API_URL`, `E2B_SANDBOX_URL` (deprecated), `E2B_DEBUG`, `E2B_HTTP_VERSION`. `ConnectionOpts = { apiKey?, validateApiKey?, domain?, apiUrl?, sandboxUrl?, requestTimeoutMs?, signal?, ... }`.

```ts
import { Sandbox } from "e2b";
Sandbox.create(template?: string, opts?: SandboxOpts): Promise<Sandbox>   // template name or ID, default "base"
Sandbox.connect(sandboxId: string, opts?: SandboxConnectOpts): Promise<Sandbox>   // resumes a paused sandbox; { onResume: "reboot" } cold-boots
sandbox.setTimeout(timeoutMs: number, opts?): Promise<void>                // max 24 h (Pro) / 1 h (Hobby)
sandbox.kill(opts?): Promise<boolean>                                      // true if killed, false if not found
sandbox.pause(opts?: SandboxPauseOpts): Promise<boolean>   // SandboxPauseOpts = { mode?: "full" | "filesystem"; strict?: boolean }
sandbox.createSnapshot(opts?: { name?: string; mode?: "full" | "filesystem" }): Promise<SnapshotInfo>
// SnapshotInfo = { snapshotId: string; names: string[] }   // use snapshotId as the template in Sandbox.create()
Sandbox.list(opts?): SandboxPaginator; sandbox.fork(opts?): Promise<Array<Sandbox | Error>>
```

- `SandboxOpts` highlights: `{ idempotencyKey?, template?, metadata?, envs?, timeoutMs? (ms), cpuCount?, memoryMB?, allowInternetAccess?, network?, volumeMounts? }`. From a snapshot: `Sandbox.create(snapshot.snapshotId)` (package types example, verbatim).
- **Filesystem-only snapshot mode: CONFIRMED**, both `pause({ mode: "filesystem" })` (resume cold-boots from disk; running processes lost) and `createSnapshot({ mode: "filesystem" })` (smaller/faster; sandboxes from it cold-boot). Requires feature enablement — 400 `snapshot_filesystem_only_disabled` otherwise (package types).

Commands (`sandbox.commands`):
```ts
commands.run(cmd: string, opts?: CommandStartOpts & { background?: false }): Promise<CommandResult>   // { exitCode, error?, stdout, stderr }
commands.run(cmd, opts: CommandStartOpts & { background: true }): Promise<CommandHandle>               // use .wait() on the handle
// CommandStartOpts = { cwd?, user?, envs?, shell?, onStdout?, onStderr?, stdin?, timeoutMs?, retainOutput?, background? }
commands.list / kill(pid) / connect(pid) / sendStdin / streamInput / closeStdin
```

Files (`sandbox.files`):
```ts
files.read(path, opts?: { format?: "text" | "bytes" | "blob" | "stream" }): Promise<string | Uint8Array | Blob | ReadableStream<Uint8Array>>   // default text
files.write(path: string, data: UploadData, opts?: FilesystemWriteOpts): Promise<WriteInfo>   // data: string | ArrayBuffer | Uint8Array | Blob | ReadableStream | AsyncIterable
files.write(files: WriteEntry[], opts?): Promise<WriteInfo[]>
files.list / exists / remove / makeDir / rename / watchDir also exist.
```

### Android template

- **`android-16` — CONFIRMED.** Docs (verbatim): `const sandbox = await Sandbox.create('android-16', { timeoutMs: 5 * 60_000 })`; Android 16 prebooted, `adb` ready, connect via `sandbox.commands.run('adb connect 127.0.0.1:5555')`; x86_64 only; no Google Play Services / Play Store (https://docs.e2b.dev/use-cases/android). No other Android template names published.

---

## 4. Daytona TypeScript SDK

- Exact package names: current **`@daytona/sdk`** (latest 2.16.0, Node 22.15+; root `Daytona` with `.v0` and `.v2` namespaces; docs use `daytona.v0.create(...)`). Legacy **`@daytonaio/sdk`** (0.242.0, identical 0.x surface with methods directly on `Daytona` — `create`, `get`, `list`, `start`, `stop`, `fork`, `delete`, `volume`, `snapshot`, `secret`, `warmPool`; npm dist-tag `v0-latest` of `@daytona/sdk` points at 0.242.0). Types below are from `@daytonaio/sdk@0.242.0` cjs `.d.ts`.
- Config: `new Daytona(config?: DaytonaConfig)`; `DaytonaConfig = { apiKey?, jwtToken?, organizationId?, apiUrl? (default https://app.daytona.io/api), target?, requestTimeoutMs?, ... }`; env vars `DAYTONA_API_KEY`, `DAYTONA_API_URL`, `DAYTONA_TARGET` (package types).

```ts
create(params?: CreateSandboxFromSnapshotParams | CreateSandboxFromImageParams, options?: { timeout?; onSnapshotCreateLogs? }): Promise<Sandbox>
// from snapshot: { snapshot?: string };  from image: { image: string | Image, resources?: { cpu?, gpu?, gpuType?, memory? (GiB), disk? (GiB) } }
get(sandboxIdOrName) / list / start(id) / stop(id) / delete(id)   // on root (0.x) / daytona.v0 (2.x)
sandbox.process.executeCommand(command: string, cwd?: string, env?: Record<string, string>, timeout?: number): Promise<ExecuteResponse>
// ExecuteResponse = { exitCode: number; result: string; artifacts?: { stdout: string; charts?: Chart[] } }
sandbox.process.codeRun(code: string, params?: CodeRunParams, timeout?): Promise<ExecuteResponse>
sandbox.fs.uploadFile(file: Buffer, remotePath: string, timeout?): Promise<void>          // or uploadFile(localPath, remotePath); also uploadFileStream/uploadFiles/downloadFileStream/downloadFiles
sandbox.fs.downloadFile(remotePath: string, timeout?): Promise<Buffer>                    // or downloadFile(remotePath, localPath)
sandbox.createSnapshot(name: string, timeout?: number): Promise<void>                     // snapshot of a running sandbox
daytona.snapshot.create(params: { name: string; image: string | Image; resources?; entrypoint?; regionId?; sandboxClass? }, options?: { onLogs?; timeout? }): Promise<Snapshot>
daytona.snapshot.get(idOrName) / list(query?) / delete(snapshot) / activate(snapshot)
sandbox.delete(timeout?: number, wait?: boolean): Promise<void>
```
"Restore" = create from snapshot: `daytona.create({ snapshot: "my-snapshot" })` (package types; docs: pass a snapshot name, e.g. `daytona.v0.create({ snapshot: "daytona-small" })`).
Lifecycle params (package types): `autoStopInterval` (default 15 min), `autoPauseInterval`, `autoArchiveInterval` (default 7 d), `autoDeleteInterval`, `ttlMinutes`, `kvm`, `ephemeral`, `spot`, `networkBlockAll`, `networkAllowList`; auto-stop and auto-pause cannot both be non-zero.

---

## 5. Pricing and published limits

### run.cloud (https://run.cloud/pricing/, https://docs.run.cloud/limits.md)
- iOS simulator: **$0.02 / minute** active. Android emulator: **$0.02 / minute** active. Xcode builds: **$0 per build (Free)**.
- Linux sandboxes: CPU **$0.00000492 / physical core / second**; memory **$0.00000083175 / GiB / second**; published example **$0.02083 / hour** for 1 vCPU + 4 GiB (before burst).
- Credits: **$5** simulator usage without a card; **$15/month covers up to 750 active simulator minutes**; $20 referral credit.
- Limits: concurrent sandboxes **100 / org**; reserved CPU **100 vCPUs**; reserved memory **409,600 MiB (400 GiB)**; free tier **10 simulators running at once** (iOS + Android combined; 11th returns 429 `free_tier_simulator_limit`); tunnels **100 total, 8 per sandbox**; unpaid ceiling **$5 without / $500 with** a payment method. Sandbox default lifetime 300 s, ceiling 24 h (package types). Default inactivity timeout 60 s (docs).

### e2b (https://e2b.dev/pricing)
- **$0.0504 / vCPU-hour**, **$0.0162 / GiB RAM-hour** (no per-minute device pricing; that is the published unit).
- Hobby: **$100** one-time credit, 10 concurrent sandboxes, **1 h max session**. Pro: **$150/month** + usage, 100 concurrent, **24 h max session**; concurrency add-ons to 600 ($650/mo) or 1,100 ($1,150/mo).
- Paused sandboxes kept indefinitely by default unless `setPausedRetention` (docs + types).

### Daytona (https://www.daytona.io/pricing, https://www.daytona.io/docs/en/limits)
- **$0.0504 / vCPU-hour**, **$0.0162 / GiB-hour**; **$200 free** compute credit.
- Org tier limits: Tier 1 10 vCPU / 30 GiB storage / 10,000 req-min (memory published inconsistently: 10 GiB in one table, 20 GiB in another — flag on the page); Tier 2 100 vCPU / 200 GiB / 300 GiB; Tier 3 250 vCPU / 500 GiB / 2,000 GiB; Tier 4 500 vCPU / 1,000 GiB / 5,000 GiB; Enterprise custom. Sandbox creation 300–600/min by tier; lifecycle 10,000–50,000/min.
- Per-sandbox maxima (max vCPU/memory/disk): NOT CONFIRMED — the limits page states such limits exist but publishes no figures. `autoStopInterval` default 15 min is in the package types.

---

## 6. NOT CONFIRMED / undocumented

1. `@run-cloud/ui` `RemoteControl` props from the package itself — published package is an empty stub; props known only from https://docs.run.cloud/platform/embed-simulator.md. Full TS callback signatures not published anywhere.
2. run.cloud `hardTimeout` maximum (only `"10m"` examples).
3. run.cloud Xcode build wall-clock time limit (source limits 500 MiB / 4 GiB are published; no build-duration figure).
4. e2b Android templates other than `android-16` (none published).
5. Daytona per-sandbox resource maxima (page states limits exist, publishes no numbers); Tier 1 memory contradicts itself on the page (10 vs 20 GiB).
6. No "device-minute" unit for e2b (vCPU-hour/GiB-hour only) — budget accordingly.
7. github.com/iam-shakir/JXAgent cloned empty standalone, but the shared workspace has the real monorepo ("forge"): `@forge/devices` pins `@run-cloud/sdk ^0.84.1`; `@forge/build` pins `e2b ^2` + `@daytona/sdk ^2` — matching inspected versions; on `@daytona/sdk` 2.x the 0.x methods live under `daytona.v0.*`.
