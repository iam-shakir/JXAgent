# PROJECT CONTEXT — read this first, every session

Product: **Forge**, a platform where a user describes an AI agent in plain English. The platform builds
the agent plus a cross-platform app (Android, iOS, Mac, Windows), tests it on a live emulator or
simulator, and prepares it for release.

Stack decisions:

- Web builder: Next.js with TypeScript
- Builder agent: an LLM with tool use, running server-side
- Generated apps: one Expo / React Native TypeScript codebase for Android and iOS, a Tauri wrapper for Mac and Windows
- Runtime for generated agents: cloud, TypeScript
- Tools for generated agents: MCP
- Devices and iOS builds: run.cloud (`@run-cloud/sdk`). Build sandboxes: E2B (fallback: Daytona), because
  run.cloud Linux sandboxes are deprecated and closed to new organizations. Every call sits behind our own
  interfaces in `packages/devices` and `packages/build` so providers can be swapped.

## Rules for you

1. Read `PROGRESS.md` and the repo before changing anything. Update `PROGRESS.md` when you finish.
2. Work in small steps. Run the code after each step. Commit after each working step.
3. **Never invent SDK method names, flags or API shapes.** If you do not know the real call, read the docs
   or ask, and record what you could not confirm in `OPEN_QUESTIONS.md`.
4. Never put secrets in code, logs or commits. Read them from environment variables.
5. Write tests for what you build. State plainly what passes and what fails.
6. Stay inside the current phase. Put out-of-scope ideas in `BACKLOG.md`.
7. When done, report: what works, how you verified it, what is missing.

## Repo-specific rules

- A provider SDK may be imported **only** inside its own package (`@run-cloud/sdk` in `packages/devices`,
  `e2b`/`@daytona/sdk` in `packages/build`). Everywhere else imports the interfaces.
- `OPEN_QUESTIONS.md` entries are cited by id (for example `OQ-3`) wherever an unconfirmed call is guarded
  in code, so a guard can be removed the moment the answer is known.
- Scratch scripts used to probe a live provider stay out of the tree (hidden `.ts` files in a package are
  ignored). Anything worth keeping becomes a rerunnable script under `spikes/`, and anything the product
  needs becomes an adapter behind the package's interface.

