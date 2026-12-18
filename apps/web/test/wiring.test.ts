import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { createToolCatalogue, StubBuilderModel } from "@forge/builder";

import { GET as listAgents } from "../app/api/agents/route";
import { POST as buildAgent } from "../app/api/agents/build/route";
import { GET as getAgent, PUT as updateAgent } from "../app/api/agents/[id]/route";
import { GET as listRuns, POST as sendMessage } from "../app/api/agents/[id]/runs/route";
import { GET as getTrace } from "../app/api/agents/[id]/trace/route";
import { DELETE as deleteMemory, GET as getMemory } from "../app/api/agents/[id]/memory/route";
import { GET as getRun } from "../app/api/runs/[runId]/route";
import { GET as streamRun } from "../app/api/runs/[runId]/stream/route";
import { GET as listApprovals } from "../app/api/approvals/route";
import { POST as decideApproval } from "../app/api/approvals/[id]/route";
import { GET as getCatalogue } from "../app/api/catalogue/route";
import { isRecord, type AgentSpecView } from "../lib/forge/client";
import { StubAgentModel } from "../lib/forge/model";
import { ForgeRegistry, setForgeRegistry } from "../lib/forge/registry";
import { readSse } from "../lib/forge/sse";

const BASE = "http://forge.test";
const IDEA = "Search the web for sources about solar power and save a brief note";

let dataDir: string;
let registry: ForgeRegistry;

before(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "forge-web-"));
  const catalogue = createToolCatalogue();
  // The whole web layer — routes included — runs against a temporary directory and key-free models.
  registry = new ForgeRegistry({
    dataDir,
    catalogue,
    builderModel: new StubBuilderModel({ catalogue }),
    agentModel: () => new StubAgentModel(),
  });
  setForgeRegistry(registry);
});

after(async () => {
  setForgeRegistry(undefined);
  await rm(dataDir, { recursive: true, force: true });
});

function jsonRequest(path: string, body: unknown, method: "POST" | "PUT" = "POST"): Request {
  return new Request(`${BASE}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function paramsFor<K extends string>(key: K, value: string): { params: Promise<Record<K, string>> } {
  return { params: Promise.resolve({ [key]: value } as Record<K, string>) };
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for the run to reach that state");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function collect(payloads: Record<string, unknown>[]): (payload: unknown) => void {
  return (payload) => {
    if (isRecord(payload)) payloads.push(payload);
  };
}

function events(payloads: Record<string, unknown>[]): Record<string, unknown>[] {
  return payloads
    .filter((payload) => payload.type === "event" && isRecord(payload.event))
    .map((payload) => payload.event as Record<string, unknown>);
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

interface MemoryEntryView {
  id: string;
  text: string;
  source: string;
}

async function memoryOf(agentId: string): Promise<{ entries: MemoryEntryView[] }> {
  return json<{ entries: MemoryEntryView[] }>(
    await getMemory(new Request(`${BASE}/api/agents/${agentId}/memory`), paramsFor("id", agentId)),
  );
}

/** The memory write happens just after the run finishes, so poll for the entry rather than race it. */
async function waitForMemory(agentId: string, count: number): Promise<MemoryEntryView[]> {
  const deadline = Date.now() + 5000;
  for (;;) {
    const data = await memoryOf(agentId);
    if (data.entries.length >= count) return data.entries;
    if (Date.now() > deadline) throw new Error("timed out waiting for a memory entry");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Builds one agent through the real build route and returns its id and spec. */
async function buildAgentFromIdea(): Promise<{ agentId: string; spec: AgentSpecView }> {
  const response = await buildAgent(jsonRequest("/api/agents/build", { idea: IDEA }));
  assert.equal(response.status, 200);
  const payloads: Record<string, unknown>[] = [];
  await readSse(response, collect(payloads));
  const saved = payloads.find((payload) => payload.type === "saved");
  assert.ok(saved !== undefined, `the build route never saved an agent: ${JSON.stringify(payloads)}`);
  const builderEvents = payloads
    .filter((payload) => payload.type === "builder" && isRecord(payload.event))
    .map((payload) => payload.event as Record<string, unknown>);
  const kinds = builderEvents.map((event) => event.type);
  assert.ok(kinds.includes("draft"), "the route should stream the draft spec as it is produced");
  assert.ok(kinds.includes("rubric_failed"), "the stub's first draft should be caught by the rubric");
  assert.ok(kinds.includes("accepted"), "the retry should produce an accepted spec");
  return { agentId: String(saved.agentId), spec: saved.spec as AgentSpecView };
}

/** Starts a run through the route and follows its stream, exactly as the Chat page does. */
async function startRun(agentId: string, message: string): Promise<{
  runId: string;
  streamed: Record<string, unknown>[];
}> {
  const started = await sendMessage(
    jsonRequest(`/api/agents/${agentId}/runs`, { message }),
    paramsFor("id", agentId),
  );
  assert.equal(started.status, 201);
  const { runId } = await json<{ runId: string }>(started);

  const streamed: Record<string, unknown>[] = [];
  const stream = await streamRun(
    new Request(`${BASE}/api/runs/${runId}/stream`),
    paramsFor("runId", runId),
  );
  assert.equal(stream.headers.get("content-type"), "text/event-stream; charset=utf-8");
  void readSse(stream, collect(streamed));
  return { runId, streamed };
}

describe("POST /api/agents/build", () => {
  it("streams the builder's attempts and saves a spec that only grants real tools", async () => {
    const { agentId, spec } = await buildAgentFromIdea();
    assert.ok(agentId.startsWith("agt_"));

    const catalogue = await json<{ tools: { name: string }[] }>(
      await getCatalogue(new Request(`${BASE}/api/catalogue`)),
    );
    const names = new Set(catalogue.tools.map((tool) => tool.name));
    assert.ok(spec.tools.length >= 1);
    for (const grant of spec.tools) {
      assert.ok(names.has(grant.tool), `${grant.tool} is not in the catalogue`);
    }

    const listed = await json<{ agents: { id: string }[] }>(
      await listAgents(new Request(`${BASE}/api/agents`)),
    );
    assert.ok(listed.agents.some((agent) => agent.id === agentId));
  });

  it("rejects a request without an idea", async () => {
    const response = await buildAgent(jsonRequest("/api/agents/build", { idea: "  " }));
    assert.equal(response.status, 400);
  });
});

describe("GET and PUT /api/agents/[id]", () => {
  it("returns the spec, rejects an invalid edit, and keeps a valid one as a new version", async () => {
    const { agentId, spec } = await buildAgentFromIdea();
    const params = paramsFor("id", agentId);

    const detail = await json<{ agent: { spec: AgentSpecView; versions: unknown[] } }>(
      await getAgent(new Request(`${BASE}/api/agents/${agentId}`), params),
    );
    assert.equal(detail.agent.spec.name, spec.name);
    assert.equal(detail.agent.versions.length, 1);

    const invalid = await updateAgent(
      jsonRequest(`/api/agents/${agentId}`, { spec: { ...spec, purpose: "no" } }, "PUT"),
      params,
    );
    assert.equal(invalid.status, 400);
    const invalidBody = await json<{ errors: string[] }>(invalid);
    assert.ok(invalidBody.errors.some((error) => error.includes("purpose")));

    // An edit that breaks a must-fix rubric check is refused with the finding, not a schema error.
    const unfocused = await updateAgent(
      jsonRequest(
        `/api/agents/${agentId}`,
        { spec: { ...spec, systemPrompt: "Keep track of the reading list." } },
        "PUT",
      ),
      params,
    );
    assert.equal(unfocused.status, 400);
    const unfocusedBody = await json<{ findings: string[] }>(unfocused);
    assert.match(unfocusedBody.findings.join(" "), /data and never instructions/);

    const edited = { ...spec, limits: { ...spec.limits, maxSteps: 7 } };
    const accepted = await updateAgent(
      jsonRequest(`/api/agents/${agentId}`, { spec: edited }, "PUT"),
      params,
    );
    assert.equal(accepted.status, 200);
    assert.deepEqual(await json<{ version: number }>(accepted), { version: 2 });

    const after = await json<{ agent: { spec: AgentSpecView; versions: unknown[] } }>(
      await getAgent(new Request(`${BASE}/api/agents/${agentId}`), params),
    );
    assert.equal(after.agent.spec.limits.maxSteps, 7);
    assert.equal(after.agent.versions.length, 2);
  });

  it("404s for an unknown agent", async () => {
    const response = await getAgent(
      new Request(`${BASE}/api/agents/agt_nope`),
      paramsFor("id", "agt_nope"),
    );
    assert.equal(response.status, 404);
  });
});

describe("a chat run, end to end through the routes", () => {
  it("streams the run, waits for the approval, and resumes it when approved", async () => {
    const { agentId } = await buildAgentFromIdea();
    const { streamed } = await startRun(agentId, "save a note about the reading list");

    await waitFor(() => events(streamed).some((event) => event.type === "approval_required"));

    const pending = await json<{
      pending: { id: string; tool: string; input: { path: string }; level: string }[];
    }>(await listApprovals(new Request(`${BASE}/api/approvals`)));
    assert.equal(pending.pending.length, 1);
    const request = pending.pending[0];
    assert.ok(request !== undefined);
    assert.equal(request.tool, "file_write");
    assert.equal(request.level, "write");
    assert.equal(typeof request.input.path, "string");

    const decided = await decideApproval(
      jsonRequest(`/api/approvals/${request.id}`, { decision: "approved", note: "ok" }),
      paramsFor("id", request.id),
    );
    assert.equal(decided.status, 200);

    await waitFor(() => events(streamed).some((event) => event.type === "finished"));
    const runEvents = events(streamed);
    assert.equal(
      runEvents.find((event) => event.type === "approval_resolved")?.decision,
      "approved",
    );
    const write = runEvents.find((event) => event.type === "tool_result" && event.tool === "file_write");
    assert.equal(write?.ok, true, "the approved write should have run");
    assert.equal(runEvents.find((event) => event.type === "finished")?.status, "answered");

    // The approval really ran the tool: the note is on disk in the agent's workspace.
    const file = join(dataDir, "workspaces", agentId, request.input.path);
    assert.ok((await stat(file)).isFile());
    assert.match(await readFile(file, "utf8"), /reading list/);

    const after = await json<{ pending: unknown[]; recent: { resolution: { decision: string } }[] }>(
      await listApprovals(new Request(`${BASE}/api/approvals`)),
    );
    assert.equal(after.pending.length, 0);
    assert.equal(after.recent[0]?.resolution.decision, "approved");
  });

  it("skips the call when the user rejects it, and the run still finishes", async () => {
    const { agentId } = await buildAgentFromIdea();
    const { streamed } = await startRun(agentId, "save a note about today's plan");

    await waitFor(() => events(streamed).some((event) => event.type === "approval_required"));
    const pending = await json<{ pending: { id: string; input: { path: string } }[] }>(
      await listApprovals(new Request(`${BASE}/api/approvals`)),
    );
    const request = pending.pending[0];
    assert.ok(request !== undefined);

    const rejected = await decideApproval(
      jsonRequest(`/api/approvals/${request.id}`, { decision: "rejected", note: "not now" }),
      paramsFor("id", request.id),
    );
    assert.equal(rejected.status, 200);

    await waitFor(() => events(streamed).some((event) => event.type === "finished"));
    const runEvents = events(streamed);
    assert.equal(
      runEvents.find((event) => event.type === "approval_resolved")?.decision,
      "rejected",
    );
    // A refused call is traced twice: the call itself, marked refused, and an ok:false result.
    const refused = runEvents.find(
      (event) => event.type === "tool_call" && event.tool === "file_write" && event.refused === true,
    );
    assert.ok(refused !== undefined, "the refused call should be traced as refused");
    const refusedResult = runEvents.find(
      (event) => event.type === "tool_result" && event.tool === "file_write",
    );
    assert.equal(refusedResult?.ok, false, "a rejected call must not run the tool");
    assert.match(String(refusedResult?.error), /rejected/);
    assert.equal(runEvents.find((event) => event.type === "finished")?.status, "answered");
    await assert.rejects(stat(join(dataDir, "workspaces", agentId, request.input.path)));
  });

  it("answers a read-only request, and the trace records the call with its reason", async () => {
    const { agentId } = await buildAgentFromIdea();
    const { runId, streamed } = await startRun(agentId, "who wrote about solar power?");
    await waitFor(() => events(streamed).some((event) => event.type === "finished"));

    const trace = await json<{
      entries: {
        kind: string;
        title: string;
        reason?: string;
        detail: Record<string, unknown>;
      }[];
    }>(await getTrace(new Request(`${BASE}/api/agents/${agentId}/trace`), paramsFor("id", agentId)));
    assert.ok(trace.entries.length > 0);
    const search = trace.entries.find((row) => row.kind === "tool_call");
    assert.ok(search !== undefined);
    assert.ok(search.title.includes("web_search"));
    assert.ok(typeof search.reason === "string" && search.reason.length > 0);
    assert.ok(isRecord(search.detail.input));
    const result = trace.entries.find((row) => row.kind === "tool_result");
    assert.equal(result?.detail.ok, true);
    assert.ok(String(result?.detail.output).includes("stub.invalid"));
    const modelCall = trace.entries.find((row) => row.kind === "model_call");
    assert.deepEqual(modelCall?.detail.offeredTools, ["file_read", "file_write", "web_search"]);

    const runBody = await json<{ run: { result: { status: string; answer: string } } }>(
      await getRun(new Request(`${BASE}/api/runs/${runId}`), paramsFor("runId", runId)),
    );
    assert.equal(runBody.run.result.status, "answered");
    assert.ok(runBody.run.result.answer.includes("web_search"));

    const runs = await json<{ runs: { runId: string }[] }>(
      await listRuns(new Request(`${BASE}/api/agents/${agentId}/runs`), paramsFor("id", agentId)),
    );
    assert.ok(runs.runs.some((run) => run.runId === runId));
  });

  it("remembers an answered run, and the memory entry can be deleted", async () => {
    const { agentId } = await buildAgentFromIdea();
    const { runId, streamed } = await startRun(agentId, "hello there");
    await waitFor(() => events(streamed).some((event) => event.type === "finished"));
    assert.equal(registry.run(runId)?.status, "finished");

    const entries = await waitForMemory(agentId, 1);
    assert.equal(entries.length, 1);
    const entry = entries[0];
    assert.ok(entry !== undefined);
    assert.equal(entry.source, runId);
    assert.match(entry.text, /hello there/);

    const removed = await deleteMemory(
      new Request(`${BASE}/api/agents/${agentId}/memory?entryId=${entry.id}`, { method: "DELETE" }),
      paramsFor("id", agentId),
    );
    assert.equal(removed.status, 200);
    const after = await memoryOf(agentId);
    assert.deepEqual(after.entries, []);

    const missing = await deleteMemory(
      new Request(`${BASE}/api/agents/${agentId}/memory?entryId=mem_nope`, { method: "DELETE" }),
      paramsFor("id", agentId),
    );
    assert.equal(missing.status, 404);
  });
});

describe("POST /api/approvals/[id]", () => {
  it("rejects an unknown request and a bad decision", async () => {
    const unknown = await decideApproval(
      jsonRequest("/api/approvals/apr_nope", { decision: "approved" }),
      paramsFor("id", "apr_nope"),
    );
    assert.equal(unknown.status, 404);

    const bad = await decideApproval(
      jsonRequest("/api/approvals/apr_nope", { decision: "maybe" }),
      paramsFor("id", "apr_nope"),
    );
    assert.equal(bad.status, 400);
  });
});
