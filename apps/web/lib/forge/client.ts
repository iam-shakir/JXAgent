/** Browser-side helpers and view types for the Forge pages. No server imports live here. */

import { readSse } from "./sse";

export interface AgentSummaryView {
  id: string;
  name: string;
  latestVersion: number;
  updatedAt: string;
}

export interface AgentSpecView {
  name: string;
  purpose: string;
  systemPrompt: string;
  tools: { tool: string; level: "read" | "write" | "spend" }[];
  limits: { maxSteps: number; dailySpendUsd: number };
  memory: { enabled: boolean; maxEntries: number };
  refusalRules: string[];
}

export interface AgentDetailView {
  id: string;
  spec: AgentSpecView;
  versions: { version: number; createdAt: string; note?: string }[];
}

export interface RunSummaryView {
  runId: string;
  agentId: string;
  status: "running" | "finished";
  outcome?: string;
  goal: string;
  startedAt: string;
  steps: number;
  spendUsd: number;
  answer?: string;
  error?: string;
}

export interface RunEventView {
  type: string;
  seq: number;
  at: string;
  step?: number;
  [key: string]: unknown;
}

export interface ApprovalRequestView {
  id: string;
  runId: string;
  agentId: string;
  tool: string;
  input: unknown;
  level: string;
  reason: string;
  requestedAt: string;
  expiresAt: string;
}

export interface ApprovalListView {
  request: ApprovalRequestView;
  resolution: {
    decision: string;
    decidedBy?: string;
    note?: string;
    at: string;
    waitedMs: number;
  } | null;
}

export interface MemoryEntryView {
  id: string;
  text: string;
  createdAt: string;
  source: string;
}

export interface CatalogueToolView {
  name: string;
  level: string;
  description: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function asString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  return JSON.stringify(value);
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function pretty(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return String(value);
  }
}

async function failure(response: Response): Promise<Error> {
  try {
    const body: unknown = await response.json();
    if (isRecord(body)) {
      const errors = asArray(body.errors).map((error) => asString(error));
      const findings = asArray(body.findings).map((finding) => asString(finding));
      const parts = [asString(body.error), ...errors, ...findings].filter((part) => part !== "");
      if (parts.length > 0) return new Error(parts.join("; "));
    }
    return new Error(`HTTP ${response.status}`);
  } catch {
    return new Error(`HTTP ${response.status}`);
  }
}

export async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

export async function sendJson<T>(
  url: string,
  method: "POST" | "PUT",
  body: unknown,
): Promise<T> {
  const response = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

export async function deleteJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { method: "DELETE" });
  if (!response.ok) throw await failure(response);
  return (await response.json()) as T;
}

/** A streamed POST (the build route). Resolves once the server closes the stream. */
export async function streamPost(
  url: string,
  body: unknown,
  onPayload: (payload: unknown) => void,
): Promise<void> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await failure(response);
  await readSse(response, onPayload);
}

/** The agent named in the page's query string, if it has one. */
export function agentFromLocation(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("agent") ?? "";
}
