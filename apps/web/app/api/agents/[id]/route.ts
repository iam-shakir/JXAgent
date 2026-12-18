import { readJsonObject } from "../../../../lib/forge/body";
import { forgeRegistry, UnknownAgentError } from "../../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

/** The agent's latest spec and its version history. */
export async function GET(
  _request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { id } = await context.params;
  const record = await registry.specs.getLatest(id);
  if (record === undefined) return Response.json({ error: `unknown agent ${id}` }, { status: 404 });
  return Response.json({
    agent: {
      id: record.id,
      spec: record.latest,
      versions: record.versions.map((version) => ({
        version: version.version,
        createdAt: version.createdAt,
        ...(version.note !== undefined ? { note: version.note } : {}),
      })),
    },
  });
}

/** Settings save: validate, review, then keep the edit as a new version. */
export async function PUT(
  request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { id } = await context.params;
  const body = await readJsonObject(request);
  if (body === undefined || body.spec === undefined) {
    return Response.json({ error: "expected a JSON body with a spec" }, { status: 400 });
  }
  try {
    const result = await registry.updateSpec(id, body.spec);
    if (!result.ok) return Response.json({ errors: result.errors, findings: result.findings }, { status: 400 });
    return Response.json({ version: result.version });
  } catch (error) {
    if (error instanceof UnknownAgentError) {
      return Response.json({ error: error.message }, { status: 404 });
    }
    throw error;
  }
}
