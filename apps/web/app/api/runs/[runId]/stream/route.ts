import { sseResponse } from "../../../../../lib/forge/sse";
import { forgeRegistry } from "../../../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ runId: string }>;
}

/**
 * The run's event log as a live stream: everything after `?from=` is replayed first, then each new
 * event arrives as it is published. The stream ends with the run's `finished` event.
 */
export async function GET(
  request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { runId } = await context.params;
  const from = Number(new URL(request.url).searchParams.get("from") ?? "0");
  const fromSeq = Number.isFinite(from) ? from : 0;
  const record = registry.run(runId);
  if (record === undefined) return Response.json({ error: `unknown run ${runId}` }, { status: 404 });

  return sseResponse(request, (session) => {
    const unsubscribe = registry.subscribe(runId, fromSeq, (event) => {
      session.send({ type: "event", event });
      if (event.type === "finished") session.close();
    });
    if (unsubscribe === undefined) {
      session.send({ type: "error", message: `unknown run ${runId}` });
      session.close();
      return;
    }
    session.onClose(unsubscribe);
    if (registry.run(runId)?.status === "finished") session.close();
  });
}
