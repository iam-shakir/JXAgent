import { forgeRegistry } from "../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The agents this server knows about, newest first. */
export async function GET(_request: Request): Promise<Response> {
  const registry = forgeRegistry();
  return Response.json({ agents: await registry.listAgents() });
}
