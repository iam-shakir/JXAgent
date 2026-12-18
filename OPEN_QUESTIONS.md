# Open questions

Things we could not confirm from the official documentation, and what would settle each one. Code that
depends on an unanswered item cites its id (for example `OQ-3`) in a guard instead of guessing.

| Id | Question | What would settle it | State |
| --- | --- | --- | --- |
| OQ-1 | **Resolved.** A point is `{ x, y }`, normalised to the display from top-left `{0,0}` to bottom-right `{1,1}`; swipe takes `from`/`to` plus an optional `durationMs`; keys take `key` plus optional `modifiers`/`durationMs`. Source: docs.run.cloud/platform/simulator-interactions | — | Resolved |
| OQ-2 | **Resolved.** A running session accepts `installAsset(id, assetId)`, and asset ids can also be passed to `create` as `installAssets`. Confirmed against the installed `@run-cloud/sdk` types. | — | Resolved |
| OQ-3 | **Resolved.** `@run-cloud/ui` is not published: its only version, `0.0.0-stage`, describes itself as "Temporary package placeholder for staged publishing" and holds two files (`package.json`, `README.md`) and no code, so `RemoteControl` cannot be imported. The props are documented at docs.run.cloud/platform/embed-simulator; Phase 0 embeds the signed session URL in a plain iframe and swaps in the component when it ships. | the published package | Resolved |
| OQ-4 | **Resolved.** `mobile.launch` takes `{ assetId }` or `{ buildId }` plus a required `options.idempotencyKey`. Confirmed against the installed types. | — | Resolved |
| OQ-5 | **Resolved.** `XcodeBuildArtifact.assetId` is typed `string | null`, with `available` and `installable` flags; the full build, wait, cancel, logs, events and artifact-download surface is in the installed types. | — | Resolved |
| OQ-6 | **Resolved.** `sandbox.sandboxId`, `snapshot.snapshotId`, `commands.run`, `files.write/read`, `Sandbox.connect` and `kill` all compile against the installed `e2b` types. | — | Resolved |
| OQ-7 | **Resolved into OQ-11.** Daytona file I/O stays on command execution, which uses only a confirmed call. | — | Resolved |
| OQ-8 | **Resolved as published list prices, not measured.** run.cloud simulators $0.02/min with Xcode builds free; build sandboxes $0.0504/vCPU-hour and $0.0162/GiB-hour on both E2B and Daytona. No run has been metered, so margin still cannot be computed from real data (OQ-10). | a metered run once the keys exist | Partly answered |
| OQ-9 | run.cloud has no desktop previews and does not mention Windows. Can a Tauri project be built through it? | Phase 4 research | Open — Phase 4 |
| OQ-10 | **Resolved.** Keys, decided by the owner on 2026-12-18: `RUN_CLOUD_API_KEY` and `DAYTONA_API_KEY` provided, `E2B_API_KEY` declined. Spikes B, C and D ran and produced measured numbers including metered device cost; spikes A and E ran and failed for a documented reason (no JDK or Android SDK in the default sandbox image). | — | Resolved |
| OQ-11 | **Resolved.** The v0 types give every call this adapter needs: `create(params, {timeout})`, `get(id)`, `delete(sandbox, timeout?, wait?)`, `sandbox.process.executeCommand(command, cwd?, env?, timeout?)` returning `{ exitCode, result }`, `sandbox.fs.uploadFile(buffer, path)` and `downloadFile(path)`, and `sandbox.createSnapshot(name, timeout?)`. Implemented and typechecked. | — | Resolved |
| OQ-12 | The run.cloud `hardTimeout` maximum and the Xcode build duration limit are not published, so we cannot size a user's build budget from the docs. | run.cloud support or a metered run | Open |
| OQ-13 | Which prepared OCI image should the build sandboxes boot from? Neither Daytona's default snapshot nor run.cloud's `runcloud/agent-base` has a JDK or an Android SDK, so an Android APK cannot be built in either. run.cloud's `images.register(ref)` takes an existing OCI ref and does not yet support a Dockerfile build. | register and measure a candidate image, or install the SDKs at runtime and snapshot the result | Open — top Phase 0 blocker |
| OQ-14 | The run.cloud Xcode path (`cloud.xcode.build` and `rebundle`) is still unrun: spike D needs `SPIKE_IOS_PROJECT` pointed at a real Expo project, which needs a working build sandbox first. | run spike D with `SPIKE_IOS_PROJECT` set | Open — depends on OQ-13 |
| OQ-15 | Which source does an iOS build take? `buildIos` passes a `sourcePath` on the build machine, while the SDK also documents `XcodeSourceOptions`. Which one the builder should use per project is undecided. | read `XcodeSourceOptions` and test both against a real project | Open |

