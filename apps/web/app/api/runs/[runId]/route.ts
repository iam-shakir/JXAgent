import { forgeRegistry } from "../../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ runId: string }>;
}

/** One run: its event log, and the outcome once it has one. */
export async function GET(
  _request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { runId } = await context.params;
  const record = registry.run(runId);
  if (record === undefined) return Response.json({ error: `unknown run ${runId}` }, { status: 404 });
  const result = record.result;
  return Response.json({
    run: {
      runId: record.runId,
      agentId: record.agentId,
      goal: record.goal,
      status: record.status,
      startedAt: record.startedAt,
      events: record.events,
      ...(record.error !== undefined ? { error: record.error } : {}),
      ...(result !== undefined
        ? {
            result: {
              status: result.status,
              answer: result.answer,
              steps: result.steps,
              spendUsd: result.spendUsd,
              daySteps: result.daySteps,
              daySpendUsd: result.daySpendUsd,
              stop: result.stop,
            },
          }
        : {}),
    },
  });
}
