import type { AgentEvent } from "@forge/agent-runtime";

export interface TraceRow {
  runId: string;
  seq: number;
  at: string;
  step?: number;
  kind: AgentEvent["type"];
  title: string;
  reason?: string;
  durationMs?: number;
  /** The inputs, outputs and reasons the row shows, with absent fields left out. */
  detail: Record<string, unknown>;
}

function compact(input: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
}

/** One trace row per run event: every model call and tool call with its inputs, output and reason. */
export function traceRows(input: { runId: string }, events: readonly AgentEvent[]): TraceRow[] {
  return events.map((event) => toRow(input.runId, event));
}

function toRow(runId: string, event: AgentEvent): TraceRow {
  switch (event.type) {
    case "model_call":
      return {
        runId,
        seq: event.seq,
        at: event.at,
        step: event.step,
        kind: event.type,
        title: event.error === undefined ? `model call (${event.model})` : `model call failed (${event.model})`,
        reason: event.reason,
        durationMs: event.durationMs,
        detail: compact({
          model: event.model,
          offeredTools: event.tools.map((tool) => tool.name),
          responseKind: event.response?.kind,
          text: event.response?.text,
          toolCalls: event.response?.calls?.map((call) => ({
            name: call.name,
            input: call.input,
            reason: call.reason,
          })),
          usage: event.response?.usage,
          error: event.error,
        }),
      };
    case "tool_call":
      return {
        runId,
        seq: event.seq,
        at: event.at,
        step: event.step,
        kind: event.type,
        title: `${event.tool}${
          event.refused === true ? " (refused)" : event.approvalRequired ? " (approval required)" : ""
        }`,
        reason: event.reason,
        detail: compact({
          tool: event.tool,
          input: event.input,
          permissionLevel: event.permissionLevel,
          approvalRequired: event.approvalRequired,
          refused: event.refused,
        }),
      };
    case "tool_result":
      return {
        runId,
        seq: event.seq,
        at: event.at,
        step: event.step,
        kind: event.type,
        title: `${event.tool} ${event.ok ? "succeeded" : "failed"}`,
        durationMs: event.durationMs,
        detail: compact({
          tool: event.tool,
          ok: event.ok,
          output: event.output,
          error: event.error,
          permissionLevel: event.permissionLevel,
          spendUsd: event.spendUsd,
          injectionSuspect: event.injectionSuspect,
          injectionMatches: event.injectionMatches,
          permissionMismatch: event.permissionMismatch,
          provenance: event.provenance,
        }),
      };
    case "approval_required":
      return {
        runId,
        seq: event.seq,
        at: event.at,
        step: event.step,
        kind: event.type,
        title: `approval requested for ${event.tool}`,
        reason: event.reason,
        detail: compact({
          requestId: event.requestId,
          tool: event.tool,
          input: event.input,
          level: event.level,
          expiresAt: event.expiresAt,
        }),
      };
    case "approval_resolved":
      return {
        runId,
        seq: event.seq,
        at: event.at,
        step: event.step,
        kind: event.type,
        title: `approval ${event.decision} for ${event.tool}`,
        detail: compact({
          requestId: event.requestId,
          tool: event.tool,
          decision: event.decision,
          decidedBy: event.decidedBy,
          note: event.note,
          waitedMs: event.waitedMs,
        }),
      };
    case "limit_hit":
      return {
        runId,
        seq: event.seq,
        at: event.at,
        kind: event.type,
        title: `limit reached: ${event.limit}`,
        reason: event.detail,
        detail: compact({ limit: event.limit, value: event.value, used: event.used, detail: event.detail }),
      };
    case "finished":
      return {
        runId,
        seq: event.seq,
        at: event.at,
        kind: event.type,
        title: `run ${event.status}`,
        reason: event.detail,
        detail: compact({
          status: event.status,
          answer: event.answer,
          steps: event.steps,
          spendUsd: event.spendUsd,
        }),
      };
  }
}
