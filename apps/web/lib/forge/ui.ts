import type { CSSProperties } from "react";

/** The pages share one small dark palette, matching the Phase 0 shell's inline styles. */

export const page: CSSProperties = {
  display: "grid",
  gap: 20,
  padding: 24,
  maxWidth: 1100,
  margin: "0 auto",
};

export const card: CSSProperties = {
  border: "1px solid #1e293b",
  borderRadius: 10,
  padding: 16,
  background: "#0f172a",
};

export const row: CSSProperties = { display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" };

export const button: CSSProperties = {
  border: "1px solid #334155",
  borderRadius: 6,
  background: "#1e293b",
  color: "#e2e8f0",
  padding: "6px 12px",
  cursor: "pointer",
  font: "inherit",
};

export const primaryButton: CSSProperties = { ...button, background: "#2563eb", borderColor: "#2563eb" };
export const dangerButton: CSSProperties = { ...button, background: "#7f1d1d", borderColor: "#7f1d1d" };

export const input: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  border: "1px solid #334155",
  borderRadius: 6,
  background: "#0b1220",
  color: "#e2e8f0",
  padding: "8px 10px",
  font: "inherit",
};

export const codeBlock: CSSProperties = {
  background: "#020617",
  border: "1px solid #1e293b",
  borderRadius: 8,
  padding: 12,
  overflowX: "auto",
  fontSize: 12,
  lineHeight: 1.5,
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
};

export const muted: CSSProperties = { color: "#94a3b8" };
export const label: CSSProperties = { display: "grid", gap: 4, fontSize: 13 };
export const small: CSSProperties = { fontSize: 12 };
export const badge: CSSProperties = {
  border: "1px solid #334155",
  borderRadius: 999,
  padding: "1px 8px",
  fontSize: 11,
  textTransform: "uppercase",
  letterSpacing: 0.4,
};
