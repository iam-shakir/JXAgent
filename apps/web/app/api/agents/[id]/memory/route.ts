import { forgeRegistry } from "../../../../../lib/forge/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Context {
  params: Promise<{ id: string }>;
}

/** What the agent remembers, newest first. */
export async function GET(
  _request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { id } = await context.params;
  return Response.json({ entries: await registry.listMemory(id) });
}

/** Deletes one memory entry: `?entryId=mem_...`. */
export async function DELETE(
  request: Request,
  context: Context,
): Promise<Response> {
  const registry = forgeRegistry();
  const { id } = await context.params;
  const entryId = new URL(request.url).searchParams.get("entryId") ?? "";
  if (entryId === "") return Response.json({ error: "entryId is required" }, { status: 400 });
  const removed = await registry.removeMemory(id, entryId);
  if (!removed) return Response.json({ error: `no entry ${entryId}` }, { status: 404 });
  return Response.json({ removed: true, entryId });
}
