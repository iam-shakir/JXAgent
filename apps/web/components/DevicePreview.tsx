"use client";

import { useCallback, useEffect, useState } from "react";

import SimulatorPanel from "./SimulatorPanel";

type Platform = "android" | "ios";

interface Session {
  id: string;
  viewerUrl: string | null;
}

export default function DevicePreview() {
  const [platform, setPlatform] = useState<Platform>("android");
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("No session yet.");

  const start = useCallback(async (target: Platform): Promise<void> => {
    setBusy(true);
    setNotice("Creating session...");
    try {
      const response = await fetch("/api/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ platform: target }),
      });
      const body = (await response.json()) as { id?: string; viewerUrl?: string | null; error?: string };
      if (!response.ok || !body.id) throw new Error(body.error ?? `HTTP ${response.status}`);
      setSession({ id: body.id, viewerUrl: body.viewerUrl ?? null });
      setNotice(`Session ${body.id} ready.`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, []);

  // Deep link straight into a running preview: /?platform=android&auto=1. The builder links
  // here, and it lets a test drive the panel without a click.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("auto") !== "1") return;
    const requested = params.get("platform") === "ios" ? "ios" : "android";
    setPlatform(requested);
    void start(requested);
  }, [start]);

  async function release(): Promise<void> {
    if (!session) return;
    setBusy(true);
    try {
      await fetch(`/api/session?id=${encodeURIComponent(session.id)}`, { method: "DELETE" });
      setNotice(`Session ${session.id} released.`);
      setSession(null);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={{ display: "grid", gap: 16 }}>
      <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
        <label>
          Platform{" "}
          <select
            value={platform}
            onChange={(event) => setPlatform(event.target.value as Platform)}
            style={{ padding: "6px 8px" }}
          >
            <option value="android">Android</option>
            <option value="ios">iOS</option>
          </select>
        </label>
        <button type="button" onClick={() => void start(platform)} disabled={busy} style={{ padding: "6px 12px" }}>
          Start session
        </button>
        <button type="button" onClick={release} disabled={busy || !session} style={{ padding: "6px 12px" }}>
          Release session
        </button>
        <span aria-live="polite" style={{ color: "#94a3b8" }}>
          {notice}
        </span>
      </div>

      {session?.viewerUrl ? (
        <SimulatorPanel url={session.viewerUrl} sessionId={session.id} />
      ) : (
        <p style={{ color: "#94a3b8" }}>
          The emulator or simulator appears here once a session is running. Sessions need
          <code style={{ margin: "0 4px" }}>RUN_CLOUD_API_KEY</code>.
        </p>
      )}
    </section>
  );
}

