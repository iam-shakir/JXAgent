import { join } from "node:path";

/**
 * Where the app keeps agents, usage counters, memory and agent workspaces. Read from
 * `FORGE_DATA_DIR` when it is set, so a test or a deployment can point somewhere of its own.
 */
export function forgeDataDir(): string {
  const configured = process.env.FORGE_DATA_DIR;
  return configured !== undefined && configured !== "" ? configured : join(process.cwd(), "data");
}
