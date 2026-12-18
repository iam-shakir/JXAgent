import {
  OpenAICompatibleModelClient,
  type ModelClient,
  type ModelRequest,
  type ModelResponse,
} from "@forge/agent-runtime";

/** Named in `.env.example` as the Phase 1 model. Any OpenAI-compatible endpoint works. */
export const DEFAULT_AGENT_MODEL = "gpt-4.1-mini";
export const STUB_AGENT_MODEL_ID = "stub-agent";

export interface AgentModelOptions {
  /** Defaults to `OPENAI_API_KEY`. The key stays in the server process and is never logged. */
  apiKey?: string;
  /** Defaults to `FORGE_AGENT_MODEL`, then {@link DEFAULT_AGENT_MODEL}. */
  model?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
}

/**
 * The model an agent chats with: the OpenAI-compatible client when a key is configured, the offline
 * stub when there is none. The owner has not provided a key, so the stub is the demonstrable path.
 */
export function createAgentModel(options: AgentModelOptions = {}): ModelClient {
  const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
  if (apiKey === undefined || apiKey === "") return new StubAgentModel();
  return new OpenAICompatibleModelClient({
    apiKey,
    model: options.model ?? process.env.FORGE_AGENT_MODEL ?? DEFAULT_AGENT_MODEL,
    ...(options.baseUrl !== undefined ? { baseUrl: options.baseUrl } : {}),
    ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
  });
}

const WRITE_INTENT = /save|write|note|file|record|remember|brief|report|draft|image|picture|logo|illustrat/;
const SEARCH_INTENT =
  /search|look ?up|find|research|source|sources|news|latest|current|what|which|how|why|when|who|where/;

/**
 * The offline stand-in for a chat model: deterministic, no key, no network.
 *
 * It follows the same rules the runtime enforces: it only ever asks for a tool the runtime offered
 * it, and it answers with what the tool results actually said, including a refusal or a rejection.
 */
export class StubAgentModel implements ModelClient {
  readonly id = STUB_AGENT_MODEL_ID;

  async complete(request: ModelRequest): Promise<ModelResponse> {
    const offered = request.tools.map((tool) => tool.name);
    const goal = request.messages.find((message) => message.role === "user")?.content ?? "";
    const called = request.messages.flatMap((message) =>
      message.role === "assistant" ? (message.toolCalls ?? []).map((call) => call.name) : [],
    );
    const intent = goal.toLowerCase();
    const writeTool = offered.find((name) => name === "file_write" || name === "image_generate");
    const usage = { inputTokens: Math.ceil(goal.length / 4), outputTokens: 0, costUsd: 0 };

    if (SEARCH_INTENT.test(intent) && offered.includes("web_search") && !called.includes("web_search")) {
      return {
        kind: "tool_calls",
        text: "I will look that up before answering.",
        calls: [
          {
            id: "call_search",
            name: "web_search",
            input: { query: goal.slice(0, 400) || "the user's question" },
            reason: "the request needs something outside the workspace",
          },
        ],
        usage,
      };
    }

    if (WRITE_INTENT.test(intent) && writeTool !== undefined && !called.includes(writeTool)) {
      const call =
        writeTool === "image_generate"
          ? {
              id: "call_write",
              name: writeTool,
              input: { prompt: goal.slice(0, 1000) || "an image" },
              reason: "the user asked for an image",
            }
          : {
              id: "call_write",
              name: writeTool,
              input: { path: `notes/${slug(goal)}.md`, content: `${goal}\n`, mode: "overwrite" },
              reason: "the user asked for something to be saved",
            };
      return {
        kind: "tool_calls",
        text: "I will save that in the workspace.",
        calls: [call],
        usage,
      };
    }

    const text = composeAnswer(goal, offered, request);
    return { kind: "text", text, usage: { ...usage, outputTokens: Math.ceil(text.length / 4) } };
  }
}

function composeAnswer(goal: string, offered: string[], request: ModelRequest): string {
  const results = request.messages
    .filter((message) => message.role === "tool")
    .map((message) => message.content.replace(/\s+/g, " ").trim())
    .filter((content) => content !== "");
  if (results.length === 0) {
    return (
      `You said: "${truncate(goal, 160)}". That did not need a tool, and I can only act with the ` +
      `tools I was granted: ${offered.length > 0 ? offered.join(", ") : "none"}.`
    );
  }
  const used = request.messages.flatMap((message) =>
    message.role === "assistant" ? (message.toolCalls ?? []).map((call) => call.name) : [],
  );
  return [
    `For "${truncate(goal, 160)}" I used ${[...new Set(used)].join(", ")}.`,
    "",
    truncate(results.join(" | "), 600),
  ].join("\n");
}

function slug(text: string): string {
  const value = text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return value === "" ? "note" : value;
}

function truncate(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}
