import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { LATEST_PROTOCOL_VERSION, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { McpClient, type McpTransportFactory } from "./mcp/client";
import { MockJsonRpcError, MockMcpTransport, type MockRequestHandler } from "./mcp/mock-transport";
import { McpConnectorRegistry } from "./mcp/registry";
import { ToolRegistry } from "./registry";
import { createCalendarTool } from "./tools/calendar";
import type { ToolContext } from "./types";

const EVENTS = [
  { summary: "Standup", start: "2026-12-18T09:30:00Z", end: "2026-12-18T09:45:00Z", location: "Room 2" },
  { summary: "Budget review", start: "2026-12-18T14:00:00Z", end: "2026-12-18T15:00:00Z" },
];

const TOOL_LIST: Record<string, unknown> = {
  tools: [
    {
      name: "list_events",
      description: "List the user's calendar events",
      inputSchema: { type: "object", properties: {} },
    },
  ],
};

function calendarServer(options: { events?: unknown[]; structured?: boolean; isError?: boolean } = {}): MockRequestHandler {
  return (method, params) => {
    switch (method) {
      case "initialize":
        return { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: "calendar-stub", version: "0.0.1" } };
      case "tools/list":
        return TOOL_LIST;
      case "tools/call": {
        const name = (params as { name?: string }).name;
        if (name !== "list_events") {
          return { content: [{ type: "text", text: `unknown tool ${String(name)}` }], isError: true };
        }
        if (options.isError === true) {
          return { content: [{ type: "text", text: "calendar account needs reconnecting" }], isError: true };
        }
        if (options.structured === true) {
          return { content: [{ type: "text", text: "2 events" }], structuredContent: { events: options.events ?? EVENTS } };
        }
        return { content: [{ type: "text", text: JSON.stringify({ events: options.events ?? EVENTS }) }] };
      }
      default:
        throw new MockJsonRpcError(-32601, `method not found: ${method}`);
    }
  };
}

let workspace: string;

before(async () => {
  workspace = await mkdtemp(path.join(tmpdir(), "forge-tools-calendar-"));
});

after(async () => {
  await rm(workspace, { recursive: true, force: true });
});

function connectorWith(factory: McpTransportFactory, name = "calendar"): McpClient {
  return new McpClient(
    { name, transport: { kind: "http", url: "https://example.invalid/mcp" } },
    { transportFactory: factory },
  );
}

function ctxFor(connectors: McpClient[]): ToolContext {
  return { agentWorkspaceDir: workspace, mcp: new McpConnectorRegistry(connectors) };
}

const calendarRegistry = () => new ToolRegistry([createCalendarTool()]);

function textOf(result: CallToolResult): string {
  return result.content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
}

describe("calendar_list_events over the mock transport", () => {
  it("returns formatted events with connector provenance", async () => {
    const transport = new MockMcpTransport(calendarServer());
    const registry = calendarRegistry();
    const result = await registry.run(
      "calendar_list_events",
      { from: "2026-12-18", to: "2026-12-19", limit: 2 },
      ctxFor([connectorWith(() => transport)]),
    );
    assert.equal(result.isError, undefined);
    assert.equal(result.provenance.kind, "connector");
    assert.equal(result.provenance.origin, "mcp:calendar");
    assert.match(result.content, /2 calendar event\(s\) from mcp:calendar:/);
    assert.match(result.content, /1\. 2026-12-18T09:30:00Z - 2026-12-18T09:45:00Z: Standup @ Room 2/);
    assert.match(result.content, /2\. 2026-12-18T14:00:00Z - 2026-12-18T15:00:00Z: Budget review/);

    const call = transport.requests.find((request) => request.method === "tools/call");
    assert.deepEqual(call?.params, {
      name: "list_events",
      arguments: { limit: 2, from: "2026-12-18", to: "2026-12-19" },
    });
  });

  it("reads the server's structured output when it sends one", async () => {
    const transport = new MockMcpTransport(calendarServer({ structured: true }));
    const result = await calendarRegistry().run("calendar_list_events", {}, ctxFor([connectorWith(() => transport)]));
    assert.equal(result.isError, undefined);
    assert.match(result.content, /Standup/);
    assert.match(result.content, /Budget review/);
  });

  it("reports the remote tool's own error", async () => {
    const transport = new MockMcpTransport(calendarServer({ isError: true }));
    const result = await calendarRegistry().run("calendar_list_events", {}, ctxFor([connectorWith(() => transport)]));
    assert.equal(result.isError, true);
    assert.match(result.content, /the calendar reported an error: calendar account needs reconnecting/);
  });

  it("reports a transport-level failure", async () => {
    const transport = new MockMcpTransport((method) => {
      if (method === "initialize") {
        return { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: "calendar", version: "0" } };
      }
      throw new MockJsonRpcError(-32000, "calendar backend down");
    });
    const result = await calendarRegistry().run("calendar_list_events", {}, ctxFor([connectorWith(() => transport)]));
    assert.equal(result.isError, true);
    assert.match(result.content, /connector failed: .*calendar backend down/);
  });

  it("says so when no connector is configured", async () => {
    const result = await calendarRegistry().run("calendar_list_events", {}, { agentWorkspaceDir: workspace });
    assert.equal(result.isError, true);
    assert.match(result.content, /no "calendar" connector is connected to this agent/);
  });

  it("rejects malformed input before reaching the connector", async () => {
    const transport = new MockMcpTransport(calendarServer());
    const result = await calendarRegistry().run(
      "calendar_list_events",
      { from: "yesterday" },
      ctxFor([connectorWith(() => transport)]),
    );
    assert.equal(result.isError, true);
    assert.match(result.content, /- from: expected an ISO date such as 2026-12-18/);
    assert.equal(transport.requests.length, 0, "a malformed argument must not reach the connector");
  });
});

describe("calendar_list_events against a real MCP server", () => {
  it("works end to end offline through the SDK's in-memory transport", async () => {
    const seen: Array<Record<string, unknown>> = [];
    const server = new McpServer({ name: "calendar", version: "0.0.1" });
    server.registerTool(
      "list_events",
      {
        description: "List the user's calendar events",
        inputSchema: { limit: z.number().int().optional(), from: z.string().optional(), to: z.string().optional() },
      },
      async (args) => {
        seen.push(args as Record<string, unknown>);
        return { content: [{ type: "text", text: JSON.stringify({ events: EVENTS }) }] };
      },
    );
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);

    const connector = connectorWith(() => clientTransport);
    const registry = calendarRegistry();
    try {
      const result = await registry.run(
        "calendar_list_events",
        { from: "2026-12-18", limit: 2 },
        ctxFor([connector]),
      );
      assert.equal(result.isError, undefined);
      assert.match(result.content, /2 calendar event\(s\) from mcp:calendar:/);
      assert.match(result.content, /Standup @ Room 2/);
      assert.deepEqual(seen, [{ limit: 2, from: "2026-12-18" }]);

      const remoteTools = await connector.listTools();
      assert.deepEqual(remoteTools.map((tool) => tool.name), ["list_events"]);
    } finally {
      await connector.close();
      await server.close();
    }
  });
});
