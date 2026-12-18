import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Counters for one agent on one UTC day. */
export interface UsageSnapshot {
  agentId: string;
  day: string;
  steps: number;
  spendUsd: number;
}

export interface UsageDelta {
  steps?: number;
  spendUsd?: number;
}

/**
 * The counter store. Small on purpose: the runtime enforces limits by adding to it and reading it
 * back, so putting a database behind this interface cannot change what "over the cap" means.
 */
export interface UsageStore {
  read(agentId: string, day: string): Promise<UsageSnapshot>;
  add(agentId: string, day: string, delta: UsageDelta): Promise<UsageSnapshot>;
}

/** The UTC day key, `YYYY-MM-DD`. The daily spend cap resets when this changes. */
export function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function emptyUsage(agentId: string, day: string): UsageSnapshot {
  return { agentId, day, steps: 0, spendUsd: 0 };
}

/** Money is rounded to micro-dollars so repeated adds cannot drift into a false limit hit. */
export function addUsage(current: UsageSnapshot, delta: UsageDelta): UsageSnapshot {
  const steps = current.steps + Math.max(0, Math.trunc(delta.steps ?? 0));
  const spent = current.spendUsd + Math.max(0, delta.spendUsd ?? 0);
  return {
    agentId: current.agentId,
    day: current.day,
    steps,
    spendUsd: Math.round(spent * 1e6) / 1e6,
  };
}

/** Default store: lives for the process. One server process, replaced by a shared store later. */
export class InMemoryUsageStore implements UsageStore {
  private readonly counters = new Map<string, UsageSnapshot>();

  async read(agentId: string, day: string): Promise<UsageSnapshot> {
    return this.counters.get(key(agentId, day)) ?? emptyUsage(agentId, day);
  }

  async add(agentId: string, day: string, delta: UsageDelta): Promise<UsageSnapshot> {
    const next = addUsage(await this.read(agentId, day), delta);
    this.counters.set(key(agentId, day), next);
    return next;
  }
}

/**
 * One JSON file per UTC day, holding every agent's counters for that day. A restart therefore does
 * not hand an agent a fresh daily budget, which is the property the counter exists for.
 */
export class FileUsageStore implements UsageStore {
  constructor(private readonly root: string = join(process.cwd(), "data/agent-usage")) {}

  async read(agentId: string, day: string): Promise<UsageSnapshot> {
    const file = await this.readDay(day);
    return file[agentId] ?? emptyUsage(agentId, day);
  }

  async add(agentId: string, day: string, delta: UsageDelta): Promise<UsageSnapshot> {
    const file = await this.readDay(day);
    const next = addUsage(file[agentId] ?? emptyUsage(agentId, day), delta);
    file[agentId] = next;
    await mkdir(this.root, { recursive: true });
    const target = this.path(day);
    await writeFile(`${target}.tmp`, `${JSON.stringify(file, null, 2)}\n`, "utf8");
    await rename(`${target}.tmp`, target);
    return next;
  }

  private async readDay(day: string): Promise<Record<string, UsageSnapshot>> {
    try {
      return JSON.parse(await readFile(this.path(day), "utf8")) as Record<string, UsageSnapshot>;
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return {};
      throw error;
    }
  }

  private path(day: string): string {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error(`unsafe usage day key ${day}`);
    return join(this.root, `${day}.json`);
  }
}

function key(agentId: string, day: string): string {
  return `${agentId}\u0000${day}`;
}
