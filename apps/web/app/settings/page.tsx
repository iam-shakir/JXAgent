"use client";

import { useCallback, useEffect, useState } from "react";

import {
  agentFromLocation,
  asString,
  deleteJson,
  getJson,
  isRecord,
  sendJson,
  type AgentDetailView,
  type AgentSpecView,
  type AgentSummaryView,
  type CatalogueToolView,
  type MemoryEntryView,
} from "../../lib/forge/client";
import { badge, button, card, dangerButton, input, label, muted, page, row, small } from "../../lib/forge/ui";

const LEVELS: AgentSpecView["tools"][number]["level"][] = ["read", "write", "spend"];

export default function SettingsPage() {
  const [agents, setAgents] = useState<AgentSummaryView[]>([]);
  const [agentId, setAgentId] = useState("");
  const [detail, setDetail] = useState<AgentDetailView | null>(null);
  const [spec, setSpec] = useState<AgentSpecView | null>(null);
  const [catalogue, setCatalogue] = useState<CatalogueToolView[]>([]);
  const [memory, setMemory] = useState<MemoryEntryView[]>([]);
  const [newTool, setNewTool] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const fromUrl = agentFromLocation();
    void getJson<{ agents: AgentSummaryView[] }>("/api/agents")
      .then((data) => {
        setAgents(data.agents);
        setAgentId(data.agents.find((agent) => agent.id === fromUrl)?.id ?? data.agents[0]?.id ?? "");
      })
      .catch((problem: unknown) => setError(problem instanceof Error ? problem.message : String(problem)));
    void getJson<{ tools: CatalogueToolView[] }>("/api/catalogue")
      .then((data) => setCatalogue(data.tools))
      .catch(() => setCatalogue([]));
  }, []);

  const load = useCallback(async () => {
    if (agentId === "") {
      setDetail(null);
      setSpec(null);
      setMemory([]);
      return;
    }
    try {
      const data = await getJson<{ agent: AgentDetailView }>(`/api/agents/${agentId}`);
      setDetail(data.agent);
      setSpec(data.agent.spec);
      const entries = await getJson<{ entries: MemoryEntryView[] }>(`/api/agents/${agentId}/memory`);
      setMemory(entries.entries);
      setError("");
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }, [agentId]);

  useEffect(() => {
    void load();
  }, [load]);

  function update(patch: Partial<AgentSpecView>) {
    setSpec((previous) => (previous === null ? previous : { ...previous, ...patch }));
  }

  async function save() {
    if (spec === null || agentId === "") return;
    setSaving(true);
    setStatus("");
    setError("");
    try {
      const result = await sendJson<{ version: number }>(`/api/agents/${agentId}`, "PUT", { spec });
      setStatus(`Saved as version ${result.version}`);
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setSaving(false);
    }
  }

  async function removeMemory(entryId: string) {
    setError("");
    try {
      await deleteJson(`/api/agents/${agentId}/memory?entryId=${encodeURIComponent(entryId)}`);
      setStatus(`Deleted memory entry ${entryId}`);
      const entries = await getJson<{ entries: MemoryEntryView[] }>(`/api/agents/${agentId}/memory`);
      setMemory(entries.entries);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    }
  }

  const available = catalogue.filter(
    (tool) => spec === null || !spec.tools.some((grant) => grant.tool === tool.name),
  );

  return (
    <main style={page}>
      <section style={card}>
        <h1 style={{ marginTop: 0, marginBottom: 6 }}>Settings</h1>
        <p style={{ ...muted, marginTop: 0 }}>
          Edit the permissions and limits the runtime enforces, and read or delete what the agent
          remembers. Saving keeps the previous version, so nothing is lost.
        </p>
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <span style={{ ...muted, ...small }}>agent</span>
          <select
            style={{ ...input, width: "auto" }}
            value={agentId}
            onChange={(event) => {
              setAgentId(event.target.value);
              setStatus("");
            }}
          >
            {agents.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name} ({agent.id})
              </option>
            ))}
          </select>
        </label>
        {status !== "" ? <p style={{ color: "#4ade80", marginBottom: 0 }}>{status}</p> : null}
        {error !== "" ? <p style={{ color: "#fca5a5", marginBottom: 0, whiteSpace: "pre-wrap" }}>{error}</p> : null}
      </section>

      {spec === null ? (
        <section style={card}>
          <p style={{ ...muted, margin: 0 }}>No agent selected. Create one first.</p>
        </section>
      ) : (
        <>
          <section style={card}>
            <h2 style={{ marginTop: 0 }}>The agent</h2>
            <div style={{ display: "grid", gap: 12 }}>
              <label style={label}>
                <span>name</span>
                <input style={input} value={spec.name} onChange={(event) => update({ name: event.target.value })} />
              </label>
              <label style={label}>
                <span>purpose (one job, under 200 characters)</span>
                <textarea
                  style={{ ...input, minHeight: 60 }}
                  value={spec.purpose}
                  onChange={(event) => update({ purpose: event.target.value })}
                />
              </label>
              <label style={label}>
                <span>system prompt</span>
                <textarea
                  style={{ ...input, minHeight: 120 }}
                  value={spec.systemPrompt}
                  onChange={(event) => update({ systemPrompt: event.target.value })}
                />
              </label>
              <label style={label}>
                <span>refusal rules (one per line, at least two)</span>
                <textarea
                  style={{ ...input, minHeight: 80 }}
                  value={spec.refusalRules.join("\n")}
                  onChange={(event) =>
                    update({ refusalRules: event.target.value.split("\n").filter((line) => line.trim() !== "") })
                  }
                />
              </label>
            </div>
          </section>

          <section style={card}>
            <h2 style={{ marginTop: 0 }}>Permissions</h2>
            <p style={{ ...muted, ...small, marginTop: 0 }}>
              A grant at write or spend stops the run for your approval on every call. A grant below
              the level the tool needs does not resolve, and the runtime will refuse the call.
            </p>
            <div style={{ display: "grid", gap: 8 }}>
              {spec.tools.map((grant, index) => (
                <div key={grant.tool} style={{ ...row, justifyContent: "space-between" }}>
                  <code>{grant.tool}</code>
                  <div style={row}>
                    <select
                      style={{ ...input, width: "auto" }}
                      value={grant.level}
                      onChange={(event) => {
                        const level = event.target.value as AgentSpecView["tools"][number]["level"];
                        const tools = spec.tools.map((entry, position) =>
                          position === index ? { ...entry, level } : entry,
                        );
                        update({ tools });
                      }}
                    >
                      {LEVELS.map((level) => (
                        <option key={level} value={level}>
                          {level}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      style={dangerButton}
                      onClick={() => update({ tools: spec.tools.filter((_, position) => position !== index) })}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <div style={{ ...row, marginTop: 12 }}>
              <select
                style={{ ...input, width: "auto" }}
                value={newTool}
                onChange={(event) => setNewTool(event.target.value)}
              >
                <option value="">add a tool from the catalogue...</option>
                {available.map((tool) => (
                  <option key={tool.name} value={tool.name}>
                    {tool.name} (needs {tool.level})
                  </option>
                ))}
              </select>
              <button
                type="button"
                style={button}
                disabled={newTool === ""}
                onClick={() => {
                  const tool = catalogue.find((candidate) => candidate.name === newTool);
                  if (tool === undefined) return;
                  const level = LEVELS.includes(tool.level as AgentSpecView["tools"][number]["level"])
                    ? (tool.level as AgentSpecView["tools"][number]["level"])
                    : "read";
                  update({ tools: [...spec.tools, { tool: tool.name, level }] });
                  setNewTool("");
                }}
              >
                Add grant
              </button>
            </div>
          </section>

          <section style={card}>
            <h2 style={{ marginTop: 0 }}>Limits and memory</h2>
            <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
              <label style={label}>
                <span>max steps per run (1-200)</span>
                <input
                  style={input}
                  type="number"
                  value={spec.limits.maxSteps}
                  onChange={(event) =>
                    update({ limits: { ...spec.limits, maxSteps: Number(event.target.value) } })
                  }
                />
              </label>
              <label style={label}>
                <span>daily spend cap in dollars (0-100)</span>
                <input
                  style={input}
                  type="number"
                  step="0.01"
                  value={spec.limits.dailySpendUsd}
                  onChange={(event) =>
                    update({ limits: { ...spec.limits, dailySpendUsd: Number(event.target.value) } })
                  }
                />
              </label>
              <label style={label}>
                <span>memory entries kept</span>
                <input
                  style={input}
                  type="number"
                  value={spec.memory.maxEntries}
                  onChange={(event) =>
                    update({ memory: { ...spec.memory, maxEntries: Number(event.target.value) } })
                  }
                />
              </label>
              <label style={{ ...label, alignContent: "center" }}>
                <span>remember runs</span>
                <input
                  type="checkbox"
                  checked={spec.memory.enabled}
                  onChange={(event) => update({ memory: { ...spec.memory, enabled: event.target.checked } })}
                />
              </label>
            </div>
            <div style={{ ...row, marginTop: 14 }}>
              <button
                type="button"
                style={{ ...button, background: "#2563eb", borderColor: "#2563eb" }}
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? "Saving..." : "Save as a new version"}
              </button>
              <button type="button" style={button} onClick={() => void load()}>
                Discard changes
              </button>
            </div>
          </section>

          <section style={card}>
            <h2 style={{ marginTop: 0 }}>Memory ({memory.length})</h2>
            <p style={{ ...muted, ...small, marginTop: 0 }}>
              One entry per answered run, while memory is enabled. Deleting an entry removes it from
              disk.
            </p>
            {memory.length === 0 ? (
              <p style={{ ...muted, marginBottom: 0 }}>
                Nothing remembered yet. Chat with the agent and an answered run is remembered here.
              </p>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                {memory.map((entry) => (
                  <div key={entry.id} style={{ border: "1px solid #1e293b", borderRadius: 8, padding: 10 }}>
                    <div style={row}>
                      <span style={badge}>{entry.id}</span>
                      <span style={{ ...muted, ...small }}>
                        {entry.createdAt} · from {entry.source}
                      </span>
                    </div>
                    <p style={{ margin: "6px 0", whiteSpace: "pre-wrap" }}>{entry.text}</p>
                    <button type="button" style={dangerButton} onClick={() => void removeMemory(entry.id)}>
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section style={card}>
            <h2 style={{ marginTop: 0 }}>Versions</h2>
            <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4, ...small }}>
              {detail?.versions
                .slice()
                .reverse()
                .map((version) => (
                  <li key={version.version}>
                    version {version.version} · {version.createdAt}
                    {version.note !== undefined ? ` · ${version.note}` : ""}
                  </li>
                ))}
            </ul>
            <p style={{ ...muted, ...small, marginBottom: 0 }}>
              Agent {agentId}
              {detail !== null && isRecord(detail.spec) ? ` · ${asString(detail.spec.name)}` : ""}
            </p>
          </section>
        </>
      )}
    </main>
  );
}
