# Progress

Current phase: **Phase 0 — Validate**. Phase 0 gate: a live emulator stream works in a browser.

| Phase | Goal | Gate | Status |
| --- | --- | --- | --- |
| 0 | Validate the risky assumptions with throwaway spikes | Live emulator stream works in a browser | In progress |
| 1 | Agent MVP: prompt to a working, approval-gated web agent | 5 sample agents pass scenario tests | Not started |
| 2 | Android builder: prompt to a tested APK | 7 of 10 benchmark prompts end in a working APK | Not started |
| 3 | iOS: same pipeline plus TestFlight | First generated app accepted into TestFlight | Not started |
| 4 | Desktop: Mac and Windows installers | Signed installers run on clean machines | Not started |
| 5 | Launch: metering, billing, security, beta | Paying beta users; cost per project known | Not started |

## Session log

| Date | Session | Did | Left |
| --- | --- | --- | --- |
| 2026-12-18 | Scaffold | Created the monorepo (apps/web, packages/devices, packages/build, spikes) and the context docs. Wrote the `DeviceProvider` and `BuildProvider` interfaces with run.cloud, E2B and Daytona adapters. | Spikes A–E need the provider keys to produce measured numbers; see `OPEN_QUESTIONS.md` and `DECISIONS.md`. |
| 2026-12-18 | Spikes | Wrote spikes A–E and the builder web page plus the session route. The provider keys were declined, so no spike has produced a number yet. | Numbers stay missing until the keys exist (OQ-10). |
| 2026-12-18 | Research | Confirmed every provider call against the official docs and the installed packages, and recorded the published list prices ($0.02 per simulator minute, Xcode builds free, $0.0504/vCPU-hour for sandboxes). OQ-1 to OQ-8 are resolved; the reference is kept in `docs/sdk-api-reference.md`. | OQ-10 to OQ-12 stay open: no spike has a measured number. |
| 2026-12-18 | Keys | Owner provided `RUN_CLOUD_API_KEY` and `DAYTONA_API_KEY` and declined `E2B_API_KEY`. Implemented the Daytona adapter against its real v0 types and made provider selection follow the key that is present, so all five spikes are now runnable. | Keys arrive with a new workspace, so the spikes still have to be run and metered (OQ-10). |
| 2026-12-18 | Phase 0 spikes | Ran all five against the real providers. The device layer is measured end to end, the live-view gate passed in a real browser (Android emulator streaming, tap round trip 557 ms), and device cost is confirmed at $0.02 per minute by run.cloud's own metering. Android APK builds failed on both sandbox providers for want of a JDK and Android SDK. Also found the roadmap wrong about run.cloud sandboxes being closed — they work on this account. | OQ-13 (which build image) blocks Phase 2; OQ-14 (Xcode build) is still unrun. |
| 2026-12-18 | Build image | Proved the Android toolchain installs inside a run.cloud sandbox in about 46 s, then hit "Gradle build daemon disappeared" during native linking at 8 GiB. Also learned three run.cloud sandbox rules the hard way and wrote them into `DECISIONS.md`: the 300 s default lifetime, a long `exec` stream closing early, and a missing man directory that breaks the JDK install. | Retry the build at 16 GiB with `--max-workers=2`; then snapshot the prepared sandbox (OQ-16). |

## Phase 0 checklist

- [ ] Each spike script runs from a clean checkout
- [ ] A browser page shows the live emulator and responds to a click
- [x] Click-to-response delay is measured (557 ms in the browser; $0.02 per device minute)
- [ ] `DECISIONS.md` names the framework and the live-view approach — the live-view approach is verified; the framework comparison still needs a build image
- [x] The devices and build interfaces exist, and each SDK is imported only inside its own package

