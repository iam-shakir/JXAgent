"use client";

import { useState } from "react";

/**
 * The live device panel.
 *
 * run.cloud documents a React `RemoteControl` in `@run-cloud/ui`, but that package is not published
 * yet — its only version is a placeholder with no code (OQ-3) — so Phase 0 embeds the signed session
 * URL in an iframe, which is what the component wraps. Swap in `RemoteControl` when it ships.
 *
 * The signed `url` is a bearer secret scoped to one session: never log it, never send it to
 * analytics, never put it in a page URL.
 */
export default function SimulatorPanel({ url, sessionId }: { url: string; sessionId: string }) {
  const [notice, setNotice] = useState("Tap drives the device through the run.cloud SDK.");
  const [busy, setBusy] = useState(false);

  async function tapCenter(): Promise<void> {
    setBusy(true);
    try {
      const response = await fetch("/api/session/tap", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: sessionId, x: 0.5, y: 0.5 }),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`);
      setNotice("Tap sent.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section style={{ display: "grid", gap: 12 }}>
      <iframe
        src={url}
        title="Forge device preview"
        allow="fullscreen; clipboard-read; clipboard-write"
        style={{
          width: "100%",
          maxWidth: 430,
          height: "min(80vh, 844px)",
          border: 0,
          borderRadius: 24,
          background: "#0f172a",
        }}
      />
      <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
        <button type="button" onClick={tapCenter} disabled={busy}>
          Tap center
        </button>
        <span aria-live="polite" style={{ color: "#94a3b8" }}>
          {notice}
        </span>
      </div>
    </section>
  );
}

