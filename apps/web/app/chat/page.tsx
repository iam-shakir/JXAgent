"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  agentFromLocation,
  asArray,
  asString,
  getJson,
  isRecord,
  pretty,
  sendJson,
  type AgentDetailView,
  type AgentSummaryView,
  type RunEventView,
} from "../../lib/forge/client";
import { badge, button, card, codeBlock, dangerButton, input, muted, page, row, small } from "../../lib/forge/ui";

interface RunView {
  runId: string;
  events: RunEventView[];
}

export default function ChatPage() {
  const [agents, setAgents] = useState<AgentSummaryView[]>([]);
  const [agentId, setAgentId] = useState("");
  const [detail, setDetail] = useState<AgentDetailView | null>(null);
  const [message, setMessage] = useState("");
  const [runs, setRuns] = useState<RunView[]>([]);
  const [decided, setDecided] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sources = useRef<EventSource[]>([]);

  useEffect(() => {
    const fromUrl = agentFromLocation();
    void getJson<{ agents: AgentSummaryView[] }>("/api/agents")
      .then((data) => {
        setAgents(data.agents);
        const preferred = data.agents.find((agent) => agent.id === fromUrl);
        setAgentId(preferred?.id ?? data.agents[0]?.id ?? "");
      })
      .catch((problem: unknown) => setError(problem instanceof Error ? problem.message : String(problem)));
  }, []);

  useEffect(() => {
    if (agentId === "") {
      setDetail(null);
      return;
    }
    void getJson<{ agent: AgentDetailView }>(`/api/agents/${agentId}`)
      .then((data) => setDetail(data.agent))
      .catch(() => setDetail(null));
    setRuns([]);
    setDecided({});
  }, [agentId]);

  useEffect(() => {
    const open = sources.current;
    return () => {
      for (const source of open) source.close();
    };
  }, []);

  const appendEvent = useCallback((runId: string, event: RunEventView) => {
    setRuns((previous) =>
      previous.map((run) => (run.runId === runId ? { ...run, events: [...run.events, event] } : run)),
    );
  }, []);

  async function send() {
    if (agentId === "" || message.trim() === "") return;
    setBusy(true);
    setError("");
    try {
      const { runId } = await sendJson<{ runId: string }>(`/api/agents/${agentId}/runs`, "POST", {
        message,
      });
      setRuns((previous) => [...previous, { runId, events: [] }]);
      setMessage("");
      const source = new EventSource(`/api/runs/${runId}/stream`);
      sources.current.push(source);
      source.onmessage = (frame: MessageEvent<string>) => {
        let raw: unknown;
        try {
          raw = JSON.parse(frame.data);
        } catch {
          return;
        }
        if (!isRecord(raw) || asString(raw.type) !== "event" || !isRecord(raw.event)) return;
        const event = raw.event as RunEventView;
        appendEvent(runId, event);
        if (asString(event.type) === "finished") source.close();
      };
      source.onerror = () => source.close();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  }

  async function decide(requestId: string, decision: "approved" | "rejected") {
    setError("");
    try {
      await sendJson(`/api/approvals/${requestId}`, "POST", { decision });
      setDecided((previous) => ({ ...previous, [requestId]: decision }));
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  function renderEvent(event: RunEventView, index: number) {
    const key = `${index}-${event.seq}`;
    switch (event.type) {
      case "model_call": {
        const response = isRecord(event.response) ? event.response : {};
        const text = asString(response.text);
        return (
          <div key={key} style={{ display: "grid", gap: 4 }}>
            {asString(event.error) !== "" ? (
              <p style={{ margin: 0, color: "#fca5a5" }}>model call failed: {asString(event.error)}</p>
            ) : null}
            {text !== "" ? (
              <div style={{ ...card, background: "#111c33" }}>
                <strong style={{ ...small, ...muted }}>agent</strong>
                <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>{text}</p>
              </div>
            ) : null}
            <span style={{ ...muted, ...small }}>
              model call step {event.step} · {asString(event.model)} · offered{" "}
              {asArray(event.tools)
                .filter(isRecord)
                .map((tool) => asString(tool.name))
                .join(", ") || "none"}{" "}
              · {asString(event.durationMs)}ms · reason: {asString(event.reason)}
            </span>
          </div>
        );
      }
      case "tool_call":
        return (
          <div key={key} style={{ ...card, borderColor: "#334155" }}>
            <strong>
              {asString(event.tool)}{" "}
              <span style={badge}>
                {event.refused === true ? "refused" : event.approvalRequired === true ? "needs approval" : "read"}
              </span>
            </strong>
            <p style={{ ...muted, ...small, margin: "4px 0" }}>reason: {asString(event.reason)}</p>
            <pre style={codeBlock}>{pretty(event.input)}</pre>
          </div>
        );
      case "tool_result":
        return (
          <details key={key} style={{ ...card, borderColor: event.ok === true ? "#334155" : "#7f1d1d" }}>
            <summary>
              {asString(event.tool)} {event.ok === true ? "result" : "failed"}
              {event.injectionSuspect === true ? " · flagged as possible instructions" : ""}
            </summary>
            <pre style={codeBlock}>{event.ok === true ? pretty(event.output) : asString(event.error)}</pre>
            <p style={{ ...muted, ...small, margin: 0 }}>
              provenance: {pretty(event.provenance)} · {asString(event.durationMs)}ms
              {event.spendUsd !== undefined ? ` · $${asString(event.spendUsd)}` : ""}
            </p>
          </details>
        );
      case "approval_required": {
        const requestId = asString(event.requestId);
        const choice = decided[requestId];
        return (
          <div key={key} style={{ ...card, borderColor: "#f59e0b" }}>
            <strong>Approval needed: {asString(event.tool)}</strong>{" "}
            <span style={badge}>{asString(event.level)}</span>
            <p style={{ ...muted, ...small, margin: "4px 0" }}>reason: {asString(event.reason)}</p>
            <pre style={codeBlock}>{pretty(event.input)}</pre>
            {choice === undefined ? (
              <div style={row}>
                <button type="button" style={button} onClick={() => void decide(requestId, "approved")}>
                  Approve
                </button>
                <button type="button" style={dangerButton} onClick={() => void decide(requestId, "rejected")}>
                  Reject
                </button>
                <span style={{ ...muted, ...small }}>expires {asString(event.expiresAt)}</span>
              </div>
            ) : (
              <span style={{ ...muted, ...small }}>you {choice} this call</span>
            )}
          </div>
        );
      }
      case "approval_resolved":
        return (
          <p key={key} style={{ ...muted, ...small, margin: 0 }}>
            approval {asString(event.decision)} for {asString(event.tool)}
            {asString(event.decidedBy) !== "" ? ` by ${asString(event.decidedBy)}` : ""} after{" "}
            {asString(event.waitedMs)}ms
          </p>
        );
      case "limit_hit":
        return (
          <p key={key} style={{ margin: 0, color: "#fbbf24" }}>
            limit {asString(event.limit)}: {asString(event.detail)}
          </p>
        );
      case "finished":
        return (
          <div key={key} style={{ display: "grid", gap: 4 }}>
            {asString(event.answer) !== "" ? (
              <div style={{ ...card, background: "#0f2a1e", borderColor: "#15803d" }}>
                <strong style={{ ...small, ...muted }}>agent</strong>
                <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>{asString(event.answer)}</p>
              </div>
            ) : null}
            <span style={{ ...muted, ...small }}>
              run {asString(event.status)} · {asString(event.steps)} step(s) · ${asString(event.spendUsd)} ·{" "}
              {asString(event.detail)}
            </span>
          </div>
        );
      default:
        return null;
    }
  }

  const waiting = runs.some((run) =>
    run.events.some((event) => {
      if (event.type !== "approval_required") return false;
      const requestId = asString(event.requestId);
      const resolved = run.events.some(
        (candidate) => candidate.type === "approval_resolved" && asString(candidate.requestId) === requestId,
      );
      return !resolved;
    }),
  );

  return (
    <main style={page}>
      <section style={card}>
        <h1 style={{ marginTop: 0 }}>Chat</h1>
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
          {detail !== null ? (
            <span style={{ ...muted, ...small }}>
              {detail.spec.purpose} · tools:{" "}
              {detail.spec.tools.map((grant) => `${grant.tool} (${grant.level})`).join(", ")} · model:{" "}
              {process.env.NEXT_PUBLIC_FORGE_MODEL ?? "stub-agent (no key configured)"}
            </span>
          ) : null}
        </div>
        {waiting ? (
          <p style={{ color: "#fbbf24", marginBottom: 0 }}>
            This run is waiting on an approval — answer it here or on the Approvals page.
          </p>
        ) : null}
      </section>

      {error !== "" ? (
        <section style={{ ...card, borderColor: "#7f1d1d" }}>
          <strong>Something went wrong</strong>
          <p style={{ ...muted, marginBottom: 0 }}>{error}</p>
        </section>
      ) : null}

      <section style={{ ...card, display: "grid", gap: 14 }}>
        <h2 style={{ margin: 0 }}>Conversation</h2>
        {runs.length === 0 ? (
          <p style={{ ...muted, margin: 0 }}>
            Nothing yet. Ask for something that needs a tool, for example “save a note about today’s
            plan” or “search the web for solar panel prices”.
          </p>
        ) : (
          runs.map((run) => (
            <div key={run.runId} style={{ display: "grid", gap: 10, borderTop: "1px solid #1e293b", paddingTop: 10 }}>
              <span style={{ ...muted, ...small }}>run {run.runId}</span>
              {run.events.map((event, index) => renderEvent(event, index))}
            </div>
          ))
        )}
      </section>

      <section style={card}>
        <label style={{ display: "grid", gap: 8 }}>
          <span style={{ ...muted, ...small }}>message</span>
          <textarea
            style={{ ...input, minHeight: 70 }}
            value={message}
            placeholder="Save a note about the reading list and search the web for the author's latest book"
            onChange={(event) => setMessage(event.target.value)}
          />
        </label>
        <div style={{ ...row, marginTop: 12 }}>
          <button
            type="button"
            style={{ ...button, background: "#2563eb", borderColor: "#2563eb" }}
            disabled={busy || agentId === "" || message.trim() === ""}
            onClick={() => void send()}
          >
            {busy ? "Sending..." : "Send"}
          </button>
        </div>
      </section>
    </main>
  );
}
