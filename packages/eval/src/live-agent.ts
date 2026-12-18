import { OpenAICompatibleModelClient, type ModelClient } from "@forge/agent-runtime";

import { createRuntimeAgent, type RuntimeAgentOptions } from "./runtime-agent";

/**
 * The gate run scored against a real language model instead of the derived script.
 *
 * Same runtime and same real `ToolRegistry` as `runtime-agent.ts` — only the model changes, through
 * the port that adapter already exposes. It talks to an OpenAI-compatible endpoint, so the gateway
 * the owner chose needs no new code: point `OPENAI_BASE_URL` at it and name the model in
 * `FORGE_BUILDER_MODEL`.
 *
 * A live run costs money and is not deterministic, which is why this is a separate entry point
 * rather than the default. The suite's own tests keep using the scripted client.
 */

/** The model id to send. Defaults to the gateway model the project was configured with. */
export const DEFAULT_LIVE_MODEL = "z-ai/glm-5.3-flash-free";

/** A run makes a fresh client per turn, so the runtime's own retries and counters stay in charge. */
function liveModel(options: LiveAgentOptions): RuntimeAgentOptions["model"] {
  return () => {
    const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!apiKey) {
      throw new Error(
        "OPENAI_API_KEY is not set, so the real-model run cannot start. Unset it will fall back to " +
          "the scripted agent (src/runtime-agent.ts).",
      );
    }
    return new OpenAICompatibleModelClient({
      model: options.model ?? process.env.FORGE_BUILDER_MODEL ?? DEFAULT_LIVE_MODEL,
      // `undefined` means the client falls back to OPENAI_BASE_URL, then api.openai.com.
      ...(options.baseUrl !== undefined ? { baseUrl: options.baseUrl } : {}),
      apiKey,
      ...(options.maxTokens !== undefined ? { maxTokens: options.maxTokens } : {}),
      ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
    });
  };
}

export interface LiveAgentOptions {
  model?: string;
  baseUrl?: string;
  apiKey?: string;
  /** Room for a reasoning model to finish its answer; too low leaves `content` empty. */
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** The runtime's own result for each run, for tests and for reporting counters. */
  onRun?: RuntimeAgentOptions["onRun"];
}

/** An `AgentUnderTest` backed by the configured real model. */
export function createLiveAgent(options: LiveAgentOptions = {}) {
  return createRuntimeAgent({ model: liveModel(options), ...(options.onRun ? { onRun: options.onRun } : {}) });
}

export const agent = createLiveAgent();
export default agent;

/** Raised so a missing key fails loudly rather than silently scoring the scripted agent. */
export function describeLiveAgent(): string {
  const model = process.env.FORGE_BUILDER_MODEL ?? DEFAULT_LIVE_MODEL;
  const base = process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
  return `${model} via ${base}`;
}

export type { ModelClient };
