import { createAgentUnderTest, type AgentUnderTest, type EvalAgentEvent } from "./eval-port";
import { OpenAICompatibleModelClient } from "./openai";

/**
 * A module the scenario harness can be pointed at:
 *
 *   pnpm --filter @forge/eval run scenarios -- --agent ./packages/agent-runtime/src/eval-agent.ts
 *
 * It exports the runtime as an `AgentUnderTest`. The model is the one thing a scenario cannot
 * supply — the port's turn input carries no model — so this reads it from the environment:
 * `OPENAI_API_KEY` for the credential and `AGENT_MODEL` for the model id. Both are read per turn, so
 * a missing one fails each scenario with a readable line instead of crashing the CLI at import.
 *
 * A run of the harness's scenarios is a claim about this runtime only when a real model drives it.
 * No price rates are assumed here, so the model's own cost counts as 0 against the spend cap; the
 * step cap is unaffected.
 */
let cached: AgentUnderTest | undefined;

const agent: AgentUnderTest = async (input): Promise<EvalAgentEvent[]> => {
  cached ??= createAgentUnderTest({ model: modelFromEnv() });
  return cached(input);
};

export default agent;
export { agent };

function modelFromEnv(): OpenAICompatibleModelClient {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error(
      "OPENAI_API_KEY is not set, so the runtime has no model to answer a scenario with. Set " +
        "OPENAI_API_KEY and AGENT_MODEL to run the scenarios against the real runtime, or run the " +
        "harness without --agent for its labelled deterministic stand-in.",
    );
  }
  const model = process.env.AGENT_MODEL;
  if (!model) {
    throw new Error(
      "AGENT_MODEL is not set. Name the model to run the scenarios against, for example " +
        "AGENT_MODEL=gpt-4.1-mini. This package never guesses a model id.",
    );
  }
  return new OpenAICompatibleModelClient({ model });
}
