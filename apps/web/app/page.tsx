"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { getJson, type AgentSummaryView } from "../lib/forge/client";
import { button, card, muted, page, row, small } from "../lib/forge/ui";

export default function HomePage() {
  const [agents, setAgents] = useState<AgentSummaryView[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getJson<{ agents: AgentSummaryView[] }>("/api/agents");
      setAgents(data.agents);
      setError("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <main style={page}>
      <section style={card}>
        <h1 style={{ marginTop: 0, marginBottom: 6 }}>Forge</h1>
        <p style={{ ...muted, marginTop: 0 }}>
          Describe an agent in plain English and use it: build it, chat with it, approve what it wants
          to write or spend, and read the trace of every model and tool call.
        </p>
        <div style={row}>
          <Link href="/create" style={{ ...button, background: "#2563eb", borderColor: "#2563eb", textDecoration: "none" }}>
            Create agent
          </Link>
          <button type="button" style={button} onClick={() => void load()} disabled={loading}>
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </section>

      {error !== "" ? (
        <section style={{ ...card, borderColor: "#7f1d1d" }}>
          <strong>Could not load agents</strong>
          <p style={{ ...muted, marginBottom: 0 }}>{error}</p>
        </section>
      ) : null}

      <section style={card}>
        <h2 style={{ marginTop: 0 }}>Your agents ({agents.length})</h2>
        {agents.length === 0 ? (
          <p style={muted}>
            No agents yet. Create one from an idea — it takes one sentence.
          </p>
        ) : (
          <ul style={{ listStyle: "none", padding: 0, display: "grid", gap: 12, margin: 0 }}>
            {agents.map((agent) => (
              <li
                key={agent.id}
                style={{ border: "1px solid #1e293b", borderRadius: 8, padding: 12, display: "grid", gap: 8 }}
              >
                <div>
                  <strong>{agent.name}</strong>{" "}
                  <span style={{ ...muted, ...small }}>
                    version {agent.latestVersion} · {agent.id}
                  </span>
                </div>
                <div style={row}>
                  <Link href={`/chat?agent=${agent.id}`} style={{ ...button, textDecoration: "none" }}>
                    Chat
                  </Link>
                  <Link href={`/approvals?agent=${agent.id}`} style={{ ...button, textDecoration: "none" }}>
                    Approvals
                  </Link>
                  <Link href={`/trace?agent=${agent.id}`} style={{ ...button, textDecoration: "none" }}>
                    Trace
                  </Link>
                  <Link href={`/settings?agent=${agent.id}`} style={{ ...button, textDecoration: "none" }}>
                    Settings
                  </Link>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section style={card}>
        <h2 style={{ marginTop: 0 }}>Device preview</h2>
        <p style={{ ...muted, marginTop: 0 }}>
          The Phase 0 live-view harness is still here, from the top navigation or at{" "}
          <Link href="/device" style={{ color: "#93c5fd" }}>
            /device
          </Link>
          .
        </p>
      </section>
    </main>
  );
}
