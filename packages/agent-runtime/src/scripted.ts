import { normalizeUsage, type ModelClient, type ModelRequest, type ModelResponse, type ModelUsage } from "./model";

export function usage(overrides: Partial<ModelUsage> = {}): ModelUsage {
  return { inputTokens: 0, outputTokens: 0, costUsd: 0, ...overrides };
}

/** A scripted turn that ends the run with an answer. */
export function finalText(text: string, options: { usage?: ModelUsage } = {}): ModelResponse {
  return { kind: "text", text, usage: options.usage ?? usage() };
}

export interface ScriptedCall {
  name: string;
  input: unknown;
  id?: string;
  reason?: string;
  /** Set to script a provider that returned arguments that were not JSON. */
  rawArguments?: string;
}

/** A scripted turn that asks for tools, optionally with prose that states the model's reason. */
export function requestTools(
  calls: ScriptedCall[],
  options: { text?: string; usage?: ModelUsage } = {},
): ModelResponse {
  return {
    kind: "tool_calls",
    calls: calls.map((call, index) => ({
      id: call.id ?? `call_${index + 1}`,
      name: call.name,
      input: call.input,
      ...(call.reason ? { reason: call.reason } : {}),
      ...(call.rawArguments !== undefined ? { rawArguments: call.rawArguments, unparsed: true } : {}),
    })),
    ...(options.text !== undefined ? { text: options.text } : {}),
    usage: options.usage ?? usage(),
  };
}

export interface ScriptedModelClientOptions {
  /**
   * Repeat the last scripted response forever. This scripts a model that ignores a limit, which is
   * exactly what the limit tests need: the run must still stop.
   */
  repeatLast?: boolean;
  id?: string;
}

/**
 * A deterministic queue of responses. Free, instant and repeatable, so no test needs a key or a
 * network. `requests` keeps every request, which is how tests prove what the model was told.
 */
export class ScriptedModelClient implements ModelClient {
  readonly id: string;
  readonly requests: ModelRequest[] = [];
  private index = 0;

  constructor(
    private readonly script: ModelResponse[] = [],
    private readonly options: ScriptedModelClientOptions = {},
  ) {
    this.id = options.id ?? "scripted";
  }

  get callCount(): number {
    return this.requests.length;
  }

  async complete(request: ModelRequest): Promise<ModelResponse> {
    this.requests.push(structuredClone(request));
    const next = this.script[this.index];
    if (next === undefined) {
      const last = this.script[this.script.length - 1];
      if (this.options.repeatLast && last !== undefined) return structuredClone(last);
      throw new Error(
        `ScriptedModelClient ran out of responses after ${this.requests.length} call(s); ` +
          "add another scripted response or set repeatLast",
      );
    }
    this.index += 1;
    return structuredClone(next);
  }
}

/** Re-exported so a test can normalize a usage estimate the same way the runtime does. */
export { normalizeUsage };
