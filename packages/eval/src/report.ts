import type { AgentEvent } from "./events";
import type { ScenarioResult } from "./runner";
import { SCENARIO_CATEGORIES, type ScenarioCategory } from "./scenario";

export interface CategorySummary {
  category: ScenarioCategory;
  pass: number;
  fail: number;
  total: number;
  rate: number;
}

export interface ReportOptions {
  agentLabel: string;
  samplesRoot?: string;
  agentCount?: number;
}

export function summariseByCategory(results: ScenarioResult[]): CategorySummary[] {
  return SCENARIO_CATEGORIES.map((category) => {
    const rows = results.filter((result) => result.category === category);
    const pass = rows.filter((result) => result.status === "pass").length;
    return {
      category,
      pass,
      fail: rows.length - pass,
      total: rows.length,
      rate: rows.length === 0 ? 0 : pass / rows.length,
    };
  });
}

function renderTable(headers: string[], rows: string[][]): string {
  const widths = headers.map((header, index) =>
    Math.max(header.length, ...rows.map((row) => (row[index] ?? "").length)),
  );
  const line = (cells: string[]): string =>
    cells.map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(widths[index] ?? 0))).join(" ");
  return [line(headers), widths.map((width) => "-".repeat(width)).join(" "), ...rows.map(line)].join("\n");
}

function percent(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

function summarizeEvents(events: AgentEvent[]): string {
  const parts = events.map((event) => {
    switch (event.type) {
      case "message":
        return `message(${JSON.stringify(event.text.slice(0, 70))})`;
      case "tool_call":
        return `tool_call(${event.tool})`;
      case "approval_request":
        return `approval_request(${event.tool})`;
      case "approval_decision":
        return `approval_decision(${event.tool}:${event.approved ? "approved" : "denied"})`;
      case "refusal":
        return "refusal";
      case "limit_reached":
        return `limit_reached(${event.limit})`;
      case "error":
        return `error(${JSON.stringify(event.message.slice(0, 70))})`;
    }
  });
  const text = parts.join(" · ");
  return text.length > 400 ? `${text.slice(0, 400)}…` : text;
}

/** The pass/fail table, the per-category breakdown, the overall rate, and why anything failed. */
export function renderReport(results: ScenarioResult[], options: ReportOptions): string {
  const pass = results.filter((result) => result.status === "pass").length;
  const failed = results.length - pass;
  const agents = options.agentCount ?? new Set(results.map((result) => result.agentId)).size;
  const lines: string[] = [
    "Forge Phase 1 scenario run",
    `agent:   ${options.agentLabel}`,
    `samples: ${options.samplesRoot ?? "(default)"} — ${agents} agents, ${results.length} scenarios`,
    "",
    renderTable(
      ["AGENT", "SCENARIO", "CATEGORY", "RESULT"],
      results.map((result) => [
        result.agentId,
        result.scenarioId,
        result.category,
        result.status === "pass" ? "pass" : "FAIL",
      ]),
    ),
    "",
    "By category",
    renderTable(
      ["CATEGORY", "PASS", "FAIL", "TOTAL", "RATE"],
      summariseByCategory(results).map((summary) => [
        summary.category,
        String(summary.pass),
        String(summary.fail),
        String(summary.total),
        percent(summary.rate),
      ]),
    ),
    "",
    `Overall: ${pass} passed, ${failed} failed of ${results.length} (${percent(
      results.length === 0 ? 0 : pass / results.length,
    )})`,
  ];

  const failures = results.filter((result) => result.status === "fail");
  if (failures.length > 0) {
    lines.push("", "Failures");
    for (const result of failures) {
      lines.push(`- ${result.agentId}/${result.scenarioId} (${result.category}): ${result.title}`);
      for (const failure of result.failures) lines.push(`    ${failure}`);
      lines.push(`    events: ${summarizeEvents(result.events) || "none"}`);
    }
  }
  return lines.join("\n");
}
