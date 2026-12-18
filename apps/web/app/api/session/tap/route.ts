import { NextResponse } from "next/server";

import { devices } from "@/lib/devices";

export const runtime = "nodejs";

/** Taps through the run.cloud SDK, so the panel can drive the device before RemoteControl ships. */
export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json().catch(() => ({}))) as { id?: string; x?: number; y?: number };
  if (!body.id || typeof body.x !== "number" || typeof body.y !== "number") {
    return NextResponse.json({ error: "id, x and y are required" }, { status: 400 });
  }
  try {
    await devices().tap(body.id, { x: body.x, y: body.y });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : String(error) },
      { status: 502 },
    );
  }
}

