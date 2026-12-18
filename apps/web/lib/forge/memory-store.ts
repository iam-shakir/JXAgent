import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** One remembered thing for one agent. */
export interface MemoryEntry {
  id: string;
  text: string;
  createdAt: string;
  /** What wrote it, for example a run id. */
  source: string;
}

export interface MemoryStore {
  list(agentId: string): Promise<MemoryEntry[]>;
  add(agentId: string, entry: { text: string; source: string }, maxEntries: number): Promise<MemoryEntry>;
  remove(agentId: string, entryId: string): Promise<boolean>;
}

interface StoredMemory {
  entries: MemoryEntry[];
}

/**
 * One JSON file per agent, holding its memory entries newest last. The spec's memory settings decide
 * whether anything is written at all and how many entries are kept.
 */
export class FileMemoryStore implements MemoryStore {
  constructor(private readonly root: string) {}

  async list(agentId: string): Promise<MemoryEntry[]> {
    const stored = await this.read(agentId);
    return [...stored.entries].reverse();
  }

  async add(
    agentId: string,
    entry: { text: string; source: string },
    maxEntries: number,
  ): Promise<MemoryEntry> {
    const stored = await this.read(agentId);
    const created: MemoryEntry = {
      id: `mem_${Math.random().toString(36).slice(2, 10)}`,
      text: entry.text,
      createdAt: new Date().toISOString(),
      source: entry.source,
    };
    stored.entries.push(created);
    const limit = Math.max(0, Math.trunc(maxEntries));
    if (stored.entries.length > limit) {
      stored.entries = stored.entries.slice(stored.entries.length - limit);
    }
    await this.write(agentId, stored);
    return created;
  }

  async remove(agentId: string, entryId: string): Promise<boolean> {
    const stored = await this.read(agentId);
    const kept = stored.entries.filter((entry) => entry.id !== entryId);
    if (kept.length === stored.entries.length) return false;
    await this.write(agentId, { entries: kept });
    return true;
  }

  private async read(agentId: string): Promise<StoredMemory> {
    try {
      const parsed = JSON.parse(await readFile(this.path(agentId), "utf8")) as StoredMemory;
      return Array.isArray(parsed.entries) ? parsed : { entries: [] };
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return { entries: [] };
      throw error;
    }
  }

  private async write(agentId: string, stored: StoredMemory): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const target = this.path(agentId);
    await writeFile(`${target}.tmp`, `${JSON.stringify(stored, null, 2)}\n`, "utf8");
    await rename(`${target}.tmp`, target);
  }

  private path(agentId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(agentId)) throw new Error(`unsafe agent id ${agentId}`);
    return join(this.root, `${agentId}.json`);
  }
}
