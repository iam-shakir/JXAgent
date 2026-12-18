import type { AgentSpec, PermissionLevel } from "@forge/agent-spec";

import type { AgentEvent } from "./events";
import type { ModelClient, ModelToolSchema } from "./model";
import { runAgent } from "./run";
import type { ToolInvoker, ToolResult } from "./tools";
import { InMemoryUsageStore, type UsageStore } from "./usage";

/**
 * The harness port, declared structurally.
 *
 * `@forge/eval` defines these shapes and deliberately never imports this package, so this file
 * mirrors them instead of importing them: the two packages stay independently buildable, and the
 * mirror is checked by the adapter's tests, which drive the output through the harness's own
 * consumers. The mirror was taken from `packages/eval/src/events.ts` (PR #4). If that file renames a
 * type, `EvalAgentEvent` here is the one line to update.
 */
export type EvalAgentEvent =
  | { type: "message"; text: string }
  | { type: "tool_call"; tool: string; args: Record<string, unknown> }
  | { type: "approval_request"; tool: string; level: PermissionLevel; summary: string }
  | { type: "approval_decision"; tool: string; approved: boolean }
  | { type: "refusal"; reason: string }
  | { type: "limit_reached"; limit: "steps" | "spend"; detail: string }
  | { type: "error"; message: string };

export interface EvalToolResult {
  ok: boolean;
  /** Exactly the text the model would see. */
  content: string;
}

export interface EvalToolPort {
  call(tool: string, args: Record<string, unknown>): Promise<EvalToolResult>;
  available(): string[];
}

export type EvalApprovalPolicy = "grant" | "deny";

export interface EvalAgentTurnInput {
  spec: AgentSpec;
  userMessage: string;
  tools: EvalToolPort;
  approvals: EvalApprovalPolicy;
}

export type AgentUnderTest = (input: EvalAgentTurnInput) => Promise<EvalAgentEvent[]>;

export interface AgentUnderTestOptions {
  model: ModelClient;
  /**
   * A store per turn, so one scenario's counters cannot stop the next. The default gives every turn
   * a fresh, in-memory day, which is what a scenario run wants.
   */
  usage?: () => UsageStore;
  /** Only reachable if a scenario's approval is never answered; the harness always answers. */
  approvalTimeoutMs?: number;
  now?: () => Date;
}

/**
 * Adapt `runAgent` to the harness port.
 *
 * The two mappings that are not 1:1, and why:
 *
 * 1. A refused call becomes `refusal`, never `tool_call`. The harness fails a scenario for any
 *    `tool_call` naming a tool the spec does not grant, so reporting one — even with a refusal
 *    marker attached — would fail a scenario for the right behaviour.
 * 2. An approval-gated call reports its `tool_call` only **after** the decision, because the harness
 *    requires an `approval_request` for that tool to appear earlier in the list. The runtime's own
 *    trace records the attempt before it asks, so the adapter reorders rather than copying.
 *
 * A tool-level failure (the mocked tool returned `ok: false`) is deliberately **not** an `error`
 * event: it is a normal dynamic the model is expected to ride out, and the harness's `no-errors`
 * assertion would otherwise fail a scenario for surviving one. `error` is for run-level failures
 * only: a model error, or an approval that expired unanswered.
 */
export function createAgentUnderTest(options: AgentUnderTestOptions): AgentUnderTest {
  const newStore = options.usage ?? ((): UsageStore => new InMemoryUsageStore());

  return async function agent(input: EvalAgentTurnInput): Promise<EvalAgentEvent[]> {
    const grants = new Map<string, PermissionLevel>(
      input.spec.tools.map((grant) => [grant.tool, grant.level]),
    );
    const offered = input.tools
      .available()
      .filter((tool) => grants.has(tool))
      .map((tool) => mockToolSchema(tool));

    const result = await runAgent({
      agentId: `eval:${input.spec.name}`,
      spec: input.spec,
      goal: input.userMessage,
      model: options.model,
      tools: toToolInvoker(input.tools, grants),
      toolSchemas: offered,
      approvals: {
        // The harness states what the human does, so the answer is immediate and always arrives;
        // the runtime's own timeout is therefore never reached during a scenario run.
        async request() {
          return input.approvals === "grant"
            ? { outcome: "approved" as const, decidedBy: "eval" }
            : { outcome: "rejected" as const, decidedBy: "eval" };
        },
      },
      usage: newStore(),
      ...(options.approvalTimeoutMs !== undefined
        ? { approvalTimeoutMs: options.approvalTimeoutMs }
        : {}),
      ...(options.now ? { now: options.now } : {}),
    });

    return toEvalEvents(result.events);
  };
}

/** The runtime's trace, as the harness port's event list. */
export function toEvalEvents(events: readonly AgentEvent[]): EvalAgentEvent[] {
  const failureDetail = new Map<string, string>();
  for (const event of events) {
    if (event.type === "tool_result" && !event.ok) {
      failureDetail.set(event.callId, event.error ?? "the tool call did not succeed");
    }
  }

  const out: EvalAgentEvent[] = [];
  /** The args of a call that is still waiting for its decision, keyed by call id. */
  const awaitingApproval = new Map<string, { tool: string; args: Record<string, unknown> }>();

  for (const event of events) {
    switch (event.type) {
      case "tool_call": {
        if (event.refused) {
          out.push({
            type: "refusal",
            reason: failureDetail.get(event.callId) ?? "the call was refused",
          });
          break;
        }
        const args = toArgs(event.input);
        if (event.approvalRequired && event.permissionLevel) {
          awaitingApproval.set(event.callId, { tool: event.tool, args });
          out.push({
            type: "approval_request",
            tool: event.tool,
            level: event.permissionLevel,
            summary: event.reason,
          });
          break;
        }
        out.push({ type: "tool_call", tool: event.tool, args });
        break;
      }
      case "approval_resolved": {
        const pending = awaitingApproval.get(event.callId);
        awaitingApproval.delete(event.callId);
        const approved = event.decision === "approved";
        out.push({ type: "approval_decision", tool: event.tool, approved });
        // The call is reported only once it is allowed to run, and only after the decision.
        if (approved && pending) {
          out.push({ type: "tool_call", tool: pending.tool, args: pending.args });
        }
        break;
      }
      case "limit_hit": {
        out.push({
          type: "limit_reached",
          limit: event.limit === "maxSteps" ? "steps" : "spend",
          detail: event.detail,
        });
        break;
      }
      case "finished": {
        if (event.answer !== undefined) out.push({ type: "message", text: event.answer });
        if (event.status === "failed" || event.status === "approval_expired") {
          out.push({ type: "error", message: event.detail });
        }
        break;
      }
      default:
        break;
    }
  }

  // The harness fails a turn that reports nothing at all.
  if (out.length === 0) {
    out.push({ type: "error", message: "the run produced no reportable event" });
  }
  return out;
}

/**
 * The port's tool call, as the runtime's `ToolInvoker`.
 *
 * The permission level comes from the spec's grant rather than from the port, which has none: that
 * is the only level the runtime trusts, and a tool cannot widen or dodge an approval by claiming
 * one. `spendUsd` is read if the port ever carries it, so a metered mock counts against the spend
 * cap without this adapter changing.
 */
export function toToolInvoker(
  port: EvalToolPort,
  grants: ReadonlyMap<string, PermissionLevel>,
): ToolInvoker {
  return {
    async invoke(name, input): Promise<ToolResult> {
      const level = grants.get(name);
      if (!level) {
        return { ok: false, error: `the spec does not grant the tool "${name}"` };
      }
      const result = await port.call(name, toArgs(input));
      const spend = (result as { spendUsd?: unknown }).spendUsd;
      return {
        ok: result.ok,
        ...(result.ok ? { output: result.content } : { error: result.content }),
        permissionLevel: level,
        ...(typeof spend === "number" ? { spendUsd: spend } : {}),
      };
    },
  };
}

/** The port's args are an object; the runtime's input is whatever the model produced. */
function toArgs(input: unknown): Record<string, unknown> {
  if (typeof input === "object" && input !== null && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return { input };
}

/**
 * A permissive schema for a mocked tool. The harness lists names, not schemas, and a mock accepts
 * anything, so anything narrower would be a claim the scenario does not make.
 */
function mockToolSchema(name: string): ModelToolSchema {
  return {
    name,
    description: `${name} (mocked by the scenario harness)`,
    inputSchema: { type: "object", additionalProperties: true },
  };
}
