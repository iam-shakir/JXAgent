"use client";

import { useCallback, useEffect, useState } from "react";

import {
  agentFromLocation,
  asString,
  getJson,
  pretty,
  type AgentSummaryView,
  type RunSummaryView,
} from "../../lib/forge/client";
import { badge, card, codeBlock, input, muted, page, row, small } from "../../lib/forge/ui";

interface TraceRowView {
  runId: string;
  seq: number;
  at: string;
  step?: number;
  kind: string;
  title: string;
  reason?: string;
  durationMs?: number;
  detail: Record<string, unknown>;
}

export default function TracePage() {
  const [agents, setAgents] = useState<AgentSummaryView[]>([]);
  const [agentId, setAgentId] = useState("");
  const [rows, setRows] = useState<TraceRowView[]>([]);
  const [runs, setRuns] = useState<RunSummaryView[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    const fromUrl = agentFromLocation();
    void getJson<{ agents: AgentSummaryView[] }>("/api/agents")
      .then((data) => {
        setAgents(data.agents);
        setAgentId(data.agents.find((agent) => agent.id === fromUrl)?.id ?? data.agents[0]?.id ?? "");
      })
      .catch((problem: unknown) =>
        setError(problem instanceof Error ? problem.message : String(problem)),
      );
  }, []);

  const load = useCallback(async () => {
    if (agentId === "") return;
    try {
      const data = await getJson<{ runs: RunSummaryView[]; entries: TraceRowView[] }>(
        `/api/agents/${agentId}/trace`,
      );
      setRows(data.entries);
      setRuns(data.runs);
      setError("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }, [agentId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 2000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <main style={page}>
      <section style={card}>
        <h1 style={{ marginTop: 0, marginBottom: 6 }}>Activity trace</h1>
        <p style={{ ...muted, marginTop: 0 }}>
          Every model call and tool call of this session, with the inputs, the output and the recorded
          reason. Refreshes every two seconds.
        </p>
        <div style={row}>
          <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <span style={{ ...muted, ...small }}>agent</span>
            <select
              style={{ ...input, width: "auto" }}
              value={agentId}
              onChange={(event) => setAgentId(event.target.value)}
            >
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name} ({agent.id})
                </option>
              ))}
            </select>
          </label>
          <span style={{ ...muted, ...small }}>
            {runs.length} run(s) in this process · {rows.length} event(s)
          </span>
        </div>
      </section>

      {error !== "" ? (
        <section style={{ ...card, borderColor: "#7f1d1d" }}>
          <strong>Something went wrong</strong>
          <p style={{ ...muted, marginBottom: 0 }}>{error}</p>
        </section>
      ) : null}

      <section style={card}>
        {rows.length === 0 ? (
          <p style={{ ...muted, margin: 0 }}>
            No trace yet. Runs are held in this server process, so a restart clears the trace.
          </p>
        ) : (
          <div style={{ display: "grid", gap: 10 }}>
            {rows.map((row) => (
              <details
                key={`${row.runId}-${row.seq}`}
                style={{ borderTop: "1px solid #1e293b", paddingTop: 8 }}
              >
                <summary style={{ cursor: "pointer" }}>
                  <span style={badge}>{row.kind}</span> <strong>{row.title}</strong>{" "}
                  <span style={{ ...muted, ...small }}>
                    step {row.step ?? "-"} · {row.at}
                    {row.durationMs !== undefined ? ` · ${row.durationMs}ms` : ""} · {row.runId}
                  </span>
                </summary>
                {row.reason !== undefined && row.reason !== "" ? (
                  <p style={{ ...muted, ...small, margin: "6px 0" }}>reason: {row.reason}</p>
                ) : null}
                <pre style={codeBlock}>{pretty(row.detail)}</pre>
              </details>
            ))}
          </div>
        )}
      </section>

      {runs.length > 0 ? (
        <section style={card}>
          <h2 style={{ marginTop: 0 }}>Runs</h2>
          <table style={{ width: "100%", borderCollapse: "collapse", ...small }}>
            <thead>
              <tr style={{ textAlign: "left", color: "#94a3b8" }}>
                <th style={{ padding: "4px 8px" }}>run</th>
                <th style={{ padding: "4px 8px" }}>goal</th>
                <th style={{ padding: "4px 8px" }}>status</th>
                <th style={{ padding: "4px 8px" }}>steps</th>
                <th style={{ padding: "4px 8px" }}>spend</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.runId} style={{ borderTop: "1px solid #1e293b" }}>
                  <td style={{ padding: "4px 8px" }}>{run.runId}</td>
                  <td style={{ padding: "4px 8px" }}>{run.goal}</td>
                  <td style={{ padding: "4px 8px" }}>{run.outcome ?? run.status}</td>
                  <td style={{ padding: "4px 8px" }}>{run.steps}</td>
                  <td style={{ padding: "4px 8px" }}>${run.spendUsd.toFixed(4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {runs.some((run) => asString(run.error) !== "") ? (
            <p style={{ color: "#fca5a5", marginBottom: 0 }}>
              {runs
                .map((run) => asString(run.error))
                .filter((text) => text !== "")
                .join("; ")}
            </p>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}
