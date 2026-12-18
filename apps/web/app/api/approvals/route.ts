import { forgeRegistry } from "../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The pending write/spend queue, plus what has already been decided. */
export async function GET(_request: Request): Promise<Response> {
  const registry = forgeRegistry();
  const snapshot = registry.approvalsSnapshot();
  return Response.json({ pending: snapshot.pending, recent: snapshot.recent });
}
