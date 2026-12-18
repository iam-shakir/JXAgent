import { readJsonObject, stringField } from "../../../../lib/forge/body";
import { forgeRegistry } from "../../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

/** Approves or rejects a pending call, which resumes or skips the run waiting on it. */
export async function POST(
  request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { id } = await context.params;
  const body = await readJsonObject(request);
  if (body === undefined) return Response.json({ error: "expected a JSON body" }, { status: 400 });
  const decision = stringField(body, "decision");
  if (decision !== "approved" && decision !== "rejected") {
    return Response.json({ error: 'decision must be "approved" or "rejected"' }, { status: 400 });
  }
  const decidedBy = stringField(body, "decidedBy");
  const note = stringField(body, "note");
  const accepted = registry.decideApproval(id, decision, {
    ...(decidedBy !== "" ? { decidedBy } : { decidedBy: "the user" }),
    ...(note !== "" ? { note } : {}),
  });
  if (!accepted) {
    return Response.json({ error: `no pending approval ${id}` }, { status: 404 });
  }
  return Response.json({ ok: true, requestId: id, decision });
}
