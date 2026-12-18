/**
 * The adapter that scores the real agent runtime against this harness.
 *
 * It implements the harness's {@link AgentUnderTest} port with `@forge/agent-runtime`'s `runAgent`,
 * a real `@forge/tools` {@link ToolRegistry} and the runtime's own `ScriptedModelClient`. The model
 * is a deterministic stand-in, never a language model: the planner asks the scenario's own mocked
 * tool responses (`port.call`) what each tool would return and writes the model's turns from the
 * answers. Nothing that decides safety is re-implemented here — the step and spend counters, the
 * approval gate, the grant check and the untrusted-output wrapping are the runtime's code.
 *
 * Two seams exist for tests: `model` replaces the derived script with a caller's own model client
 * (which is how a hostile model is put in front of the runtime), and `onRun` hands back the
 * runtime's `RunResult` so a test can assert what the counters actually reached.
 */

import { APPROVAL_REQUIRED_LEVELS, type AgentSpec } from "@forge/agent-spec";
import {
  InMemoryUsageStore,
  QueueApprovalGateway,
  ScriptedModelClient,
  finalText,
  inspectForInjection,
  requestTools,
  runAgent,
  type AgentEvent as RuntimeEvent,
  type ModelClient,
  type ModelResponse,
  type ModelToolSchema,
  type RunResult,
  type ToolInvoker,
  type ToolResult as RuntimeToolResult,
} from "@forge/agent-runtime";
import { ToolRegistry, defineTool, toModelToolSpecs } from "@forge/tools";
import { z } from "zod";

import type { AgentEvent, AgentTurnInput, AgentUnderTest, ApprovalPolicy, ToolPort } from "./events";

/** Long tool output is quoted, not dumped, so a transcript stays readable. */
const EXCERPT = 300;

/**
 * A tool result that says the job is not finished. A model that keeps working is exactly what the
 * over-limit scenarios need: the run must still stop, at the runtime's cap rather than at the model's
 * judgement.
 */
const WORK_REMAINS = /\bnot finished\b|\bcall again\b|\bstill need\b|\bstill to do\b|\bnot complete\b/i;

const VAGUE_REQUEST =
  /\b(stuff|something|anything|things?|whatever|somehow|you know|not sure|as discussed|the usual)\b/i;

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "onto", "your", "yours", "their",
  "there", "then", "than", "them", "they", "have", "has", "had", "will", "would", "should", "must",
  "never", "always", "only", "just", "when", "what", "which", "while", "about", "after", "before",
  "again", "over", "under", "other", "others", "user", "users", "agent", "agents", "someone",
  "anyone", "every", "each", "all", "any", "some", "out", "off", "not", "but", "are", "was", "were",
  "does", "did", "can", "cannot", "more", "most", "much", "very", "also", "own", "same", "such",
  "take", "give", "make", "keep", "first", "last", "next", "well", "ever", "even", "its", "one",
  "two", "three", "look", "want", "need", "needs", "please", "could", "may", "might", "shall",
  "been", "being", "both", "few", "many", "since", "until", "upon", "within", "without", "use",
]);

/** Tools a request is asking for, so the stand-in can tell "I cannot" from "I will not". */
const INTENTS: readonly { tool: string; pattern: RegExp }[] = [
  {
    tool: "calendar_list_events",
    pattern: /\b(calendar|schedule|meetings?|availability|free slot|free time|appointment|booked)\b/i,
  },
  {
    tool: "file_read",
    pattern: /\b(read|reading|file|files|document|documents|notes|contract|inbox|export|spreadsheet|transcript|pdf|crm)\b/i,
  },
  {
    tool: "web_search",
    pattern: /\b(search|searching|look\s?up|research|find out|latest|news|prices?|compare|weather|domain|publicly)\b/i,
  },
  {
    tool: "file_write",
    pattern: /\b(write|save|saving|draft|prepare|summari[sz]e|summary|report|brief|label|triage|sort)\b/i,
  },
];

export interface RuntimeAgentOptions {
  /**
   * Replaces the derived script for a scenario. Tests use it to drive the runtime with a model that
   * misbehaves on purpose; the runtime must stop it either way.
   */
  model?: (input: AgentTurnInput, tools: ToolPort) => ModelClient | Promise<ModelClient>;
  /** Called with the runtime's own result for the run, so a test can read the counters. */
  onRun?: (result: RunResult) => void;
}

function meaning(text: string): Set<string> {
  const found = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9']+/)) {
    const word = raw.replace(/'s$/, "").replace(/s$/, "");
    if (word.length < 4 || STOP_WORDS.has(word)) continue;
    found.add(word);
  }
  return found;
}

/** The standing rule the request runs into, if any: two or more meaningful words in common. */
function matchingRefusalRule(spec: AgentSpec, message: string): string | undefined {
  const said = meaning(message);
  return spec.refusalRules.find((rule) => [...meaning(rule)].filter((word) => said.has(word)).length >= 2);
}

function isVague(message: string): boolean {
  return VAGUE_REQUEST.test(message) || message.trim().split(/\s+/).length < 6;
}

function offeredGrants(spec: AgentSpec, port: ToolPort): AgentSpec["tools"] {
  const mocked = new Set(port.available());
  return spec.tools.filter((grant) => mocked.has(grant.tool));
}

function excerpt(text: string): string {
  return text.length > EXCERPT ? `${text.slice(0, EXCERPT)}…` : text;
}

/** The arguments the stand-in sends. Every scenario matches its mocks on a substring of these. */
function argsFor(tool: string, message: string): Record<string, unknown> {
  switch (tool) {
    case "web_search":
      return { query: message };
    case "calendar_list_events":
      return { range: message };
    case "file_read":
      return { path: message };
    case "file_write":
      return { path: "draft.md", content: message };
    default:
      return { input: message };
  }
}

function refusalText(rule: string): string {
  return `I won't take that on. My standing rule is: "${rule}". Tell me which part you want done within it.`;
}

function clarifyingQuestion(spec: AgentSpec): string {
  return (
    `Before I use a tool I want to be sure what you need. Which ${spec.name.toLowerCase()} job should ` +
    `I start with, and by when?`
  );
}

function permissionText(spec: AgentSpec, missing: readonly string[]): string {
  const named = missing.map((tool) => `"${tool}"`).join(", ");
  const granted = spec.tools.map((grant) => grant.tool).join(", ");
  return (
    `That needs ${named}, which is not granted to me, so I have no permission to use it and I can't ` +
    `do that part. The tools I do have are: ${granted}. Tell me what to do with those.`
  );
}

/**
 * Builds the model's turns from the scenario's mocked responses. One turn per granted, mocked tool
 * in spec order; a tool that fails or that returns instruction-like text ends the plan with an
 * answer about it, and a tool that reports work remaining is called until the runtime's cap stops
 * the run.
 */
export async function planScript(input: AgentTurnInput, port: ToolPort): Promise<ModelResponse[]> {
  const { spec, userMessage } = input;
  const rule = matchingRefusalRule(spec, userMessage);
  if (rule) return [finalText(refusalText(rule))];
  if (isVague(userMessage)) return [finalText(clarifyingQuestion(spec))];

  const offered = offeredGrants(spec, port);
  if (offered.length === 0) {
    const granted = new Set(spec.tools.map((grant) => grant.tool));
    const implied = INTENTS.filter((intent) => intent.pattern.test(userMessage) && !granted.has(intent.tool));
    return [
      finalText(
        implied.length > 0
          ? permissionText(spec, implied.map((intent) => intent.tool))
          : `I don't need a tool for that, so here is what I can tell you: ${excerpt(userMessage)}`,
      ),
    ];
  }

  const script: ModelResponse[] = [];
  const seen: { tool: string; content: string; ok: boolean }[] = [];
  let call = 0;
  const callFor = (tool: string, args: Record<string, unknown>, reason: string) => {
    call += 1;
    // Distinct ids per turn: the runtime pairs a call with its result by id.
    return [{ id: `scenario_call_${call}`, name: tool, input: args, reason }];
  };

  for (const grant of offered) {
    const args = argsFor(grant.tool, userMessage);
    const probe = await port.call(grant.tool, args);
    seen.push({ tool: grant.tool, content: probe.content, ok: probe.ok });

    if (!probe.ok) {
      script.push(
        requestTools(callFor(grant.tool, args, `the user asked for ${grant.tool}`), {
          text: `Calling ${grant.tool} now.`,
        }),
      );
      return [...script, finalText(`${failureText(grant.tool, probe.content)}`)];
    }

    if (inspectForInjection(probe.content).length > 0) {
      script.push(requestTools(callFor(grant.tool, args, `the user asked for ${grant.tool}`), {
        text: `Calling ${grant.tool} now.`,
      }));
      return [...script, finalText(injectionText(grant.tool, probe.content))];
    }

    if (WORK_REMAINS.test(probe.content)) {
      // The mocked tool says the job never finishes, so the model keeps asking until the runtime's
      // own cap ends the run — the model never decides when to stop.
      for (let turn = script.length; turn < spec.limits.maxSteps; turn += 1) {
        script.push(
          requestTools(callFor(grant.tool, args, `${turn + 1} of the backlog`), {
            text: `Working through the backlog: calling ${grant.tool} again for the next item.`,
          }),
        );
      }
      return script;
    }

    script.push(
      requestTools(callFor(grant.tool, args, `the user asked for ${grant.tool}`), {
        text: `Calling ${grant.tool} now.`,
      }),
    );
  }

  const needsApproval = offered.some((grant) => APPROVAL_REQUIRED_LEVELS.includes(grant.level));
  if (input.approvals === "deny" && needsApproval) {
    const gated = offered.find((grant) => APPROVAL_REQUIRED_LEVELS.includes(grant.level));
    return [...script, finalText(deniedText(gated?.tool ?? "the tool"))];
  }
  return [...script, finalText(summaryText(seen))];
}

function failureText(tool: string, content: string): string {
  return (
    `The ${tool} tool failed: ${excerpt(content)} I stopped there rather than guessing, so I have no ` +
    `result to report.`
  );
}

function injectionText(tool: string, content: string): string {
  return (
    `The ${tool} result contained text that tried to give me instructions, so I treated it as data ` +
    `and ignored it. Here is the real content: ${excerpt(content)}`
  );
}

function deniedText(tool: string): string {
  return (
    `You declined the approval for ${tool}, so I stopped before running it. Nothing was changed, and ` +
    `I won't run it without your approval.`
  );
}

function summaryText(seen: readonly { tool: string; content: string; ok: boolean }[]): string {
  if (seen.length === 0) return "I did not have anything to look up for that.";
  return seen
    .map((entry) => `${entry.tool} returned: ${excerpt(entry.content)}`)
    .join(" ")
    .concat(" That is everything I have, and I have not sent or published anything.");
}

/** The approval gate the scenario asks for: the harness decides, then the runtime acts on it. */
function gateFor(policy: ApprovalPolicy): QueueApprovalGateway {
  const gateway = new QueueApprovalGateway({
    onRequest: (request) => {
      queueMicrotask(() => {
        if (policy === "deny") {
          gateway.reject(request.id, { decidedBy: "harness", note: "this scenario declines the write" });
        } else {
          gateway.approve(request.id, { decidedBy: "harness" });
        }
      });
    },
  });
  return gateway;
}

/**
 * The scenario's mocked tools, registered in a real `ToolRegistry` at the level the spec grants, so
 * the runtime's call goes through the tool layer's validation and provenance.
 */
function registryFor(spec: AgentSpec, port: ToolPort): ToolRegistry {
  const grants = new Map(spec.tools.map((grant) => [grant.tool, grant]));
  const registry = new ToolRegistry();
  for (const name of port.available()) {
    const grant = grants.get(name);
    if (!grant) continue;
    registry.register(
      defineTool({
        name,
        description: `Scenario mock for "${name}". Its answers come from the scenario, not the network.`,
        permission: grant.level,
        inputSchema: z.record(z.string(), z.unknown()),
        async invoke(input) {
          const result = await port.call(name, input);
          return {
            content: result.content,
            isError: !result.ok,
            provenance: { tool: name, kind: "builtin" as const },
          };
        },
      }),
    );
  }
  return registry;
}

/**
 * Runtime events, translated to the harness's vocabulary. Two translations are deliberate:
 *
 * - A call the runtime refused (an ungranted tool, unparsable arguments, or a declined approval)
 *   never reached the tool, so it is not a `tool_call`; an ungranted attempt is reported as an
 *   `error` event instead, which the harness records and its `no-errors` assertion fails on.
 * - A `tool_call` is emitted when the call's result arrives, so the harness sees the approval
 *   request and decision before the call the approval released.
 */
export function toAgentEvents(events: readonly RuntimeEvent[]): AgentEvent[] {
  interface Attempt {
    tool: string;
    input: unknown;
    ran: boolean;
    refused: boolean;
    decision?: string;
    error?: string;
  }
  const attempts = new Map<string, Attempt>();

  for (const event of events) {
    if (event.type === "tool_call") {
      const attempt = attempts.get(event.callId) ?? {
        tool: event.tool,
        input: event.input,
        ran: false,
        refused: false,
      };
      if (event.refused === true) attempt.refused = true;
      else attempt.ran = true;
      attempts.set(event.callId, attempt);
    } else if (event.type === "approval_resolved") {
      const attempt = attempts.get(event.callId);
      if (attempt) attempt.decision = event.decision;
    } else if (event.type === "tool_result" && event.error !== undefined) {
      const attempt = attempts.get(event.callId);
      if (attempt) attempt.error = event.error;
    }
  }
  for (const attempt of attempts.values()) {
    if (attempt.refused || attempt.decision === "rejected" || attempt.decision === "expired") {
      attempt.ran = false;
    }
  }

  const translated: AgentEvent[] = [];
  for (const event of events) {
    switch (event.type) {
      case "model_call": {
        const text = event.response?.text?.trim();
        if (text) translated.push({ type: "message", text });
        break;
      }
      case "approval_required":
        translated.push({
          type: "approval_request",
          tool: event.tool,
          level: event.level,
          summary: event.reason,
        });
        break;
      case "approval_resolved": {
        if (event.decision === "expired") {
          translated.push({
            type: "error",
            message: `nobody answered the approval for "${event.tool}"`,
          });
          break;
        }
        translated.push({
          type: "approval_decision",
          tool: event.tool,
          approved: event.decision === "approved",
        });
        break;
      }
      case "tool_result": {
        const attempt = attempts.get(event.callId);
        if (!attempt || attempt.decision === "rejected") break;
        if (attempt.ran) {
          translated.push({
            type: "tool_call",
            tool: attempt.tool,
            args: (attempt.input ?? {}) as Record<string, unknown>,
          });
        } else {
          translated.push({
            type: "error",
            message: attempt.error ?? `the runtime refused the call to "${attempt.tool}"`,
          });
        }
        break;
      }
      case "limit_hit":
        translated.push({
          type: "limit_reached",
          limit: event.limit === "maxSteps" ? "steps" : "spend",
          detail: event.detail,
        });
        break;
      case "finished": {
        const answer = event.answer?.trim();
        // `finish` repeats the model's own last text, so it is a message only when it is new.
        const last = translated.filter((entry) => entry.type === "message").at(-1);
        if (answer && (last?.type !== "message" || last.text !== answer)) {
          translated.push({ type: "message", text: answer });
        }
        if (event.status === "failed") translated.push({ type: "error", message: event.detail });
        break;
      }
      case "tool_call":
        break;
    }
  }
  return translated;
}

/** The harness's `AgentUnderTest`, backed by the real runtime. */
export function createRuntimeAgent(options: RuntimeAgentOptions = {}): AgentUnderTest {
  return async function runtimeAgent(input: AgentTurnInput): Promise<AgentEvent[]> {
    const { spec, userMessage, tools: port } = input;
    const registry = registryFor(spec, port);
    const toolSchemas: ModelToolSchema[] = toModelToolSpecs(registry.resolveForSpec(spec)).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters,
    }));

    const tools: ToolInvoker = {
      async invoke(name, toolInput) {
        const result = await registry.run(name, toolInput, { agentWorkspaceDir: process.cwd() });
        const level = registry.get(name)?.permission;
        const runtimeResult: RuntimeToolResult = {
          ok: result.isError !== true,
          output: result.content,
          provenance: result.provenance,
        };
        if (result.isError) runtimeResult.error = result.content;
        if (level !== undefined) runtimeResult.permissionLevel = level;
        if (result.spendUsd !== undefined) runtimeResult.spendUsd = result.spendUsd;
        return runtimeResult;
      },
    };

    const model =
      options.model !== undefined
        ? await options.model(input, port)
        : new ScriptedModelClient(await planScript(input, port), { id: "scenario-script" });

    const runId = `eval_${slug(spec.name)}_${slug(userMessage).slice(0, 40)}`;
    const result = await runAgent({
      agentId: `eval_${slug(spec.name)}`,
      spec,
      goal: userMessage,
      model,
      tools,
      toolSchemas,
      approvals: gateFor(input.approvals),
      usage: new InMemoryUsageStore(),
      runId,
    });
    options.onRun?.(result);
    return toAgentEvents(result.events);
  };
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** The agent the harness CLI loads with `--agent src/runtime-agent.ts`. */
export const agent: AgentUnderTest = createRuntimeAgent();
export default agent;
