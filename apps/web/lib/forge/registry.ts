import { join } from "node:path";

import {
  fixesFor,
  FileAgentSpecStore,
  reviewSpec,
  validateSpec,
  type AgentSpec,
  type AgentSpecStore,
  type AgentSummary,
} from "@forge/agent-spec";
import {
  FileUsageStore,
  QueueApprovalGateway,
  runAgent,
  type AgentEvent,
  type ApprovalRequest,
  type ModelClient,
  type ModelToolSchema,
  type RunResult,
  type RunStatus,
  type ToolInvoker,
  type UsageStore,
} from "@forge/agent-runtime";
import { AgentBuilder, createBuilderModel, createToolCatalogue, type ToolCatalogue } from "@forge/builder";
import {
  createDefaultTools,
  ToolRegistry,
  toModelToolSpecs,
  type ToolContext,
  type ToolDefinition,
} from "@forge/tools";

import { FileMemoryStore, type MemoryEntry, type MemoryStore } from "./memory-store";
import { createAgentModel, type AgentModelOptions } from "./model";
import { forgeDataDir } from "./paths";

export class UnknownAgentError extends Error {
  constructor(readonly agentId: string) {
    super(`unknown agent ${agentId}`);
    this.name = "UnknownAgentError";
  }
}

/** One run, as this process knows it: the spec it is running, its event log, and its subscribers. */
export interface AgentRunRecord {
  runId: string;
  agentId: string;
  goal: string;
  spec: AgentSpec;
  events: AgentEvent[];
  status: "running" | "finished";
  startedAt: string;
  result?: RunResult;
  error?: string;
  subscribers: Set<(event: AgentEvent) => void>;
}

export interface RunSummary {
  runId: string;
  agentId: string;
  status: "running" | "finished";
  outcome?: RunStatus;
  goal: string;
  startedAt: string;
  steps: number;
  spendUsd: number;
  answer?: string;
  error?: string;
}

export interface ApprovalResolution {
  decision: "approved" | "rejected" | "expired";
  decidedBy?: string;
  note?: string;
  at: string;
  waitedMs: number;
}

export interface ApprovalListItem {
  request: ApprovalRequest;
  resolution: ApprovalResolution | null;
}

export type SpecUpdateResult =
  | { ok: true; version: number }
  | { ok: false; errors: string[]; findings: string[] };

export interface ForgeRegistryOptions {
  /** Defaults to `FORGE_DATA_DIR`, then `data/` under the server's working directory. */
  dataDir?: string;
  /** The tool definitions the catalogue, the schemas and the invoker are all built from. */
  definitions?: readonly ToolDefinition[];
  catalogue?: ToolCatalogue;
  /** Overridable so a test can drive a run with a scripted model. */
  agentModel?: (spec: AgentSpec) => ModelClient;
  builderModel?: ModelClient;
  agentModelOptions?: AgentModelOptions;
}

/**
 * The server-side wiring for the whole flow: the spec store, the usage counters, the memory store,
 * the approval queue, the tool invoker, and the live run records the pages read from.
 *
 * Everything a page needs is here, and the model key never leaves this object: only the model client
 * holds it, and nothing serializes a client.
 */
export class ForgeRegistry {
  readonly dataDir: string;
  readonly specs: AgentSpecStore;
  readonly usage: UsageStore;
  readonly memory: MemoryStore;
  readonly approvals: QueueApprovalGateway;
  readonly catalogue: ToolCatalogue;
  readonly definitions: readonly ToolDefinition[];
  private readonly toolRegistry: ToolRegistry;
  private readonly runs = new Map<string, AgentRunRecord>();
  private readonly agentModelOf: (spec: AgentSpec) => ModelClient;
  private readonly builderModel: ModelClient;

  constructor(options: ForgeRegistryOptions = {}) {
    this.dataDir = options.dataDir ?? forgeDataDir();
    this.definitions = options.definitions ?? createDefaultTools();
    this.catalogue = options.catalogue ?? createToolCatalogue(this.definitions);
    this.toolRegistry = new ToolRegistry(this.definitions);
    this.specs = new FileAgentSpecStore(join(this.dataDir, "agents"));
    this.usage = new FileUsageStore(join(this.dataDir, "agent-usage"));
    this.memory = new FileMemoryStore(join(this.dataDir, "memory"));
    this.approvals = new QueueApprovalGateway();
    const modelOptions = options.agentModelOptions ?? {};
    this.agentModelOf = options.agentModel ?? (() => createAgentModel(modelOptions));
    this.builderModel = options.builderModel ?? createBuilderModel({ catalogue: this.catalogue });
  }

  /** A builder bound to this registry's catalogue and spec store. */
  builder(): AgentBuilder {
    return new AgentBuilder({ model: this.builderModel, catalogue: this.catalogue, store: this.specs });
  }

  listAgents(): Promise<AgentSummary[]> {
    return this.specs.list();
  }

  async requireSpec(agentId: string): Promise<AgentSpec> {
    const record = await this.specs.getLatest(agentId);
    if (record === undefined) throw new UnknownAgentError(agentId);
    return record.latest;
  }

  /** Only the tools the spec grants, at the level it grants them. */
  toolSchemasFor(spec: AgentSpec): ModelToolSchema[] {
    return toModelToolSpecs(this.toolRegistry.resolveForSpec(spec)).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.parameters,
    }));
  }

  /** Validates and reviews an edited spec, then keeps it as the next version. */
  async updateSpec(agentId: string, candidate: unknown): Promise<SpecUpdateResult> {
    await this.requireSpec(agentId);
    const validation = validateSpec(candidate);
    if (!validation.ok) return { ok: false, errors: validation.errors, findings: [] };
    const report = reviewSpec(validation.spec);
    if (!report.passed) return { ok: false, errors: [], findings: fixesFor(report) };
    const updated = await this.specs.update(agentId, validation.spec, "edited in settings");
    return { ok: true, version: updated.version };
  }

  /**
   * Starts a run and returns at once. The run continues in the background, publishing events that
   * `/api/runs/<id>/stream` replays and follows, so an approval can be answered from another page.
   */
  async startRun(input: { agentId: string; goal: string }): Promise<{ runId: string }> {
    const spec = await this.requireSpec(input.agentId);
    const runId = `run_${Math.random().toString(36).slice(2, 10)}`;
    const record: AgentRunRecord = {
      runId,
      agentId: input.agentId,
      goal: input.goal,
      spec,
      events: [],
      status: "running",
      startedAt: new Date().toISOString(),
      subscribers: new Set(),
    };
    this.runs.set(runId, record);

    const tools = this.toolInvoker(input.agentId, spec);
    void runAgent({
      agentId: input.agentId,
      spec,
      goal: input.goal,
      model: this.agentModelOf(spec),
      tools,
      toolSchemas: this.toolSchemasFor(spec),
      approvals: this.approvals,
      usage: this.usage,
      runId,
      onEvent: (event) => this.publish(record, event),
    })
      .then(async (result) => {
        record.status = "finished";
        record.result = result;
        await this.remember(record, result).catch(() => undefined);
      })
      .catch((error: unknown) => {
        record.status = "finished";
        record.error = error instanceof Error ? error.message : String(error);
      });

    return { runId };
  }

  run(runId: string): AgentRunRecord | undefined {
    return this.runs.get(runId);
  }

  runsFor(agentId: string): AgentRunRecord[] {
    return [...this.runs.values()]
      .filter((record) => record.agentId === agentId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  /**
   * Replays everything after `fromSeq`, then follows live events. The replay and the subscription
   * happen in one synchronous step, so no event can slip between them.
   */
  subscribe(
    runId: string,
    fromSeq: number,
    listener: (event: AgentEvent) => void,
  ): (() => void) | undefined {
    const record = this.runs.get(runId);
    if (record === undefined) return undefined;
    for (const event of record.events) {
      if (event.seq > fromSeq) listener(event);
    }
    if (record.status === "finished") return () => {};
    record.subscribers.add(listener);
    return () => {
      record.subscribers.delete(listener);
    };
  }

  runSummary(record: AgentRunRecord): RunSummary {
    const result = record.result;
    return {
      runId: record.runId,
      agentId: record.agentId,
      status: record.status,
      ...(result !== undefined ? { outcome: result.status } : {}),
      goal: record.goal,
      startedAt: record.startedAt,
      steps: result?.steps ?? 0,
      spendUsd: result?.spendUsd ?? 0,
      ...(result?.answer !== undefined ? { answer: result.answer } : {}),
      ...(record.error !== undefined ? { error: record.error } : {}),
    };
  }

  /** The pending queue plus everything already decided, newest first. */
  approvalsSnapshot(): { pending: ApprovalRequest[]; recent: ApprovalListItem[] } {
    const pending = this.approvals.pending();
    const pendingIds = new Set(pending.map((request) => request.id));
    const resolutions = new Map<string, ApprovalResolution>();
    for (const record of this.runs.values()) {
      for (const event of record.events) {
        if (event.type !== "approval_resolved") continue;
        resolutions.set(event.requestId, {
          decision: event.decision,
          ...(event.decidedBy !== undefined ? { decidedBy: event.decidedBy } : {}),
          ...(event.note !== undefined ? { note: event.note } : {}),
          at: event.at,
          waitedMs: event.waitedMs,
        });
      }
    }
    const recent = this.approvals
      .requested()
      .filter((request) => !pendingIds.has(request.id))
      .map((request) => ({ request, resolution: resolutions.get(request.id) ?? null }))
      .reverse();
    return { pending, recent };
  }

  decideApproval(
    requestId: string,
    decision: "approved" | "rejected",
    options: { decidedBy?: string; note?: string } = {},
  ): boolean {
    return decision === "approved"
      ? this.approvals.approve(requestId, options)
      : this.approvals.reject(requestId, options);
  }

  listMemory(agentId: string): Promise<MemoryEntry[]> {
    return this.memory.list(agentId);
  }

  removeMemory(agentId: string, entryId: string): Promise<boolean> {
    return this.memory.remove(agentId, entryId);
  }

  /** One memory entry per answered run, capped by the spec's own memory limit. */
  private async remember(record: AgentRunRecord, result: RunResult): Promise<void> {
    if (!record.spec.memory.enabled || result.answer === undefined || result.answer.trim() === "") return;
    const text = `Q: ${record.goal}\nA: ${result.answer}`.slice(0, 600);
    await this.memory.add(record.agentId, { text, source: record.runId }, record.spec.memory.maxEntries);
  }

  private publish(record: AgentRunRecord, event: AgentEvent): void {
    record.events.push(event);
    if (event.type === "finished") record.status = "finished";
    for (const subscriber of [...record.subscribers]) subscriber(event);
  }

  /**
   * The tool layer behind the runtime's `ToolInvoker` port. The reported level is the level the spec
   * granted, which is what decided approval; the tool's own claim is never trusted over it.
   */
  private toolInvoker(agentId: string, spec: AgentSpec): ToolInvoker {
    const context: ToolContext = { agentWorkspaceDir: join(this.dataDir, "workspaces", agentId) };
    const levels = new Map(spec.tools.map((grant) => [grant.tool, grant.level]));
    return {
      invoke: async (name, input) => {
        const result = await this.toolRegistry.run(name, input, context);
        const ok = result.isError !== true;
        const level = levels.get(name);
        return {
          ok,
          output: result.content,
          ...(ok ? {} : { error: result.content }),
          ...(level !== undefined ? { permissionLevel: level } : {}),
          ...(result.spendUsd !== undefined ? { spendUsd: result.spendUsd } : {}),
          provenance: {
            tool: result.provenance.tool,
            kind: result.provenance.kind === "connector" ? "connector" : "builtin",
            ...(result.provenance.origin !== undefined ? { origin: result.provenance.origin } : {}),
          },
        };
      },
    };
  }
}

const globalForForge = globalThis as unknown as { forgeRegistry?: ForgeRegistry };

let injected: ForgeRegistry | undefined;

/**
 * Replaces the registry the routes use. A test uses it to point the whole web layer — routes,
 * stores and models — at a temporary directory and a scripted model.
 */
export function setForgeRegistry(registry?: ForgeRegistry): void {
  injected = registry;
}

/**
 * One registry per server process. Runs and their approval queue live in memory, so a restart loses
 * in-flight runs; specs, usage and memory are files and survive it.
 */
export function forgeRegistry(): ForgeRegistry {
  return injected ?? (globalForForge.forgeRegistry ??= new ForgeRegistry());
}
