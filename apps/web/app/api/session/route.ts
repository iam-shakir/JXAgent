import type { DevicePlatform } from "@forge/devices";
import { NextResponse } from "next/server";

import { devices } from "@/lib/devices";

export const runtime = "nodejs";

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function POST(request: Request): Promise<NextResponse> {
  const body = (await request.json().catch(() => ({}))) as { platform?: DevicePlatform };
  const platform: DevicePlatform = body.platform === "ios" ? "ios" : "android";
  try {
    const session = await devices().startDevice({
      platform,
      inactivityTimeout: "2m",
      hardTimeout: "15m",
    });
    // Only the signed viewer URL goes to the browser, and it is a bearer secret: never log it.
    return NextResponse.json({
      id: session.id,
      platform,
      viewerUrl: session.viewerUrl ?? null,
      expiresAt: session.expiresAt ?? null,
    });
  } catch (error) {
    return NextResponse.json({ error: describe(error) }, { status: 502 });
  }
}

export async function DELETE(request: Request): Promise<NextResponse> {
  const id = new URL(request.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
  try {
    await devices().stop(id);
    return NextResponse.json({ released: id });
  } catch (error) {
    return NextResponse.json({ error: describe(error) }, { status: 502 });
  }
}

