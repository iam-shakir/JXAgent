/**
 * The model port. The runtime never imports a provider SDK: it asks a {@link ModelClient} for one
 * turn and gets back either a final answer or tool calls, with a token/cost estimate attached.
 */

export type ChatRole = "system" | "user" | "assistant" | "tool";

export interface ModelToolCall {
  id: string;
  name: string;
  input: unknown;
  /** Why the model asked for this call, when the provider returns a rationale. */
  reason?: string;
  /** The unparsed arguments, kept so the runtime can report instead of invoking with garbage. */
  rawArguments?: string;
  /** Set by an adapter when `rawArguments` was not valid JSON. */
  unparsed?: boolean;
}

export interface ModelMessage {
  role: ChatRole;
  content: string;
  /** Present on an assistant message that asked for tools. */
  toolCalls?: ModelToolCall[];
  /** Present on a tool message: the call it answers. */
  toolCallId?: string;
  name?: string;
}

export interface ModelToolSchema {
  name: string;
  description: string;
  /** JSON Schema for the tool's input. */
  inputSchema: Record<string, unknown>;
}

export interface ModelRequest {
  system: string;
  messages: ModelMessage[];
  tools: ModelToolSchema[];
}

/** Token counts and an estimated cost. The estimate is the adapter's, not a metered charge. */
export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ModelTextResponse {
  kind: "text";
  text: string;
  usage?: ModelUsage;
}

export interface ModelToolCallsResponse {
  kind: "tool_calls";
  calls: ModelToolCall[];
  /** Any prose that came with the calls; it is often the model's reason for calling. */
  text?: string;
  usage?: ModelUsage;
}

export type ModelResponse = ModelTextResponse | ModelToolCallsResponse;

export interface ModelClient {
  /** Identifies the model in the trace, for example `scripted` or `gpt-4.1-mini`. */
  readonly id: string;
  complete(request: ModelRequest): Promise<ModelResponse>;
}

export const ZERO_USAGE: ModelUsage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };

export function normalizeUsage(usage?: ModelUsage): ModelUsage {
  if (!usage) return { ...ZERO_USAGE };
  return {
    inputTokens: usage.inputTokens || 0,
    outputTokens: usage.outputTokens || 0,
    costUsd: Math.max(0, usage.costUsd || 0),
  };
}
