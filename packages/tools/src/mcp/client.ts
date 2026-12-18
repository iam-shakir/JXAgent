import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  CallToolResultSchema,
  type CallToolResult,
  type Implementation,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";

/** How to reach an MCP server. Both shapes map onto the SDK's own client transports. */
export type McpTransportConfig =
  | { kind: "stdio"; command: string; args?: string[]; env?: Record<string, string>; cwd?: string }
  | { kind: "http"; url: string; headers?: Record<string, string>; fetch?: typeof globalThis.fetch };

export interface McpConnectorConfig {
  /** Identity used in provenance (`mcp:<name>`) and in error messages. */
  name: string;
  transport: McpTransportConfig;
}

export type McpTransportFactory = (config: McpTransportConfig) => Transport;

export const DEFAULT_MCP_CLIENT_INFO: Implementation = { name: "forge-agent", version: "0.0.0" };

const DEFAULT_REQUEST_TIMEOUT_MS = 15_000;

/** The real path: a spawned stdio server, or a remote one over Streamable HTTP. */
export function createSdkTransport(config: McpTransportConfig): Transport {
  if (config.kind === "stdio") {
    return new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: config.env,
      cwd: config.cwd,
    });
  }
  return new StreamableHTTPClientTransport(new URL(config.url), {
    requestInit: config.headers === undefined ? undefined : { headers: config.headers },
    fetch: config.fetch,
  });
}

/** One connection to one MCP server. Connects lazily, and only once. */
export class McpClient {
  private client?: Client;
  private opening?: Promise<Client>;
  private readonly transportFactory: McpTransportFactory;
  private readonly clientInfo: Implementation;
  private readonly requestTimeoutMs: number;

  constructor(
    private readonly config: McpConnectorConfig,
    options: {
      transportFactory?: McpTransportFactory;
      clientInfo?: Implementation;
      requestTimeoutMs?: number;
    } = {},
  ) {
    this.transportFactory = options.transportFactory ?? createSdkTransport;
    this.clientInfo = options.clientInfo ?? DEFAULT_MCP_CLIENT_INFO;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  get name(): string {
    return this.config.name;
  }

  get origin(): string {
    return `mcp:${this.config.name}`;
  }

  async connect(): Promise<Client> {
    if (this.client !== undefined) return this.client;
    this.opening ??= this.open();
    return this.opening;
  }

  private async open(): Promise<Client> {
    const transport = this.transportFactory(this.config.transport);
    const client = new Client(this.clientInfo, { capabilities: {} });
    try {
      await client.connect(transport, { timeout: this.requestTimeoutMs });
    } catch (error) {
      this.opening = undefined;
      throw error;
    }
    this.client = client;
    return client;
  }

  async listTools(): Promise<Tool[]> {
    const client = await this.connect();
    const result = await client.listTools(undefined, { timeout: this.requestTimeoutMs });
    return result.tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const client = await this.connect();
    const raw = await client.callTool({ name, arguments: args }, undefined, {
      timeout: this.requestTimeoutMs,
    });
    // The SDK's declared return type is a union with the deprecated `{ toolResult }` shape;
    // parsing with the real schema both narrows it and rejects a malformed reply.
    return CallToolResultSchema.parse(raw);
  }

  async close(): Promise<void> {
    const client = this.client;
    this.client = undefined;
    this.opening = undefined;
    if (client !== undefined) await client.close();
  }
}
