import { readJsonObject, stringField } from "../../../../../lib/forge/body";
import { forgeRegistry, UnknownAgentError } from "../../../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

/** The runs this process has started for the agent, newest first. */
export async function GET(
  _request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { id } = await context.params;
  const runs = registry.runsFor(id).map((record) => registry.runSummary(record));
  return Response.json({ runs });
}

/** Sends one message to the agent. Returns immediately; the run streams from its own route. */
export async function POST(
  request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { id } = await context.params;
  const body = await readJsonObject(request);
  if (body === undefined) return Response.json({ error: "expected a JSON body" }, { status: 400 });
  const message = stringField(body, "message");
  if (message === "") return Response.json({ error: "a message is required" }, { status: 400 });
  try {
    const { runId } = await registry.startRun({ agentId: id, goal: message });
    return Response.json({ runId }, { status: 201 });
  } catch (error) {
    if (error instanceof UnknownAgentError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    throw error;
  }
}
