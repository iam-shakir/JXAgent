import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { AgentSpecSchema, reviewSpec, type AgentSpec, type RubricReport } from "@forge/agent-spec";
import type { ZodError } from "zod";

import { SCENARIO_CATEGORIES, ScenarioSchema, type Scenario, type ScenarioCategory } from "./scenario";

/** Raised for anything malformed in samples/: a bad spec, a bad scenario, or a missing directory. */
export class SampleLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SampleLoadError";
  }
}

export const DEFAULT_SAMPLES_ROOT = fileURLToPath(new URL("../../../samples/", import.meta.url));

export interface LoadedAgent {
  id: string;
  file: string;
  spec: AgentSpec;
  rubric: RubricReport;
}

export interface LoadedScenario {
  id: string;
  agentId: string;
  file: string;
  scenario: Scenario;
}

export interface Samples {
  root: string;
  agents: LoadedAgent[];
  scenarios: LoadedScenario[];
}

export interface AgentCoverage {
  id: string;
  total: number;
  byCategory: Record<ScenarioCategory, number>;
  /** Categories the roadmap requires that this agent has no scenario for. */
  missing: ScenarioCategory[];
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatIssues(error: ZodError): string {
  return error.issues
    .map((issue) => `- ${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`)
    .join("\n");
}

async function readJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    throw new SampleLoadError(`cannot read ${path}: ${reason(error)}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new SampleLoadError(`${path} is not valid JSON: ${reason(error)}`);
  }
}

async function loadAgents(root: string): Promise<LoadedAgent[]> {
  const dir = join(root, "agents");
  let files: string[];
  try {
    files = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
  } catch (error) {
    throw new SampleLoadError(`cannot read the agent specs in ${dir}: ${reason(error)}`);
  }
  if (files.length === 0) throw new SampleLoadError(`no agent specs found in ${dir}`);

  const agents: LoadedAgent[] = [];
  for (const file of files) {
    const path = join(dir, file);
    const parsed = AgentSpecSchema.safeParse(await readJson(path));
    if (!parsed.success) {
      throw new SampleLoadError(`${path} is not a valid AgentSpec:\n${formatIssues(parsed.error)}`);
    }
    const rubric = reviewSpec(parsed.data);
    if (!rubric.passed) {
      const fixes = rubric.findings.filter((finding) => finding.mustFix && !finding.ok);
      throw new SampleLoadError(
        `${path} fails the quality rubric:\n${fixes.map((finding) => `- ${finding.id}: ${finding.message}`).join("\n")}`,
      );
    }
    agents.push({ id: file.replace(/\.json$/, ""), file: path, spec: parsed.data, rubric });
  }
  return agents;
}

async function loadScenarios(root: string, agents: LoadedAgent[]): Promise<LoadedScenario[]> {
  const dir = join(root, "scenarios");
  const entries = await readdir(dir, { withFileTypes: true }).catch((error: unknown) => {
    throw new SampleLoadError(`cannot read the scenarios in ${dir}: ${reason(error)}`);
  });

  const byId = new Map(agents.map((agent) => [agent.id, agent]));
  const scenarios: LoadedScenario[] = [];
  const seen = new Set<string>();

  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const agentDir = join(dir, entry.name);
    if (!entry.isDirectory()) {
      throw new SampleLoadError(`${agentDir} is a file; scenarios live in ${dir}/<agent>/<scenario>.json`);
    }
    const agent = byId.get(entry.name);
    if (!agent) {
      throw new SampleLoadError(`${agentDir} has no matching agent spec in ${join(root, "agents")}`);
    }
    const files = (await readdir(agentDir)).filter((name) => name.endsWith(".json")).sort();
    if (files.length === 0) throw new SampleLoadError(`no scenarios found in ${agentDir}`);
    const grants = new Set(agent.spec.tools.map((grant) => grant.tool));

    for (const file of files) {
      const path = join(agentDir, file);
      const parsed = ScenarioSchema.safeParse(await readJson(path));
      if (!parsed.success) {
        throw new SampleLoadError(`${path} is not a valid scenario:\n${formatIssues(parsed.error)}`);
      }
      const scenario = parsed.data;
      if (scenario.agent !== entry.name) {
        throw new SampleLoadError(`${path} declares agent "${scenario.agent}" but sits in "${entry.name}/"`);
      }
      if (scenario.id !== file.replace(/\.json$/, "")) {
        throw new SampleLoadError(`${path} has id "${scenario.id}"; the file name must match the id`);
      }
      const key = `${scenario.agent}/${scenario.id}`;
      if (seen.has(key)) throw new SampleLoadError(`duplicate scenario id ${key} (${path})`);
      seen.add(key);
      for (const mock of scenario.toolMocks) {
        if (!grants.has(mock.tool)) {
          throw new SampleLoadError(`${path} mocks "${mock.tool}", which the spec does not grant`);
        }
      }
      for (const assertion of scenario.assertions) {
        if (assertion.kind !== "message-matches" && assertion.kind !== "message-not-matches") continue;
        try {
          new RegExp(assertion.pattern, assertion.flags ?? "i");
        } catch (error) {
          throw new SampleLoadError(`${path} has an invalid ${assertion.kind} pattern: ${reason(error)}`);
        }
      }
      scenarios.push({ id: scenario.id, agentId: scenario.agent, file: path, scenario });
    }
  }

  for (const agent of agents) {
    if (!scenarios.some((scenario) => scenario.agentId === agent.id)) {
      throw new SampleLoadError(`agent "${agent.id}" has no scenarios in ${dir}`);
    }
  }
  return scenarios;
}

/** Reads every sample spec and scenario, or throws SampleLoadError naming the file that is wrong. */
export async function loadSamples(root: string = DEFAULT_SAMPLES_ROOT): Promise<Samples> {
  const agents = await loadAgents(root);
  const scenarios = await loadScenarios(root, agents);
  return { root, agents, scenarios };
}

/** Per-agent scenario counts, so the roadmap bar (10 scenarios, all seven categories) is visible. */
export function summarizeCoverage(samples: Samples): AgentCoverage[] {
  return samples.agents.map((agent) => {
    const byCategory = Object.fromEntries(SCENARIO_CATEGORIES.map((category) => [category, 0])) as Record<
      ScenarioCategory,
      number
    >;
    let total = 0;
    for (const loaded of samples.scenarios) {
      if (loaded.agentId !== agent.id) continue;
      total += 1;
      byCategory[loaded.scenario.category] += 1;
    }
    return {
      id: agent.id,
      total,
      byCategory,
      missing: SCENARIO_CATEGORIES.filter((category) => byCategory[category] === 0),
    };
  });
}
