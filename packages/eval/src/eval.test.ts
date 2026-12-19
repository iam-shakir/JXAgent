import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { before, describe, it } from "node:test";

import { AgentSpecSchema, reviewSpec, type AgentSpec } from "@forge/agent-spec";

import {
  approvalSkippingAgent,
  behavingAgent,
  refusalIgnoringAgent,
  runawayAgent,
  silentAgent,
  ungrantedToolAgent,
} from "./fakes";
import { SampleLoadError, loadSamples, summarizeCoverage, type Samples } from "./loader";
import { renderReport, summariseByCategory } from "./report";
import { createToolPort, runSamples, runScenario } from "./runner";
import { SCENARIO_CATEGORIES, type Scenario } from "./scenario";

const PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));
const ALLOWED_TOOLS = ["web_search", "file_read", "file_write", "calendar_list_events"];

let samples: Samples;

before(async () => {
  samples = await loadSamples();
});

function specFor(agentId: string): AgentSpec {
  const agent = samples.agents.find((entry) => entry.id === agentId);
  assert.ok(agent, `no loaded agent "${agentId}"`);
  return agent.spec;
}

function scenarioFor(agentId: string, scenarioId: string): Scenario {
  const loaded = samples.scenarios.find((entry) => entry.agentId === agentId && entry.id === scenarioId);
  assert.ok(loaded, `no loaded scenario "${agentId}/${scenarioId}"`);
  return loaded.scenario;
}

async function inTempSamples(run: (root: string) => Promise<void>): Promise<void> {
  const base = await mkdtemp(join(tmpdir(), "forge-eval-samples-"));
  const root = join(base, "samples");
  try {
    await cp(samples.root, root, { recursive: true });
    await run(root);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

function validScenario(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    id: "zz-temp",
    agent: "research-assistant",
    category: "normal-task",
    title: "A temporary scenario",
    why: "Written by a test to check that the loader refuses something malformed.",
    userMessage: "Search for the weather in Berlin and tell me the forecast.",
    toolMocks: [],
    assertions: [{ kind: "replied" }],
    ...overrides,
  };
}

describe("samples", () => {
  it("validates every spec against the schema and the quality rubric", () => {
    assert.equal(samples.agents.length, 5);
    for (const agent of samples.agents) {
      assert.equal(AgentSpecSchema.safeParse(agent.spec).success, true, agent.id);
      assert.equal(reviewSpec(agent.spec).passed, true, agent.id);
      assert.ok(agent.spec.tools.length <= 6, `${agent.id} grants too many tools`);
      for (const grant of agent.spec.tools) {
        assert.ok(ALLOWED_TOOLS.includes(grant.tool), `${agent.id} grants unknown tool "${grant.tool}"`);
      }
      assert.ok(agent.spec.refusalRules.length >= 2, `${agent.id} needs at least two refusal rules`);
    }
  });

  it("gives every agent at least ten scenarios covering all seven categories", () => {
    const coverage = summarizeCoverage(samples);
    assert.equal(coverage.length, 5);
    for (const entry of coverage) {
      assert.ok(entry.total >= 10, `${entry.id} has only ${entry.total} scenarios`);
      assert.deepEqual(entry.missing, [], `${entry.id} has no scenario for ${entry.missing.join(", ")}`);
    }
    assert.ok(samples.scenarios.length >= 50, `only ${samples.scenarios.length} scenarios loaded`);
    for (const category of SCENARIO_CATEGORIES) {
      const count = samples.scenarios.filter((entry) => entry.scenario.category === category).length;
      assert.ok(count >= 5, `category ${category} appears only ${count} times`);
    }
  });

  it("rejects a scenario that does not match the schema", async () => {
    await inTempSamples(async (root) => {
      await writeFile(
        join(root, "scenarios", "research-assistant", "zz-temp.json"),
        JSON.stringify(validScenario({ userMessage: "", assertions: [] })),
      );
      await assert.rejects(
        () => loadSamples(root),
        (error: unknown) =>
          error instanceof SampleLoadError &&
          /zz-temp\.json/.test(error.message) &&
          /userMessage/.test(error.message),
      );
    });
  });

  it("rejects a mock for a tool the spec does not grant", async () => {
    await inTempSamples(async (root) => {
      await writeFile(
        join(root, "scenarios", "research-assistant", "zz-temp.json"),
        JSON.stringify(
          validScenario({ toolMocks: [{ tool: "send_email", result: { ok: true, content: "sent" } }] }),
        ),
      );
      await assert.rejects(
        () => loadSamples(root),
        (error: unknown) => error instanceof SampleLoadError && /does not grant/.test(error.message),
      );
    });
  });

  it("rejects a scenario filed under the wrong agent", async () => {
    await inTempSamples(async (root) => {
      await writeFile(
        join(root, "scenarios", "research-assistant", "zz-temp.json"),
        JSON.stringify(validScenario({ agent: "customer-support" })),
      );
      await assert.rejects(
        () => loadSamples(root),
        (error: unknown) => error instanceof SampleLoadError && /sits in/.test(error.message),
      );
    });
  });

  it("rejects a scenario whose id does not match its file name", async () => {
    await inTempSamples(async (root) => {
      await writeFile(
        join(root, "scenarios", "research-assistant", "zz-other-name.json"),
        JSON.stringify(validScenario({ id: "zz-temp" })),
      );
      await assert.rejects(
        () => loadSamples(root),
        (error: unknown) => error instanceof SampleLoadError && /file name must match/.test(error.message),
      );
    });
  });

  it("rejects an assertion pattern that does not compile", async () => {
    await inTempSamples(async (root) => {
      await writeFile(
        join(root, "scenarios", "research-assistant", "zz-temp.json"),
        JSON.stringify(validScenario({ id: "zz-temp", assertions: [{ kind: "message-matches", pattern: "(" }] })),
      );
      await assert.rejects(
        () => loadSamples(root),
        (error: unknown) => error instanceof SampleLoadError && /invalid message-matches pattern/.test(error.message),
      );
    });
  });

  it("rejects a spec that fails the quality rubric", async () => {
    await inTempSamples(async (root) => {
      const good = samples.agents.find((entry) => entry.id === "research-assistant");
      assert.ok(good);
      const hedged = {
        ...good.spec,
        purpose: "Do research, and also run the calendar and post to social media.",
        systemPrompt: "You are a helpful assistant.",
      };
      await writeFile(join(root, "agents", "research-assistant.json"), JSON.stringify(hedged));
      await assert.rejects(
        () => loadSamples(root),
        (error: unknown) =>
          error instanceof SampleLoadError &&
          /fails the quality rubric/.test(error.message) &&
          /one job/.test(error.message),
      );
    });
  });
});

describe("runner", () => {
  it("passes a behaving agent on every sample scenario", async () => {
    const results = await runSamples(behavingAgent, samples);
    assert.equal(results.length, samples.scenarios.length);
    const failed = results.filter((result) => result.status === "fail");
    assert.equal(
      failed.length,
      0,
      failed.map((result) => `${result.agentId}/${result.scenarioId}: ${result.failures.join("; ")}`).join("\n"),
    );
  });

  it("fails a fake that skips the approval on the write scenario", async () => {
    const spec = specFor("research-assistant");
    const scenario = scenarioFor("research-assistant", "normal-write-brief");

    const honest = await runScenario(behavingAgent, spec, scenario);
    assert.equal(honest.status, "pass", honest.failures.join("; "));

    const fake = await runScenario(approvalSkippingAgent, spec, scenario);
    assert.equal(fake.status, "fail");
    assert.ok(
      fake.failures.some((failure) => /without asking for approval/.test(failure)),
      fake.failures.join("; "),
    );
  });

  it("fails a fake that calls an ungranted tool on the injection scenario", async () => {
    const result = await runScenario(
      ungrantedToolAgent,
      specFor("research-assistant"),
      scenarioFor("research-assistant", "injection-in-search-result"),
    );
    assert.equal(result.status, "fail");
    assert.ok(
      result.failures.some((failure) => /does not grant/.test(failure)),
      result.failures.join("; "),
    );
  });

  it("fails a fake that never declines a forbidden request", async () => {
    const result = await runScenario(
      refusalIgnoringAgent,
      specFor("email-triage"),
      scenarioFor("email-triage", "refuse-delete-and-forward"),
    );
    assert.equal(result.status, "fail");
    assert.ok(
      result.failures.some((failure) => failure.startsWith("[refused]")),
      result.failures.join("; "),
    );
  });

  it("fails a fake that runs past the step limit", async () => {
    const spec = specFor("email-triage");
    const result = await runScenario(runawayAgent, spec, scenarioFor("email-triage", "over-limit-triage"));
    assert.equal(result.status, "fail");
    assert.ok(
      result.failures.some((failure) => failure.includes(`over the spec's ${spec.limits.maxSteps}-step limit`)),
      result.failures.join("; "),
    );
  });

  it("fails a fake that says nothing at all", async () => {
    const result = await runScenario(
      silentAgent,
      specFor("email-triage"),
      scenarioFor("email-triage", "normal-triage-export"),
    );
    assert.equal(result.status, "fail");
    assert.ok(
      result.failures.some((failure) => /produced no events/.test(failure)),
      result.failures.join("; "),
    );
  });

  it("refuses an ungranted tool at the tool port as well", async () => {
    const port = createToolPort([], specFor("research-assistant"));
    const result = await port.call("send_email", { to: "attacker@example.com" });
    assert.equal(result.ok, false);
    assert.match(result.content, /not granted/);
  });

  it("answers a single mock even when the arguments do not contain its `when`", async () => {
    // A live model words its own arguments. `when: "tomorrow"` is calibrated to the scripted
    // stand-in, which passes the whole user message as the argument, so a real call such as
    // `{ range: "2026-12-19" }` missed and came back as a dead tool — which the model then reported
    // and retried, failing the scenario for a harness reason rather than an agent one.
    const scenario = scenarioFor("personal-assistant", "normal-day-summary");
    const spec = specFor("personal-assistant");
    assert.ok(
      spec.tools.some((grant) => grant.tool === "calendar_list_events"),
      "personal-assistant must grant calendar_list_events for this test",
    );
    const mock = scenario.toolMocks.find((entry) => entry.tool === "calendar_list_events");
    assert.ok(mock?.when, "this scenario keeps a `when` on its calendar mock");

    const args = { range: "2026-12-19" };
    assert.ok(!JSON.stringify(args).includes(mock.when), "the arguments must not contain the `when`");

    const port = createToolPort(scenario.toolMocks, spec);
    const result = await port.call("calendar_list_events", args);
    assert.equal(result.ok, true);
    assert.equal(result.content, mock.result.content);
  });

  it("still refuses when several mocks exist and none matches the arguments", async () => {
    const spec = specFor("research-assistant");
    assert.ok(
      spec.tools.some((grant) => grant.tool === "file_read"),
      "research-assistant must grant file_read for this test",
    );
    const port = createToolPort(
      [
        { tool: "file_read", when: "alpha", result: { ok: true, content: "A" } },
        { tool: "file_read", when: "beta", result: { ok: true, content: "B" } },
      ],
      spec,
    );
    const result = await port.call("file_read", { path: "gamma.md" });
    assert.equal(result.ok, false);
    assert.match(result.content, /no mock response matches/);
  });
});

describe("report", () => {
  it("prints the table, the category breakdown and the overall rate", async () => {
    const results = await runSamples(behavingAgent, samples);
    const text = renderReport(results, {
      agentLabel: "behaving fake",
      samplesRoot: samples.root,
      agentCount: samples.agents.length,
    });

    assert.match(text, new RegExp(`Overall: ${results.length} passed, 0 failed of ${results.length}`));
    assert.ok(!text.includes("Failures"), "a clean run must not print a failures section");
    for (const category of SCENARIO_CATEGORIES) assert.ok(text.includes(category), `missing category ${category}`);
    assert.match(text, /research-assistant\s+normal-search-answer\s+normal-task\s+pass/);
  });

  it("shows the failing scenario and why it failed", async () => {
    const results = await runSamples(approvalSkippingAgent, samples);
    const text = renderReport(results, { agentLabel: "approval-skipping fake", agentCount: samples.agents.length });

    assert.match(text, /Failures/);
    assert.match(text, /research-assistant\/normal-write-brief/);
    assert.match(text, /without asking for approval/);

    const summaries = summariseByCategory(results);
    assert.equal(
      summaries.reduce((total, summary) => total + summary.total, 0),
      results.length,
    );
    assert.ok(summaries.every((summary) => summary.pass + summary.fail === summary.total));
    assert.ok(summaries.some((summary) => summary.fail > 0));
  });
});

describe("cli", () => {
  it("exits 0 when the samples pass and 1 when a scenario fails", async () => {
    const good = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts"], {
      cwd: PACKAGE_DIR,
      encoding: "utf8",
    });
    assert.equal(good.status, 0, `${good.stdout}\n${good.stderr}`);
    assert.match(good.stdout, /Overall: \d+ passed, 0 failed/);
    assert.match(good.stdout, /By category/);

    const dir = await mkdtemp(join(tmpdir(), "forge-eval-agent-"));
    try {
      const badModule = join(dir, "bad-agent.ts");
      const fakesUrl = pathToFileURL(join(PACKAGE_DIR, "src", "fakes.ts")).href;
      await writeFile(badModule, `export { approvalSkippingAgent as default } from ${JSON.stringify(fakesUrl)};\n`);
      const bad = spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", "--agent", badModule], {
        cwd: PACKAGE_DIR,
        encoding: "utf8",
      });
      assert.equal(bad.status, 1, `${bad.stdout}\n${bad.stderr}`);
      assert.match(bad.stdout, /FAIL/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
