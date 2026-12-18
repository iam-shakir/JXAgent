import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Forge",
  description: "Describe an agent; Forge builds it and tests it on a real device.",
};

const NAV = [
  { href: "/", label: "Agents" },
  { href: "/create", label: "Create agent" },
  { href: "/chat", label: "Chat" },
  { href: "/approvals", label: "Approvals" },
  { href: "/trace", label: "Activity trace" },
  { href: "/settings", label: "Settings" },
  { href: "/device", label: "Device preview" },
];

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          fontFamily: "system-ui, sans-serif",
          background: "#0b1220",
          color: "#e2e8f0",
        }}
      >
        <header
          style={{
            borderBottom: "1px solid #1e293b",
            padding: "12px 24px",
            display: "flex",
            gap: 18,
            alignItems: "baseline",
            flexWrap: "wrap",
          }}
        >
          <strong style={{ fontSize: 18 }}>Forge</strong>
          <nav style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 14 }}>
            {NAV.map((item) => (
              <Link key={item.href} href={item.href} style={{ color: "#93c5fd", textDecoration: "none" }}>
                {item.label}
              </Link>
            ))}
          </nav>
        </header>
        {children}
      </body>
    </html>
  );
}

