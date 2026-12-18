# Phase 0 spikes

Throwaway scripts that answer one question each. They produce timings and prices, or the plain
sentence `not possible, because ...`. They are not product code: nothing here ships.

| Spike | Question it answers | Needs |
| --- | --- | --- |
| A | Can a sandbox be driven from code, snapshot, restore, and build an Expo APK? What does it cost? | `E2B_API_KEY` (or `DAYTONA_API_KEY`) |
| B | Can an Android emulator be controlled and inspected from code? | `RUN_CLOUD_API_KEY`; optional `SPIKE_APK` |
| C | Is the live view usable, and what is the round-trip delay? | `RUN_CLOUD_API_KEY` |
| D | Do remote Xcode builds and JavaScript-only rebundles work? | `RUN_CLOUD_API_KEY`; `SPIKE_IOS_PROJECT` for the build steps |
| E | Expo or Flutter, by build time, size and first-time success? | `E2B_API_KEY` (or `DAYTONA_API_KEY`) |

Run each from a clean checkout with `pnpm spike:a` and so on. Every run prints a timings table; a failed
step is recorded as `fail` with its reason rather than aborting the rest.

## Environment

| Variable | Used by | Meaning |
| --- | --- | --- |
| `E2B_API_KEY` | A, E | E2B build sandboxes (the default provider) |
| `DAYTONA_API_KEY` | A, E | Daytona build sandboxes (the fallback) |
| `SPIKE_BUILD_PROVIDER` | A, E | `e2b` (default) or `daytona` |
| `RUN_CLOUD_API_KEY` | B, C, D | Devices, live view and Xcode builds |
| `SPIKE_APK` | B | Path to an APK to upload and install |
| `SPIKE_IOS_PROJECT` | D | Path to an Expo project for the Xcode build steps |
| `SPIKE_IOS_SCHEME` | D | Xcode scheme name |

Scripts load `.env` from the repository root; copy `.env.example` to `.env` first.

