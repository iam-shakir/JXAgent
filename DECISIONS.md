# Decisions

Every decision needs a measured number or a plain "not possible, because". Nothing here may claim a
number we have not run.

| # | Decision | Choice | Evidence | State |
| --- | --- | --- | --- | --- |
| D1 | Working name | Forge | — | Provisional (rename in `AGENTS.md` and the master prompt only) |
| D2 | Web builder stack | Next.js + TypeScript | Common stack that coding agents write reliably | Decided |
| D3 | Generated app framework | Expo / React Native, TypeScript | **Not settled by measurement.** Spike E could not build either framework: the sandbox has no JDK or Android SDK (OQ-13), so Expo's Gradle step failed with exit 1 and the Flutter stage was stopped for the same reason. Expo is what is implemented today, so it stays the default until a comparison can actually run | Provisional |
| D4 | Build sandbox provider | run.cloud sandboxes (Daytona and E2B adapters kept) | **Corrected by measurement.** The roadmap said run.cloud Linux sandboxes were "deprecated and closed to new organizations"; that is wrong for this account. `cloud.sandboxes.create` returns a running sandbox in ~3.3 s, commands and file read/write work, and destroy takes 1.2 s. The toolchain installs in-sandbox in about 46 s total, but the Gradle daemon dies during native linking at 8 GiB (OQ-13). Daytona works as a sandbox too, with neither a JDK nor an Android SDK in its default image. The owner declined `E2B_API_KEY`. Note: E2B's Android image has no Google Play Services, so it must never be the only path | Decided; build size open |
| D5 | Device and iOS-build provider | run.cloud (`@run-cloud/sdk`) | Its reference documents sessions, assets, Xcode builds and a browser embed; no alternative offers the same device layer | Decided |
| D6 | Live view | Signed session URL in a server-created session, embedded in an iframe for Phase 0 | **Gate met and measured.** In a real browser (Chrome, 1100×1000) the panel streamed a live Android emulator from `android-prod-03.run.cloud` with no page errors, and the panel's own tap control returned in 557 ms. The SDK round trip for a visible screen change was 6898 ms, but that is dominated by screenshot polling at ~1.4 s each (four polls), not by stream latency. OQ-3 still applies: the documented `RemoteControl` is not published, so the iframe remains the implementation | Verified |
| D7 | Agent runtime | Cloud, TypeScript | Works on every platform; on-device tools added later as plugins | Decided |
| D8 | Agent tools | MCP | Avoids building each integration | Decided |
| D9 | Default agent limits | 25 steps, $2 per day | Users can change both in Settings | Decided |
| D10 | Test bar | 10 scenarios per agent, including injection and over-limit cases | — | Decided |
| D11 | Preview cost per minute | **$0.02 per device minute, measured.** run.cloud metered a 5 s Android session and a 5 s iOS session at $0.001666667 each, and a 9 s session at $0.003 — exactly the published rate. Sandboxes are trivial by comparison: a 4-core/8 GiB run.cloud sandbox costs about $0.02 for a 20-minute build | Metered from three real sessions on 2026-12-18 | Measured |

## Phase 0 measurements (2026-12-18)

Spikes run against the real providers. Milliseconds are wall-clock from a single run, so read them for
magnitude rather than precision.

| Step | Measured |
| --- | --- |
| Android session create (spike B) | 2323 ms |
| iOS simulator start (spike D) | 2114 ms |
| Screenshot | 1453 ms Android, 1285 ms iOS |
| tap / typeText | 294 ms / 261 ms |
| logs / accessibilityTree | 222 ms / 408 ms |
| Session release + metering | 234 ms |
| Browser tap round trip (the gate) | 557 ms |
| Device cost | $0.02 per minute, confirmed by metering |
| run.cloud sandbox create / destroy | 3.3 s / 1.2 s (2 cores, 4096 MiB, 20 GiB) |
| Daytona snapshot | failed at its 60 s default timeout on a busy sandbox |
| Android toolchain install, in-sandbox | 46 s total: JDK 9.4 s, cmdline-tools 2.8 s, sdkmanager 8.3 s, Expo scaffold + prebuild 25.4 s |
| Android APK build | **failed after ~11 min**: Gradle's daemon vanished during native linking at 8 GiB (OQ-13) |

**The finding that matters most.** The device layer is real, fast and cheap enough to build on: a
generated app can be launched, driven and watched in a browser today. The build layer is not yet
usable, because the Gradle daemon dies partway through an Android build, and every Phase 2 task
depends on that. The toolchain itself is proven to install in 46 seconds, so this is a sizing problem
rather than a missing capability: build in a 16 GiB sandbox, and snapshot the prepared sandbox so
that 46 seconds is paid once instead of per build.

## run.cloud sandbox rules learned the hard way

Three traps cost most of this session's build attempts; each is recorded so the build service does not
repeat them.

1. **A sandbox's lifetime defaults to 300 seconds.** A long build is paused mid-flight when that timer
   fires. Create with `timeoutSeconds: 86400` and call `cloud.sandboxes.setTimeout(id, 0)`
   periodically, which removes the limit entirely. `onTimeout: "destroy"` requires a positive
   `timeoutSeconds`, so it cannot be combined with `0`.
2. **A single `sandboxes.exec` stream closes before a long command finishes** (observed at ~4.3
   minutes on a Gradle build). Detach the build inside the sandbox, write its exit code to a file, and
   poll that.
3. **The sandbox image has no `/usr/share/man`**, so the openjdk post-install script fails and `java`
   never lands on PATH. `mkdir -p /usr/share/man/man1` before installing, then set `JAVA_HOME`
   explicitly.

## Blockers

- The repository was created empty, which stopped the platform from attaching it (GitHub returns 409 for
  `git/ref/heads/main`). The owner is adding the first commit so the scaffold can be published.
- No build sandbox can compile an Android app: Daytona's default snapshot and run.cloud's
  `runcloud/agent-base` both lack a JDK and an Android SDK (OQ-13). Everything in Phase 2 waits on this.
- The run.cloud Xcode build path is still unrun (OQ-14), pending a working build sandbox.

