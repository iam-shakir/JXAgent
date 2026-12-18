# Decisions

Every decision needs a measured number or a plain "not possible, because". Nothing here may claim a
number we have not run.

| # | Decision | Choice | Evidence | State |
| --- | --- | --- | --- | --- |
| D1 | Working name | Forge | — | Provisional (rename in `AGENTS.md` and the master prompt only) |
| D2 | Web builder stack | Next.js + TypeScript | Common stack that coding agents write reliably | Decided |
| D3 | Generated app framework | Expo / React Native, TypeScript | Spike E is written but not run: no sandbox key (OQ-10), so there is no number; Flutter remains the alternative | Pending spike E |
| D4 | Build sandbox provider | Daytona (E2B adapter kept, unused) | The owner declined `E2B_API_KEY` and provided `DAYTONA_API_KEY` on 2026-12-18, so Daytona is the provider Phase 0 runs on; `createBuildProvider()` picks by whichever key is present. Both adapters are written against their packages' own types: E2B on the documented `Sandbox` API, Daytona on the 0.x members reached through `daytona.v0` (OQ-11). Note for generated apps: E2B's Android image has no Google Play Services, so it must never be the only path. No build time or price measured yet | Implemented, pending spike A |
| D5 | Device and iOS-build provider | run.cloud (`@run-cloud/sdk`) | Its reference documents sessions, assets, Xcode builds and a browser embed; no alternative offers the same device layer | Decided |
| D6 | Live view | Signed session URL in a server-created session, embedded in an iframe for Phase 0 | OQ-3: the documented `RemoteControl` is not published yet, so it cannot be verified; the iframe keeps the flow testable now. Latency is still unmeasured (no run.cloud key, OQ-10) — see spike C | Decided for Phase 0 |
| D7 | Agent runtime | Cloud, TypeScript | Works on every platform; on-device tools added later as plugins | Decided |
| D8 | Agent tools | MCP | Avoids building each integration | Decided |
| D9 | Default agent limits | 25 steps, $2 per day | Users can change both in Settings | Decided |
| D10 | Test bar | 10 scenarios per agent, including injection and over-limit cases | — | Decided |
| D11 | Preview cost per minute | $0.02 per simulator minute; Xcode builds free; sandboxes $0.0504/vCPU-hour + $0.0162/GiB-hour | Published list prices, read 2026-12-18 — not measured, because the provider keys are unavailable (OQ-10). Enough to size a plan, not enough to compute real margin | Partly answered |

## Blockers

- The repository was created empty, which stopped the platform from attaching it (GitHub returns 409 for
  `git/ref/heads/main`). The owner is adding the first commit so the scaffold can be published.
- Phase 0 measurements are blocked: the owner declined the `E2B_API_KEY` and `RUN_CLOUD_API_KEY` requests on
  2026-12-18 (OQ-10). Every spike is written and rerunnable, but without the keys each one reports
  `not possible, because ...` instead of a measured number.

