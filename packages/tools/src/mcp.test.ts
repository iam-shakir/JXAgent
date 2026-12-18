import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LATEST_PROTOCOL_VERSION, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { createSdkTransport, McpClient } from "./mcp/client";
import { MockJsonRpcError, MockMcpTransport, type MockRequestHandler } from "./mcp/mock-transport";

const EVENTS = [
  { summary: "Standup", start: "2026-12-18T09:30:00Z", end: "2026-12-18T09:45:00Z", location: "Room 2" },
  { summary: "Budget review", start: "2026-12-18T14:00:00Z", end: "2026-12-18T15:00:00Z" },
];

const INITIALIZED: Record<string, unknown> = {
  protocolVersion: LATEST_PROTOCOL_VERSION,
  capabilities: { tools: {} },
  serverInfo: { name: "calendar-stub", version: "0.0.1" },
};

const TOOL_LIST: Record<string, unknown> = {
  tools: [
    {
      name: "list_events",
      description: "List the user's calendar events",
      inputSchema: { type: "object", properties: {} },
    },
  ],
};

function calendarServer(events: unknown[]): MockRequestHandler {
  return (method, params) => {
    switch (method) {
      case "initialize":
        return INITIALIZED;
      case "tools/list":
        return TOOL_LIST;
      case "tools/call": {
        const name = (params as { name?: string }).name;
        if (name !== "list_events") {
          return { content: [{ type: "text", text: `unknown tool ${String(name)}` }], isError: true };
        }
        return { content: [{ type: "text", text: JSON.stringify({ events }) }] };
      }
      default:
        throw new MockJsonRpcError(-32601, `method not found: ${method}`);
    }
  };
}

function connectorFor(transport: MockMcpTransport): McpClient {
  return new McpClient(
    { name: "calendar", transport: { kind: "http", url: "https://example.invalid/mcp" } },
    { transportFactory: () => transport },
  );
}

function textOf(result: CallToolResult): string {
  return result.content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
}

describe("McpClient over the mock transport", () => {
  it("performs the real handshake, lists tools and calls one", async () => {
    const transport = new MockMcpTransport(calendarServer(EVENTS));
    const connector = connectorFor(transport);
    assert.equal(connector.origin, "mcp:calendar");

    const tools = await connector.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ["list_events"]);
    assert.equal(transport.started, true);

    const initialize = transport.requests[0];
    assert.equal(initialize?.method, "initialize");
    assert.equal(
      (initialize?.params as { protocolVersion?: string }).protocolVersion,
      LATEST_PROTOCOL_VERSION,
    );
    assert.ok(transport.requests.some((request) => request.method === "tools/list"));

    const result = await connector.callTool("list_events", { limit: 2 });
    assert.equal(result.isError, undefined);
    assert.match(textOf(result), /Standup/);

    const call = transport.requests.find((request) => request.method === "tools/call");
    assert.deepEqual(call?.params, { name: "list_events", arguments: { limit: 2 } });
  });

  it("returns a tool-level server error as a result, not a throw", async () => {
    const transport = new MockMcpTransport(calendarServer([]));
    const connector = connectorFor(transport);
    const result = await connector.callTool("does_not_exist", {});
    assert.equal(result.isError, true);
    assert.match(textOf(result), /unknown tool does_not_exist/);
  });

  it("rejects when the server answers with a JSON-RPC error", async () => {
    const transport = new MockMcpTransport((method) => {
      if (method === "initialize") return INITIALIZED;
      throw new MockJsonRpcError(-32602, "invalid params from server side");
    });
    const connector = connectorFor(transport);
    await assert.rejects(() => connector.callTool("list_events", {}), /invalid params from server side/);
  });

  it("connects once and reuses the connection", async () => {
    const transport = new MockMcpTransport(calendarServer(EVENTS));
    let created = 0;
    const connector = new McpClient(
      { name: "calendar", transport: { kind: "http", url: "https://example.invalid/mcp" } },
      {
        transportFactory: () => {
          created += 1;
          return transport;
        },
      },
    );
    await connector.listTools();
    await connector.callTool("list_events", {});
    assert.equal(created, 1);
    assert.equal(transport.requests.filter((request) => request.method === "initialize").length, 1);
  });

  it("recovers after a failed handshake instead of poisoning the connector", async () => {
    const broken = new MockMcpTransport(() => ({}));
    const healthy = new MockMcpTransport(calendarServer(EVENTS));
    let attempt = 0;
    const connector = new McpClient(
      { name: "calendar", transport: { kind: "http", url: "https://example.invalid/mcp" } },
      {
        transportFactory: () => {
          attempt += 1;
          return attempt === 1 ? broken : healthy;
        },
      },
    );
    await assert.rejects(() => connector.listTools());
    const tools = await connector.listTools();
    assert.deepEqual(tools.map((tool) => tool.name), ["list_events"]);
  });

  it("closes the transport", async () => {
    const transport = new MockMcpTransport(calendarServer(EVENTS));
    const connector = connectorFor(transport);
    await connector.listTools();
    await connector.close();
    assert.equal(transport.closed, true);
  });
});

describe("createSdkTransport", () => {
  it("builds the SDK's real transports for both shapes", () => {
    const stdio = createSdkTransport({ kind: "stdio", command: "node", args: ["calendar-server.js"] });
    assert.ok(stdio instanceof StdioClientTransport);
    const http = createSdkTransport({
      kind: "http",
      url: "https://mcp.example.invalid/mcp",
      headers: { authorization: "Bearer placeholder-key" },
    });
    assert.ok(http instanceof StreamableHTTPClientTransport);
  });
});
