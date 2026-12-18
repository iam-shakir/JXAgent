"use client";

import { useCallback, useEffect, useState } from "react";

import {
  asString,
  getJson,
  isRecord,
  pretty,
  sendJson,
  type ApprovalListView,
  type ApprovalRequestView,
} from "../../lib/forge/client";
import { badge, button, card, codeBlock, dangerButton, input, muted, page, row, small } from "../../lib/forge/ui";

export default function ApprovalsPage() {
  const [pending, setPending] = useState<ApprovalRequestView[]>([]);
  const [recent, setRecent] = useState<ApprovalListView[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await getJson<{ pending: ApprovalRequestView[]; recent: ApprovalListView[] }>(
        "/api/approvals",
      );
      setPending(data.pending);
      setRecent(data.recent);
      setError("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [load]);

  async function decide(requestId: string, decision: "approved" | "rejected") {
    setError("");
    try {
      const note = notes[requestId];
      await sendJson(`/api/approvals/${requestId}`, "POST", {
        decision,
        ...(note !== undefined && note !== "" ? { note } : {}),
      });
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  return (
    <main style={page}>
      <section style={card}>
        <h1 style={{ marginTop: 0, marginBottom: 6 }}>Approvals</h1>
        <p style={{ ...muted, marginTop: 0 }}>
          Every write or spend call waits here until you decide. Approving resumes the paused run and
          runs the tool; rejecting lets the run continue without it. This page refreshes every two
          seconds.
        </p>
      </section>

      {error !== "" ? (
        <section style={{ ...card, borderColor: "#7f1d1d" }}>
          <strong>Something went wrong</strong>
          <p style={{ ...muted, marginBottom: 0 }}>{error}</p>
        </section>
      ) : null}

      <section style={card}>
        <h2 style={{ marginTop: 0 }}>Pending ({pending.length})</h2>
        {pending.length === 0 ? (
          <p style={{ ...muted, marginBottom: 0 }}>
            Nothing is waiting. Send the agent something that needs a write or a spend and it will
            appear here.
          </p>
        ) : (
          <div style={{ display: "grid", gap: 14 }}>
            {pending.map((request) => (
              <div key={request.id} style={{ ...card, borderColor: "#f59e0b" }}>
                <div style={row}>
                  <strong>{request.tool}</strong>
                  <span style={badge}>{request.level}</span>
                  <span style={{ ...muted, ...small }}>
                    agent {request.agentId} · run {request.runId}
                  </span>
                </div>
                <p style={{ ...muted, ...small, margin: "6px 0" }}>reason: {request.reason}</p>
                <pre style={codeBlock}>{pretty(request.input)}</pre>
                <label style={{ display: "grid", gap: 4, marginTop: 8 }}>
                  <span style={{ ...muted, ...small }}>note (optional, shown to the agent)</span>
                  <input
                    style={input}
                    value={notes[request.id] ?? ""}
                    onChange={(event) =>
                      setNotes((previous) => ({ ...previous, [request.id]: event.target.value }))
                    }
                  />
                </label>
                <div style={{ ...row, marginTop: 10 }}>
                  <button
                    type="button"
                    style={{ ...button, background: "#15803d", borderColor: "#15803d" }}
                    onClick={() => void decide(request.id, "approved")}
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    style={dangerButton}
                    onClick={() => void decide(request.id, "rejected")}
                  >
                    Reject
                  </button>
                  <span style={{ ...muted, ...small }}>expires {request.expiresAt}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section style={card}>
        <h2 style={{ marginTop: 0 }}>Decided ({recent.length})</h2>
        {recent.length === 0 ? (
          <p style={{ ...muted, marginBottom: 0 }}>Nothing decided yet.</p>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", ...small }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#94a3b8" }}>
                <th style={{ padding: "4px 8px" }}>tool</th>
                <th style={{ padding: "4px 8px" }}>decision</th>
                <th style={{ padding: "4px 8px" }}>when</th>
                <th style={{ padding: "4px 8px" }}>note</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((item) => (
                <tr key={item.request.id} style={{ borderTop: "1px solid #1e293b" }}>
                  <td style={{ padding: "4px 8px" }}>{item.request.tool}</td>
                  <td style={{ padding: "4px 8px" }}>{item.resolution?.decision ?? "pending"}</td>
                  <td style={{ padding: "4px 8px" }}>
                    {item.resolution?.at ?? item.request.requestedAt}
                    {item.resolution !== null ? ` (waited ${item.resolution.waitedMs}ms)` : ""}
                  </td>
                  <td style={{ padding: "4px 8px" }}>
                    {item.resolution !== null && isRecord(item.resolution)
                      ? asString(item.resolution.note)
                      : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
