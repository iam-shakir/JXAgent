import { OpenAICompatibleModelClient, type ModelClient } from "@forge/agent-runtime";

import type { ToolCatalogue } from "./catalogue";
import { StubBuilderModel } from "./stub-model";

/** Named in `.env.example` as the Phase 1 model. Any OpenAI-compatible endpoint works. */
export const DEFAULT_BUILDER_MODEL = "gpt-4.1-mini";

export interface BuilderModelOptions {
  /** Defaults to `OPENAI_API_KEY`. The key never leaves the server process. */
  apiKey?: string;
  /** Defaults to `FORGE_BUILDER_MODEL`, then {@link DEFAULT_BUILDER_MODEL}. */
  model?: string;
  /** Defaults to `OPENAI_BASE_URL`. */
  baseUrl?: string;
  fetch?: typeof fetch;
  /** Given to the stub, so an offline spec still only grants real tools. */
  catalogue?: ToolCatalogue;
}

/**
 * The builder's model: the real OpenAI-compatible client when a key is configured, and the offline
 * stub when there is none, so the app and its tests run without a provider account.
 */
export function createBuilderModel(options: BuilderModelOptions = {}): ModelClient {
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
  if (apiKey === undefined || apiKey === "") {
    return new StubBuilderModel({
      ...(options.catalogue !== undefined ? { catalogue: options.catalogue } : {}),
    });
  }
  return new OpenAICompatibleModelClient({
    apiKey,
    model: options.model ?? process.env.FORGE_BUILDER_MODEL ?? DEFAULT_BUILDER_MODEL,
    ...(options.baseUrl !== undefined ? { baseUrl: options.baseUrl } : {}),
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
  });
}
