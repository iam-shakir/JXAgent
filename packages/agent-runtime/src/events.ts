import type { PermissionLevel } from "@forge/agent-spec";

import type { ModelMessage, ModelToolCall, ModelToolSchema, ModelUsage } from "./model";
import type { ToolProvenance } from "./tools";

/** How a run ended. `approval_expired` and `failed` are the two states nobody asked for. */
export type RunStatus = "answered" | "max_steps" | "daily_spend" | "approval_expired" | "failed";

/** The limit that stopped a run. Names match the spec fields so a trace can point at the setting. */
export type LimitName = "maxSteps" | "dailySpendUsd";

interface EventEnvelope {
  seq: number;
  at: string;
  runId: string;
  agentId: string;
}

/**
 * One entry in the run's trace. Every event carries the inputs and outputs of the thing it
 * describes plus the reason it happened, so a trace screen can render the run without guessing.
 */
export type AgentEvent =
  | (EventEnvelope & {
      type: "model_call";
      step: number;
      model: string;
      /** Why the model was called: the goal, or what came back from the previous turn. */
      reason: string;
      system: string;
      messages: ModelMessage[];
      /** Exactly the tools the model was offered: the spec's grants, never more. */
      tools: ModelToolSchema[];
      /** Absent only when the call failed; `error` then says why. */
      response?: {
        kind: "text" | "tool_calls";
        text?: string;
        calls?: ModelToolCall[];
        usage: ModelUsage;
      };
      error?: string;
      durationMs: number;
    })
  | (EventEnvelope & {
      type: "tool_call";
      step: number;
      callId: string;
      tool: string;
      input: unknown;
      /**
       * The level from the spec's grant, which is what decides approval. A tool's own claim about
       * its level is never trusted here. Absent when the spec does not grant the tool at all.
       */
      permissionLevel?: PermissionLevel;
      approvalRequired: boolean;
      /** Why this call happened, as far as the trace knows. */
      reason: string;
      /** True when the spec does not grant the tool, so the call will be refused. */
      refused?: boolean;
    })
  | (EventEnvelope & {
      type: "tool_result";
      step: number;
      callId: string;
      tool: string;
      ok: boolean;
      /** The tool's raw output, as data. */
      output?: unknown;
      error?: string;
      permissionLevel?: PermissionLevel;
      spendUsd?: number;
      /** True when the output read like instructions aimed at the agent. */
      injectionSuspect: boolean;
      injectionMatches?: string[];
      /** The exact text fed back to the model: a delimited untrusted block, or our own error text. */
      modelText: string;
      /** True when the tool reported a level that disagrees with the spec's grant. */
      permissionMismatch?: boolean;
      provenance?: ToolProvenance;
      durationMs: number;
    })
  | (EventEnvelope & {
      type: "approval_required";
      step: number;
      requestId: string;
      callId: string;
      tool: string;
      input: unknown;
      level: PermissionLevel;
      reason: string;
      requestedAt: string;
      expiresAt: string;
    })
  | (EventEnvelope & {
      type: "approval_resolved";
      step: number;
      requestId: string;
      callId: string;
      tool: string;
      decision: "approved" | "rejected" | "expired";
      decidedBy?: string;
      note?: string;
      waitedMs: number;
    })
  | (EventEnvelope & {
      type: "limit_hit";
      limit: LimitName;
      /** The configured ceiling. */
      value: number;
      /** What the counter had reached. */
      used: number;
      detail: string;
    })
  | (EventEnvelope & {
      type: "finished";
      status: RunStatus;
      answer?: string;
      steps: number;
      spendUsd: number;
      detail: string;
    });

export type AgentEventSink = (event: AgentEvent) => void;
