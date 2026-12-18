import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { AgentUnderTest } from "./events";
import { SampleLoadError, loadSamples, summarizeCoverage } from "./loader";
import { createReferenceAgent } from "./reference-agent";
import { renderReport } from "./report";
import { runSamples } from "./runner";

function flagValue(name: string): string | undefined {
  const argv = process.argv.slice(2);
  const inline = argv.find((arg) => arg.startsWith(`${name}=`));
  if (inline) return inline.slice(name.length + 1);
  const index = argv.indexOf(name);
  const value = index >= 0 ? argv[index + 1] : undefined;
  return value !== undefined && !value.startsWith("--") ? value : undefined;
}

async function loadAgentModule(path: string): Promise<AgentUnderTest> {
  const module = (await import(pathToFileURL(resolve(path)).href)) as { default?: unknown; agent?: unknown };
  const candidate = module.default ?? module.agent;
  if (typeof candidate !== "function") {
    throw new SampleLoadError(`"${path}" must export an AgentUnderTest as its default export`);
  }
  return candidate as AgentUnderTest;
}

async function main(): Promise<number> {
  const samplesFlag = flagValue("--samples");
  const samples = await loadSamples(samplesFlag ? resolve(samplesFlag) : undefined);
  const agentPath = flagValue("--agent") ?? process.env.FORGE_EVAL_AGENT;
  const agent = agentPath ? await loadAgentModule(agentPath) : createReferenceAgent();
  const agentLabel = agentPath ?? "reference-policy-stub (deterministic stand-in, no LLM)";

  const results = await runSamples(agent, samples);
  process.stdout.write(`${renderReport(results, { agentLabel, samplesRoot: samples.root, agentCount: samples.agents.length })}\n`);

  const coverage = summarizeCoverage(samples);
  const shortfall = coverage.filter((entry) => entry.total < 10 || entry.missing.length > 0);
  process.stdout.write(
    shortfall.length === 0
      ? `coverage: ${coverage.length} agents, at least 10 scenarios each, all seven categories present\n`
      : `coverage: WARNING ${shortfall
          .map((entry) => `${entry.id} has ${entry.total} scenarios, missing ${entry.missing.join(", ") || "nothing"}`)
          .join("; ")}\n`,
  );

  return results.some((result) => result.status === "fail") ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  });
