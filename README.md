# Forge (working name) — JXAgent

Describe an agent in plain English; Forge builds the agent plus a cross-platform app, tests it on a real
emulator or simulator, and prepares it for release.

This repository is at **Phase 0 (Validate)**. Read `AGENTS.md` before changing anything. `PROGRESS.md`
says what is done, `DECISIONS.md` records decisions and the evidence behind them, `OPEN_QUESTIONS.md`
lists what we could not confirm, and `BACKLOG.md` holds deferred ideas.

## Layout

| Path | What it is |
| --- | --- |
| `apps/web` | Next.js builder web app; owns the live device view |
| `packages/devices` | `DeviceProvider` interface — the only place a device SDK may be imported |
| `packages/build` | `BuildProvider` interface — the only place a build-sandbox SDK may be imported |
| `spikes` | Phase 0 spikes A–E, one rerunnable script each |

Everything outside `packages/devices` and `packages/build` calls those interfaces, never a provider SDK.
That keeps one vendor from leaking across the product and is the point of Phase 0 task 7.

## Setup

```bash
pnpm install
cp .env.example .env   # fill in the keys
pnpm typecheck
```

CI runs `pnpm typecheck` on every pull request (`.github/workflows/ci.yml`).

## Environment variables

See `.env.example`. Both provider keys are needed to run the spikes. Without a key a spike prints
`not possible, because ...` and exits non-zero rather than pretending to have measured anything.

## Spikes

```bash
pnpm spike:a   # build sandbox: E2B vs Daytona, Expo APK build, timings and cost
pnpm spike:b   # Android device control over run.cloud
pnpm spike:c   # live view in the browser and click-to-response latency
pnpm spike:d   # iOS simulator, remote Xcode build, JavaScript-only rebundle
pnpm spike:e   # Expo vs Flutter: build time, size, first-time success
```

Each spike prints timings and prices, or a plain `not possible, because ...`.

