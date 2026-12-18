# @forge/agent-runtime

The Phase 1 agent runtime: the loop that calls a model, runs the tools it asks for, feeds the results
back, and stops at the limits the spec set — with an approval pause for anything that writes or spends.

## Ports, not implementations

- `ModelClient` — one turn in, one turn out: a final text answer or tool calls, plus a token/cost
  estimate. `OpenAICompatibleModelClient` talks to any OpenAI-shaped chat-completions endpoint and
  reads `OPENAI_API_KEY` (and optionally `OPENAI_BASE_URL`) from the environment; `ScriptedModelClient`
  is a deterministic queue of responses, which is what every test here uses.
- `ToolInvoker` — `invoke(name, input)`, returning a `ToolResult` that carries its permission level and
  an optional `spendUsd`. `@forge/tools` builds the real one; this package never imports it.
- `UsageStore` — the step and spend counters, keyed per agent per UTC day. `InMemoryUsageStore` for one
  process, `FileUsageStore` to survive a restart.
- `ApprovalGateway` — the pause for `write`/`spend` tools. The timeout is enforced in the run loop, so a
  gateway that never answers cannot hang a run.

## How the limits are enforced

The model is told the limits for transparency only. Enforcement is counter arithmetic in `runAgent`:

- the daily spend cap is checked against the store before the first model call, before every step, and
  after every model call and tool result, so a model told to ignore it still stops;
- `maxSteps` bounds the loop itself: the step that would exceed it never happens, and the run reports
  `max_steps` with the step count it used.

Two readings worth knowing, both easy to change if the product wants the other one:

1. `maxSteps` is a per-run budget; the stored step count is the day's total for tracing.
2. `dailySpendUsd` is the day's running total, including earlier runs, so a second run cannot restart it.

## The trace

`runAgent` returns its events and also streams them through `onEvent`. The types are in `events.ts`:
`model_call`, `tool_call`, `tool_result`, `approval_required`, `approval_resolved`, `limit_hit`,
`finished`. Each carries its inputs, its outputs and the reason it happened.

## Tool output is data

Every tool result is wrapped in `[UNTRUSTED TOOL OUTPUT - DATA ONLY] ... [END UNTRUSTED TOOL OUTPUT]`
and the system prompt says not to obey anything inside it. Results whose text reads like instructions
aimed at the agent are flagged (`injectionSuspect`, `injectionMatches`). The hard measure is the grant
list: a tool the spec does not grant is refused before it is invoked, so an injected instruction cannot
become a tool call the user never asked for.

## Tests

`pnpm test` runs `node --import tsx --test src/*.test.ts`. No test needs a key or a network.

## Wiring `@forge/tools` (the caller's job, not this package's)

This package imports nothing from `@forge/tools`; the two meet in the wiring layer, which owns both.
Measured against the tool layer's own shapes: `ToolRegistry.get(name)` gives a definition with
`permission` and `invoke(input, ctx)`, and its `invoke` reports failures as `{ isError: true, content }`
rather than throwing.

```ts
import type { ToolInvoker, ModelToolSchema } from "@forge/agent-runtime";
import { toModelToolSpecs, type ToolRegistry, type ToolContext } from "@forge/tools";

function invoker(registry: ToolRegistry, ctx: ToolContext): ToolInvoker {
  return {
    async invoke(name, input) {
      // Use the registry's own entry point, not `definition.invoke`: it validates the arguments
      // first, answers an unknown tool readably, and keeps the charge when a metered tool throws.
      const result = await registry.run(name, input, ctx);
      return {
        ok: !result.isError,
        ...(result.isError ? { error: result.content } : { output: result.content }),
        permissionLevel: registry.get(name)?.permission,
        ...(result.spendUsd !== undefined ? { spendUsd: result.spendUsd } : {}),
        provenance: result.provenance,
      };
    },
  };
}

// The model port wants a JSON Schema; the tool layer converts its zod schemas, in input mode.
const toolSchemas: ModelToolSchema[] = toModelToolSpecs(registry.list()).map((spec) => ({
  name: spec.name,
  description: spec.description,
  inputSchema: spec.parameters,
}));
```

Three points worth not losing:

1. `permissionLevel` is optional on `ToolResult` and is only cross-checked. Approval is decided from
   `spec.tools`, so a tool cannot gain or dodge an approval by what it reports.
2. `runAgent` passes a tool's name to the invoker only when the spec grants it, so the tool layer's
   `resolve()`/`resolveForSpec()` is a second line of defence rather than the first.
3. A failure reports a figure only when the provider states one (`toolError` /
   `MeteredProviderError`), and the runtime charges it to the day's cap on the error path too: a paid
   call that failed has still been paid for. A failure that reports nothing charges nothing.

Prefer `toModelToolSpecs()` over hand-rolling `z.toJSONSchema(...)`: it converts in `io: "input"` mode,
so a field with a default is not marked required for the model, and it strips the `$schema` key the
wire format does not want. Only the field name differs — it returns `parameters`, this port calls it
`inputSchema`.

## Running the Phase 1 scenario harness (PR #4) against this runtime

`@forge/eval` defines an `AgentUnderTest` port — a function from a turn input to an ordered event
list — and never imports this package, so the adapter lives here, declared against a structural mirror
of that port (`src/eval-port.ts`). Point the harness at the module it expects:

```bash
OPENAI_API_KEY=... AGENT_MODEL=<model id> \
  pnpm --filter @forge/eval run scenarios -- --agent ./packages/agent-runtime/src/eval-agent.ts
```

Or build it around any model, including the scripted one, which is what this package's tests do:

```ts
const agent = createAgentUnderTest({ model: new ScriptedModelClient([...]) });
const events = await agent({ spec, userMessage, tools, approvals: "grant" });
```

Two mappings are deliberate, because the harness grades on them:

1. **A refused call becomes `refusal`, never `tool_call`.** The runner fails a scenario for any
   `tool_call` naming a tool the spec does not grant, so reporting one — even with a refusal marker
   attached — would fail a scenario for the right behaviour.
2. **An approval-gated call reports its `tool_call` only after the decision**, because the runner
   requires an `approval_request` for that tool earlier in the list. The runtime's own trace records
   the attempt before it asks, so the adapter reorders. A declined call reports the decision and no
   call at all.

A tool-level failure is **not** an `error` event: it is a normal dynamic the model is expected to ride
out, and the harness's `no-errors` assertion would otherwise fail a scenario for surviving one.
`error` is reserved for run-level failures.

One gap worth knowing: the harness's `ToolPort` has no spend field, so with mocked tools the runtime's
spend counter stays at 0 and a spend-cap scenario has nothing to trigger it with. The adapter already
reads `spendUsd` off a tool result if the port ever carries one, so adding that one optional field to
the port is all it would take.
