import { forgeRegistry } from "../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The real tool catalogue: the names a spec may grant, and the level each one needs. */
export async function GET(_request: Request): Promise<Response> {
  const registry = forgeRegistry();
  return Response.json({ tools: registry.catalogue.tools });
}
