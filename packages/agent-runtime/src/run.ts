import { APPROVAL_REQUIRED_LEVELS, type AgentSpec, type PermissionLevel } from "@forge/agent-spec";

import { settleApproval, type ApprovalGateway, type ApprovalRequest } from "./approvals";
import type { AgentEvent, LimitName, RunStatus } from "./events";
import {
  normalizeUsage,
  type ModelClient,
  type ModelMessage,
  type ModelToolCall,
  type ModelToolSchema,
} from "./model";
import { buildSystemPrompt } from "./prompt";
import type { ToolInvoker, ToolResult } from "./tools";
import { serializeToolOutput, wrapToolOutput } from "./untrusted";
import { utcDay, type UsageSnapshot, type UsageStore } from "./usage";

/** D9's spirit: a user who walks away from an approval should not leave an agent running for ever. */
export const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

export interface RunAgentOptions {
  /** Counters are keyed by this: one agent's spend must not stop another's run. */
  agentId: string;
  spec: AgentSpec;
  /** The user's request, in their words. */
  goal: string;
  model: ModelClient;
  tools: ToolInvoker;
  /** Schemas for the tools; anything the spec does not grant is dropped before the model sees it. */
  toolSchemas?: readonly ModelToolSchema[];
  approvals: ApprovalGateway;
  usage: UsageStore;
  approvalTimeoutMs?: number;
  now?: () => Date;
  runId?: string;
  onEvent?: (event: AgentEvent) => void;
}

export interface RunResult {
  runId: string;
  agentId: string;
  status: RunStatus;
  /** The agent's final answer, when it produced one. */
  answer?: string;
  /** Steps spent by this run. */
  steps: number;
  /** Tool calls this run asked the tools for, counted against the same cap as the steps. */
  toolCalls: number;
  /** Spend counted against the day by this run. */
  spendUsd: number;
  day: string;
  /** Steps on the day's counter, including earlier runs. */
  daySteps: number;
  /** Spend on the day's counter, including earlier runs. */
  daySpendUsd: number;
  /** The state the run ended in, and the sentence that explains it. */
  stop: { reason: RunStatus; detail: string };
  events: AgentEvent[];
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type EventBody = DistributiveOmit<AgentEvent, "seq" | "at" | "runId" | "agentId">;

/**
 * Run one task for one agent: call the model, run what it asks for, feed the results back, repeat
 * until it answers or a limit stops it.
 *
 * Two things here are deliberately not the model's business. Approval for `write`/`spend` tools
 * comes from the spec's grant, never from what the model or the tool says. The step and spend
 * counters are read and written through {@link UsageStore}, so a model that has been told to ignore
 * a limit still stops at it.
 */
export async function runAgent(options: RunAgentOptions): Promise<RunResult> {
  const { spec, model, tools, approvals, usage } = options;
  const now = options.now ?? (() => new Date());
  const runId = options.runId ?? newId("run");
  const day = utcDay(now());
  const events: AgentEvent[] = [];
  const approvalTimeoutMs = options.approvalTimeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;

  const grants = new Map<string, PermissionLevel>(spec.tools.map((grant) => [grant.tool, grant.level]));
  const offeredTools = (options.toolSchemas ?? []).filter((schema) => grants.has(schema.name));
  const system = buildSystemPrompt(spec, offeredTools);
  const messages: ModelMessage[] = [{ role: "user", content: options.goal }];

  let runSteps = 0;
  let runToolCalls = 0;
  let runSpendUsd = 0;
  let dayUsage: UsageSnapshot = await usage.read(options.agentId, day);
  let nextReason = "the user's request";

  const push = (body: EventBody): AgentEvent => {
    const event = {
      ...body,
      seq: events.length + 1,
      at: now().toISOString(),
      runId,
      agentId: options.agentId,
    } as AgentEvent;
    events.push(event);
    options.onEvent?.(event);
    return event;
  };

  const finish = (status: RunStatus, detail: string, answer?: string): RunResult => {
    push({
      type: "finished",
      status,
      ...(answer !== undefined ? { answer } : {}),
      steps: runSteps,
      spendUsd: runSpendUsd,
      detail,
    });
    return {
      runId,
      agentId: options.agentId,
      status,
      ...(answer !== undefined ? { answer } : {}),
      steps: runSteps,
      toolCalls: runToolCalls,
      spendUsd: runSpendUsd,
      day,
      daySteps: dayUsage.steps,
      daySpendUsd: dayUsage.spendUsd,
      stop: { reason: status, detail },
      events,
    };
  };

  const cap = spec.limits.dailySpendUsd;
  const maxSteps = spec.limits.maxSteps;
  const capReached = (): boolean => dayUsage.spendUsd >= cap;

  /** `used` is the counter's own value, straight from the store, which is what makes it evidence. */
  const stopForLimit = (
    limit: LimitName,
    value: number,
    used: number,
    detail: string,
    answer?: string,
  ): RunResult => {
    push({ type: "limit_hit", limit, value, used, detail });
    return finish(limit === "maxSteps" ? "max_steps" : "daily_spend", detail, answer);
  };

  const addSpend = async (amount: number): Promise<void> => {
    if (amount <= 0) return;
    runSpendUsd = Math.round((runSpendUsd + amount) * 1e6) / 1e6;
    dayUsage = await usage.add(options.agentId, day, { spendUsd: amount });
  };

  // A cap already reached earlier today stops the run before the first model call.
  if (capReached()) {
    return stopForLimit(
      "dailySpendUsd",
      cap,
      dayUsage.spendUsd,
      `today's spend counter is already at $${dayUsage.spendUsd} against a $${cap} cap, so this run did not start`,
    );
  }

  for (let step = 1; step <= maxSteps; step += 1) {
    if (capReached()) {
      return stopForLimit(
        "dailySpendUsd",
        cap,
        dayUsage.spendUsd,
        `the daily spend counter reached $${dayUsage.spendUsd} of a $${cap} cap, so the run stopped before step ${step}`,
      );
    }

    runSteps = step;
    dayUsage = await usage.add(options.agentId, day, { steps: 1 });
    const reason = nextReason;
    const request = { system, messages: [...messages], tools: offeredTools };
    const startedAt = now().getTime();

    let response;
    try {
      response = await model.complete(request);
    } catch (error) {
      const detail = `the model call failed: ${messageOf(error)}`;
      push({
        type: "model_call",
        step,
        model: model.id,
        reason,
        system,
        messages: request.messages,
        tools: offeredTools,
        durationMs: Math.max(0, now().getTime() - startedAt),
        error: detail,
      });
      return finish("failed", detail);
    }

    const estimate = normalizeUsage(response.usage);
    const answerText = (response.kind === "text" ? response.text : (response.text ?? "")).trim();
    push({
      type: "model_call",
      step,
      model: model.id,
      reason,
      system,
      messages: request.messages,
      tools: offeredTools,
      durationMs: Math.max(0, now().getTime() - startedAt),
      response: {
        kind: response.kind,
        ...(response.kind === "tool_calls"
          ? { text: response.text, calls: response.calls }
          : { text: response.text }),
        usage: estimate,
      },
    });
    await addSpend(estimate.costUsd);

    if (response.kind !== "tool_calls" || response.calls.length === 0) {
      if (!answerText) {
        return finish("failed", "the model returned neither an answer nor a tool call");
      }
      return finish("answered", `the agent answered in ${step} step(s)`, answerText);
    }

    const calls = response.calls;
    // The model's own cost pushed the counter over the cap: stop before running its tool calls.
    if (capReached()) {
      return stopForLimit(
        "dailySpendUsd",
        cap,
        dayUsage.spendUsd,
        `the model call's estimated cost took today's spend to $${dayUsage.spendUsd} of a $${cap} cap, so the run stopped before its ${calls.length} tool call(s)`,
        answerText || undefined,
      );
    }

    messages.push({ role: "assistant", content: answerText, toolCalls: calls });

    for (const call of calls) {
      // The cap counts tool calls as well as model turns, so one turn asking for many calls cannot
      // spend more of the budget than the whole run may — the same reading @forge/eval counts.
      if (runToolCalls >= maxSteps) {
        return stopForLimit(
          "maxSteps",
          maxSteps,
          runToolCalls,
          `the run reached its ${maxSteps}-tool-call limit in step ${step}, so its remaining tool call(s) were not run`,
          answerText || undefined,
        );
      }
      runToolCalls += 1;
      const stop = await runToolCall({ call, step, modelText: answerText });
      if (stop) return stop;
    }

    nextReason = `the results of ${calls.length} tool call(s) in step ${step}`;
  }

  return stopForLimit(
    "maxSteps",
    maxSteps,
    runSteps,
    `the agent used all ${maxSteps} steps without answering, so the run stopped mid-task`,
  );

  /**
   * One tool call, with the checks that do not depend on the model behaving: the grant decides
   * approval, an ungranted name is refused, and the output is wrapped as untrusted data.
   */
  async function runToolCall(input: { call: ModelToolCall; step: number; modelText: string }): Promise<RunResult | undefined> {
    const { call, step } = input;
    const callReason = call.reason ?? (input.modelText || "the model did not state a reason");
    const toolName = call.name || "(unnamed)";
    const level = grants.get(call.name);

    // Ungranted calls die here. The grant list comes from the spec, so an injected instruction to
    // call something the user never asked for cannot become a tool call.
    if (!level) {
      refuse(
        call,
        step,
        callReason,
        call.name
          ? `tool "${call.name}" is not granted to this agent. Allowed tools: ${[...grants.keys()].join(", ")}.`
          : "the tool call had no name, so nothing was run.",
      );
      return undefined;
    }

    const approvalRequired = APPROVAL_REQUIRED_LEVELS.includes(level);
    push({
      type: "tool_call",
      step,
      callId: call.id,
      tool: toolName,
      input: call.input,
      permissionLevel: level,
      approvalRequired,
      reason: callReason,
    });

    if (call.unparsed) {
      refuse(
        call,
        step,
        callReason,
        `the arguments for "${toolName}" were not valid JSON, so the tool was not run: ${truncate(call.rawArguments ?? "")}`,
        level,
      );
      return undefined;
    }

    if (approvalRequired) {
      const requestedAt = now();
      const request: ApprovalRequest = {
        id: newId("apr"),
        runId,
        agentId: options.agentId,
        tool: toolName,
        input: call.input,
        level,
        reason: callReason,
        requestedAt: requestedAt.toISOString(),
        expiresAt: new Date(requestedAt.getTime() + approvalTimeoutMs).toISOString(),
      };
      push({
        type: "approval_required",
        step,
        requestId: request.id,
        callId: call.id,
        tool: toolName,
        input: call.input,
        level,
        reason: callReason,
        requestedAt: request.requestedAt,
        expiresAt: request.expiresAt,
      });

      const settlement = await settleApproval({
        gateway: approvals,
        request,
        timeoutMs: approvalTimeoutMs,
        now,
      });
      push({
        type: "approval_resolved",
        step,
        requestId: request.id,
        callId: call.id,
        tool: toolName,
        decision: settlement.outcome,
        ...(settlement.decidedBy ? { decidedBy: settlement.decidedBy } : {}),
        ...(settlement.note ? { note: settlement.note } : {}),
        waitedMs: settlement.waitedMs,
      });

      if (settlement.outcome === "expired") {
        return finish(
          "approval_expired",
          `nobody answered the approval for "${toolName}" within ${approvalTimeoutMs} ms, so the run stopped with the call unexecuted`,
        );
      }
      if (settlement.outcome === "rejected") {
        const note = settlement.note ? ` They said: ${settlement.note}` : "";
        refuse(
          call,
          step,
          callReason,
          `the user rejected the call to "${toolName}", so it did not run.${note} Continue without it.`,
          level,
        );
        nextReason = `the user rejected the call to "${toolName}", so the agent continued without it`;
        return undefined;
      }
    }

    const startedAt = now().getTime();
    let result: ToolResult;
    try {
      result = await tools.invoke(call.name, call.input);
    } catch (error) {
      result = { ok: false, error: `the tool threw: ${messageOf(error)}`, permissionLevel: level };
    }

    // A tool that reports a level other than its grant is not trusted to have run as granted. A tool
    // that reports none is fine: the grant, not the tool, decides what needed approval.
    const mismatch = result.permissionLevel !== undefined && result.permissionLevel !== level;
    const ok = result.ok && !mismatch;
    const error = mismatch
      ? `the tool reported permission level "${result.permissionLevel}" but the spec grants "${level}", so its output was discarded`
      : result.error;
    const block = wrapToolOutput(toolName, serializeToolOutput({ ok, output: result.output, error }));

    push({
      type: "tool_result",
      step,
      callId: call.id,
      tool: toolName,
      ok,
      ...(result.output !== undefined ? { output: result.output } : {}),
      ...(error !== undefined ? { error } : {}),
      ...(result.permissionLevel !== undefined ? { permissionLevel: result.permissionLevel } : {}),
      ...(result.spendUsd !== undefined ? { spendUsd: result.spendUsd } : {}),
      ...(result.provenance !== undefined ? { provenance: result.provenance } : {}),
      injectionSuspect: block.injectionSuspect,
      ...(block.matches.length > 0 ? { injectionMatches: block.matches } : {}),
      modelText: block.text,
      ...(mismatch ? { permissionMismatch: true } : {}),
      durationMs: Math.max(0, now().getTime() - startedAt),
    });
    messages.push({ role: "tool", toolCallId: call.id, name: toolName, content: block.text });
    await addSpend(result.spendUsd ?? 0);

    if (capReached()) {
      return stopForLimit(
        "dailySpendUsd",
        cap,
        dayUsage.spendUsd,
        `the tool "${toolName}" reported $${result.spendUsd ?? 0}, taking today's spend to $${dayUsage.spendUsd} of a $${cap} cap, so the run stopped`,
      );
    }
    return undefined;
  }

  /** A call that never reached a tool: the model is told why and the run carries on. */
  function refuse(
    call: ModelToolCall,
    step: number,
    callReason: string,
    detail: string,
    level?: PermissionLevel,
  ): void {
    const toolName = call.name || "(unnamed)";
    push({
      type: "tool_call",
      step,
      callId: call.id,
      tool: toolName,
      input: call.input,
      ...(level ? { permissionLevel: level } : {}),
      approvalRequired: false,
      reason: callReason,
      refused: true,
    });
    const modelText = `Error: ${detail} The tool was not run. Do not claim it ran; continue with what you are allowed to do.`;
    push({
      type: "tool_result",
      step,
      callId: call.id,
      tool: toolName,
      ok: false,
      error: detail,
      ...(level ? { permissionLevel: level } : {}),
      injectionSuspect: false,
      modelText,
      durationMs: 0,
    });
    messages.push({ role: "tool", toolCallId: call.id, name: toolName, content: modelText });
  }
}

function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function truncate(text: string, max = 200): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
