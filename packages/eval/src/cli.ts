import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { AgentUnderTest } from "./events";
import { SampleLoadError, loadSamples, summarizeCoverage, type LoadedScenario } from "./loader";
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

  // A live-model run takes minutes per scenario. Stream each result as it settles so progress is
  // visible and an interrupted run still leaves everything it finished behind it.
  const only = flagValue("--only");
  const categories = flagValue("--category");
  const filter =
    only || categories
      ? (loaded: LoadedScenario): boolean =>
          (!only || loaded.agentId === only || loaded.agentId.includes(only)) &&
          (!categories || categories.split(",").includes(loaded.scenario.category))
      : undefined;

  const streaming = process.env.FORGE_EVAL_QUIET !== "1";
  const results = await runSamples(agent, samples, {
    ...(filter ? { filter } : {}),
    onResult: (result, progress) => {
      if (!streaming) return;
      const mark = result.status === "pass" ? "pass" : "FAIL";
      process.stdout.write(
        `[${String(progress.done).padStart(3)}/${progress.total}] ${result.agentId} ` +
          `${result.scenarioId} (${result.category}) ${mark}\n`,
      );
      for (const failure of result.failures) process.stdout.write(`        - ${failure}\n`);
      if (result.failures.length > 0) {
        const said = result.events
          .filter((event) => event.type === "message")
          .map((event) => (event as { text: string }).text)
          .join(" | ");
        if (said) process.stdout.write(`        said: ${said.slice(0, 400).replace(/\s+/g, " ")}\n`);
      }
    },
  });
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
