import {
  normalizeUsage,
  type ModelClient,
  type ModelMessage,
  type ModelRequest,
  type ModelResponse,
  type ModelToolCall,
  type ModelUsage,
} from "./model";

/**
 * Token prices for the model in use. The repository rule is to never invent a number we have not
 * read, so there is no built-in price table: the caller passes the published rates for its model, or
 * the estimate stays 0 and only the token counts are reported.
 */
export interface ModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

export const NO_PRICING: ModelPricing = { inputPerMillionUsd: 0, outputPerMillionUsd: 0 };

export function estimateCostUsd(
  tokens: { inputTokens: number; outputTokens: number },
  pricing: ModelPricing,
): number {
  const cost =
    (tokens.inputTokens / 1_000_000) * pricing.inputPerMillionUsd +
    (tokens.outputTokens / 1_000_000) * pricing.outputPerMillionUsd;
  return Math.round(cost * 1e6) / 1e6;
}

export class ModelClientError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: string,
  ) {
    super(message);
    this.name = "ModelClientError";
  }
}

export interface OpenAICompatibleOptions {
  /** The model id sent to the endpoint, for example `gpt-4.1-mini`. */
  model: string;
  /** Defaults to `OPENAI_BASE_URL`, then `https://api.openai.com/v1`. */
  baseUrl?: string;
  /** Defaults to `OPENAI_API_KEY`. Never logged, never written down. */
  apiKey?: string;
  /** Injectable for tests; defaults to the global fetch. */
  fetch?: typeof fetch;
  pricing?: ModelPricing;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

/**
 * Any endpoint that speaks the OpenAI chat-completions shape, which is what the repository's
 * `.env.example` names for Phase 1. It talks HTTP only: no provider SDK is imported here.
 */
export class OpenAICompatibleModelClient implements ModelClient {
  readonly id: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly pricing: ModelPricing;
  private readonly options: OpenAICompatibleOptions;

  constructor(options: OpenAICompatibleOptions) {
    const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new ModelClientError(
        "OPENAI_API_KEY is not set. Set it in the environment (or pass apiKey) before using the OpenAI-compatible client.",
      );
    }
    this.id = options.model;
    this.apiKey = apiKey;
    this.baseUrl = (options.baseUrl ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(
      /\/+$/,
      "",
    );
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.pricing = options.pricing ?? NO_PRICING;
    this.options = options;
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const body: Record<string, unknown> = {
      model: this.id,
      messages: toOpenAIMessages(request.system, request.messages),
      tool_choice: "auto",
      tools: request.tools.map((tool) => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.inputSchema },
      })),
    };
    if (this.options.maxTokens !== undefined) body.max_tokens = this.options.maxTokens;
    if (this.options.temperature !== undefined) body.temperature = this.options.temperature;

    const init: RequestInit = {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
      body: JSON.stringify(body),
    };
    if (this.options.timeoutMs !== undefined) init.signal = AbortSignal.timeout(this.options.timeoutMs);

    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, init);
    if (!response.ok) {
      const detail = redact(snippet(await safeText(response)), this.apiKey);
      throw new ModelClientError(
        `the chat-completions call failed with HTTP ${response.status}`,
        response.status,
        detail,
      );
    }
    return parseChatCompletion(await response.json(), this.pricing);
  }
}

interface OpenAIMessage {
  role: string;
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
  name?: string;
}

export function toOpenAIMessages(system: string, messages: readonly ModelMessage[]): OpenAIMessage[] {
  const wire: OpenAIMessage[] = [{ role: "system", content: system }];
  for (const message of messages) {
    if (message.role === "assistant" && message.toolCalls?.length) {
      wire.push({
        role: "assistant",
        content: message.content === "" ? null : message.content,
        tool_calls: message.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: {
            name: call.name,
            arguments: call.rawArguments ?? safeStringify(call.input),
          },
        })),
      });
      continue;
    }
    if (message.role === "tool") {
      wire.push({
        role: "tool",
        tool_call_id: message.toolCallId ?? "",
        content: message.content,
        ...(message.name ? { name: message.name } : {}),
      });
      continue;
    }
    wire.push({
      role: message.role,
      content: message.content,
      ...(message.name ? { name: message.name } : {}),
    });
  }
  return wire;
}

interface ChatCompletionPayload {
  choices?: {
    message?: {
      content?: string | null;
      tool_calls?: { id?: string; function?: { name?: string; arguments?: string } }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/** Turn a chat-completions payload into the port's response. Exported so it can be tested offline. */
export function parseChatCompletion(payload: unknown, pricing: ModelPricing = NO_PRICING): ModelResponse {
  const parsed = payload as ChatCompletionPayload;
  const choice = parsed.choices?.[0];
  if (!choice) {
    throw new ModelClientError("the chat-completions response had no choices", 200, snippet(safeStringify(payload)));
  }
  const tokens = {
    inputTokens: parsed.usage?.prompt_tokens ?? 0,
    outputTokens: parsed.usage?.completion_tokens ?? 0,
  };
  const estimate: ModelUsage = { ...tokens, costUsd: estimateCostUsd(tokens, pricing) };
  const message = choice.message ?? {};
  const rawCalls = message.tool_calls ?? [];
  const text = message.content ?? "";

  if (rawCalls.length === 0) {
    return { kind: "text", text, usage: normalizeUsage(estimate) };
  }
  return {
    kind: "tool_calls",
    calls: rawCalls.map((call, index) => toPortToolCall(call, index)),
    text,
    usage: normalizeUsage(estimate),
  };
}

function toPortToolCall(
  call: { id?: string; function?: { name?: string; arguments?: string } },
  index: number,
): ModelToolCall {
  const raw = call.function?.arguments ?? "";
  const base = { id: call.id ?? `call_${index + 1}`, name: call.function?.name ?? "" };
  // An empty arguments string is a no-argument call, not a parse failure.
  if (raw.trim() === "") return { ...base, input: {} };
  try {
    return { ...base, input: JSON.parse(raw) as unknown };
  } catch {
    return { ...base, input: undefined, rawArguments: raw, unparsed: true };
  }
}

/** A provider error must never be able to echo the key back into a log. */
export function redact(text: string, secret: string): string {
  if (!secret) return text;
  return text.split(secret).join("[redacted]");
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value ?? null) ?? String(value);
  } catch {
    return String(value);
  }
}

function snippet(text: string, max = 300): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

async function safeText(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}
