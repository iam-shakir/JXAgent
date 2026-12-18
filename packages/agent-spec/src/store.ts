import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { validateSpec, type AgentSpec } from "./schema";

export interface SpecVersion {
  version: number;
  spec: AgentSpec;
  createdAt: string;
  note?: string;
}

export interface AgentSpecRecord {
  id: string;
  latest: AgentSpec;
  versions: SpecVersion[];
}

export interface AgentSummary {
  id: string;
  name: string;
  latestVersion: number;
  updatedAt: string;
}

/**
 * Specs keep every version: the roadmap asks for version history, and a user who rolls an agent back
 * should not lose the prompt that produced the version they preferred.
 */
export interface AgentSpecStore {
  create(spec: AgentSpec, note?: string): Promise<{ id: string; version: number }>;
  update(id: string, spec: AgentSpec, note?: string): Promise<{ version: number }>;
  getLatest(id: string): Promise<AgentSpecRecord | undefined>;
  getVersion(id: string, version: number): Promise<SpecVersion | undefined>;
  list(): Promise<AgentSummary[]>;
}

/** Thrown when a spec fails validation on the way into the store. */
export class InvalidSpecError extends Error {
  constructor(readonly errors: string[]) {
    super(`spec failed validation:\n${errors.map((error) => `  ${error}`).join("\n")}`);
    this.name = "InvalidSpecError";
  }
}

interface StoredVersions {
  versions: SpecVersion[];
}

/**
 * JSON-file store: one file per agent, the whole versions array inside it. Enough for Phase 1, where
 * a database would only slow the loop down, and swappable for one behind {@link AgentSpecStore}.
 */
export class FileAgentSpecStore implements AgentSpecStore {
  constructor(private readonly root: string = join(process.cwd(), "data/agents")) {}

  async create(spec: AgentSpec, note?: string): Promise<{ id: string; version: number }> {
    const validated = this.validate(spec);
    const id = `agt_${randomId()}`;
    const version = 1;
    await this.write(id, {
      versions: [{ version, spec: validated, createdAt: new Date().toISOString(), ...(note ? { note } : {}) }],
    });
    return { id, version };
  }

  async update(id: string, spec: AgentSpec, note?: string): Promise<{ version: number }> {
    const validated = this.validate(spec);
    const record = await this.read(id);
    if (!record) throw new Error(`unknown agent ${id}`);
    const version = record.versions.length + 1;
    record.versions.push({
      version,
      spec: validated,
      createdAt: new Date().toISOString(),
      ...(note ? { note } : {}),
    });
    await this.write(id, record);
    return { version };
  }

  async getLatest(id: string): Promise<AgentSpecRecord | undefined> {
    const record = await this.read(id);
    const latest = record?.versions.at(-1);
    if (!record || !latest) return undefined;
    return { id, latest: latest.spec, versions: record.versions };
  }

  async getVersion(id: string, version: number): Promise<SpecVersion | undefined> {
    const record = await this.read(id);
    return record?.versions.find((entry) => entry.version === version);
  }

  async list(): Promise<AgentSummary[]> {
    const files = await readdir(this.root).catch(() => [] as string[]);
    const summaries: AgentSummary[] = [];
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const id = file.slice(0, -".json".length);
      const record = await this.read(id);
      const latest = record?.versions.at(-1);
      if (!latest) continue;
      summaries.push({
        id,
        name: latest.spec.name,
        latestVersion: latest.version,
        updatedAt: latest.createdAt,
      });
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  private validate(spec: AgentSpec): AgentSpec {
    const result = validateSpec(spec);
    if (!result.ok) throw new InvalidSpecError(result.errors);
    return result.spec;
  }

  private async read(id: string): Promise<StoredVersions | undefined> {
    try {
      return JSON.parse(await readFile(this.path(id), "utf8")) as StoredVersions;
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return undefined;
      throw error;
    }
  }

  /** Write to a temporary file and rename, so a crash cannot leave a half-written agent. */
  private async write(id: string, record: StoredVersions): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const target = this.path(id);
    await writeFile(`${target}.tmp`, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    await rename(`${target}.tmp`, target);
  }

  private path(id: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`unsafe agent id ${id}`);
    return join(this.root, `${id}.json`);
  }
}

function randomId(): string {
  return Math.random().toString(36).slice(2, 10);
}

