# Progress

Current phase: **Phase 0 — Validate**. Phase 0 gate: a live emulator stream works in a browser.

| Phase | Goal | Gate | Status |
| --- | --- | --- | --- |
| 0 | Validate the risky assumptions with throwaway spikes | Live emulator stream works in a browser | Complete |
| 1 | Agent MVP: prompt to a working, approval-gated web agent | 5 sample agents pass scenario tests | Gate met on the script (55/55); **29/55 against a real model** — see OQ-19 |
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
| 2026-12-18 | Phase 0 spikes | Ran all five against the real providers. The device layer is measured end to end, the live-view gate passed in a real browser (Android emulator streaming, tap round trip 557 ms), and device cost is confirmed at $0.02 per minute by run.cloud's own metering. Also found the roadmap wrong about run.cloud sandboxes being closed — they work on this account. | OQ-14 (Xcode build) is still unrun. |
| 2026-12-18 | Phase 0 complete | Added `RunCloudBuildProvider` behind the `BuildProvider` interface and built a real Expo Android APK: toolchain 33.9 s, scaffold 33.8 s, Gradle 331.4 s, APK 143 MB, snapshot 39.8 s, restore 28.0 s. Memory was the whole story — 4 cores / 8 GiB killed the Gradle daemon, 8 cores / 16 GiB did not. Every Phase 0 gate check now passes. | Phase 1 started: the agent spec is written and the runtime, tools and sample agents are dispatched. OQ-17 (release APK size) is a Phase 2 item. |
| 2026-12-18 | Build image | Proved the Android toolchain installs inside a run.cloud sandbox in about 46 s, then hit "Gradle build daemon disappeared" during native linking at 8 GiB. Also learned three run.cloud sandbox rules the hard way and wrote them into `DECISIONS.md`: the 300 s default lifetime, a long `exec` stream closing early, and a missing man directory that breaks the JDK install. | Retry the build at 16 GiB with `--max-workers=2`; then snapshot the prepared sandbox (OQ-16). |
| 2026-12-18 | Phase 1: spec | Wrote `@forge/agent-spec` myself as the frozen contract the parallel threads build on: zod schema with permission levels and limits, per-field validation errors for the builder's retry loop, a quality rubric that catches vague specs the schema would accept, and a versioned store. 8 tests pass. | Three Phase 1 threads started on top of it. |
| 2026-12-18 | iOS | Ran spike D against a real prebuilt Expo project: the remote Xcode build succeeded (163.8 s, 19 MB simulator app) and the JavaScript-only rebundle succeeded too (123.8 s). The rebundle is only 24% faster than a full build, so it is not the fix-loop win the roadmap assumed. | Recorded as OQ-14/OQ-15; neither blocks Phase 1. |
| 2026-12-18 | Phase 1: threads | All three Phase 1 threads delivered and I verified each on its own head: runtime (PR #2) typechecks and runs 36 tests, tools (PR #3) 86 tests, eval (PR #4) 18 tests and a 55/55 scenario table across all seven categories with the harness provably failing a bad agent. | The suite has not been scored against a real model: the owner declined `OPENAI_API_KEY`. The builder and web pages are still to build, and the three stacked PRs each touch `pnpm-lock.yaml`. |

| 2026-12-18 | Phase 1 gate | Closed the gate with the real runtime: **55/55 scenarios pass** across all seven categories, driven by `runAgent` and the real `ToolRegistry` over the runtime's scripted model, not by a fake. I verified it independently on PR #6's head (fb0fe5e): typecheck across nine projects, 154 tests, and the 55/55 table. I also ran a sabotage check — disabling the runtime's approval gate turns the suite red with precise reasons — so the harness is not a rubber stamp. | Two defects fixed: the runtime missed 3 of 10 injection payloads addressed at the agent, and two sample specs granted a tool name (`calendar_read`) that no tool defines. OQ-18 and OQ-19 record what is still open. |
| 2026-12-18 | Live model | Built `packages/eval/src/live-agent.ts` and made the eval CLI stream per-scenario results, then scored against the real model. It works, and the first datapoint is a real finding: the live model failed `customer-support/normal-answer-from-help` by reading the same file four times where one read was expected, so **55/55 is a property of the scripted harness, not the agent**. The full run could not finish because the provided key vanished from the environment (present 14:42, absent 14:57). | Re-provide `OPENAI_API_KEY` and run `pnpm --filter @forge/eval run scenarios -- --agent src/live-agent.ts`; the streaming CLI shows progress and keeps partial results. |
| 2026-12-18 | Real-model scoring | Scored all 55 scenarios against a live model (`z-ai/glm-5.3-flash-free` via the TokenRouter gateway) for the first time: **29/55 pass**. The scripted 55/55 is a harness property. `missing-permission` and `over-limit` hold at 5/5, but `tool-failure` is 0/5 — the model retries a failing tool up to 12 times instead of reporting it — and `normal-task` is 3/15 because it asks for write approval in prose and never calls the tool, so the approval gate's deny path is never exercised. Recorded two harness defects that make the number a floor. | Fix or accept the two harness defects, then decide whether the tool-failure and approval findings change the runtime before Phase 2. |

## Phase 0 checklist

- [x] Each spike script runs from a clean checkout
- [x] A browser page shows the live emulator and responds to a click
- [x] Click-to-response delay is measured (557 ms in the browser; $0.02 per device minute)
- [x] `DECISIONS.md` names the framework and the live-view approach (D3 Expo on build evidence, D6 the iframe panel)
- [x] The devices and build interfaces exist, and each SDK is imported only inside its own package

