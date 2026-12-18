import { forgeRegistry } from "../../../../../lib/forge/registry";
import { traceRows } from "../../../../../lib/forge/trace";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

/** Every model call and tool call of every run this process holds for the agent, newest first. */
export async function GET(
  _request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { id } = await context.params;
  const runs = registry.runsFor(id);
  const entries = runs
    .flatMap((record) => traceRows({ runId: record.runId }, record.events))
    .sort((a, b) => `${b.at}:${b.seq}`.localeCompare(`${a.at}:${a.seq}`));
  return Response.json({ runs: runs.map((record) => registry.runSummary(record)), entries });
}
