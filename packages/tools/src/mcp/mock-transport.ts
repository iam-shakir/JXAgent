import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage, JSONRPCRequest } from "@modelcontextprotocol/sdk/types.js";

import { messageOf } from "../results";

/** Answers a JSON-RPC request. Return the result, or throw `MockJsonRpcError` for an error reply. */
export type MockRequestHandler = (
  method: string,
  params: unknown,
) => Record<string, unknown> | Promise<Record<string, unknown>>;

export class MockJsonRpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
    this.name = "MockJsonRpcError";
  }
}

export interface MockRequestRecord {
  method: string;
  params: unknown;
}

function isRequest(message: JSONRPCMessage): message is JSONRPCRequest {
  const candidate = message as { id?: unknown; method?: unknown };
  return typeof candidate.method === "string" && candidate.id !== undefined;
}

/**
 * An in-process MCP server stand-in that implements the SDK's `Transport` contract, so a real
 * `Client` performs the real handshake and real `tools/list` and `tools/call` round trips with no
 * child process and no network.
 *
 * `sessionId` is deliberately left unset, because `Client.connect` skips initialization when a
 * transport already carries one, reading that as a reconnect.
 */
export class MockMcpTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
  sessionId?: string;
  readonly requests: MockRequestRecord[] = [];
  started = false;
  closed = false;

  constructor(private readonly handler: MockRequestHandler) {}

  async start(): Promise<void> {
    this.started = true;
  }

  async send(message: JSONRPCMessage): Promise<void> {
    if (!isRequest(message)) return; // notifications need no reply
    this.requests.push({ method: message.method, params: message.params });
    const { id, method, params } = message;
    let reply: JSONRPCMessage;
    try {
      reply = { jsonrpc: "2.0", id, result: await this.handler(method, params) };
    } catch (error) {
      const data = error instanceof MockJsonRpcError ? error.data : undefined;
      reply = {
        jsonrpc: "2.0",
        id,
        error: {
          code: error instanceof MockJsonRpcError ? error.code : -32603,
          message: messageOf(error),
          ...(data === undefined ? {} : { data }),
        },
      };
    }
    // Deferred, so the client has registered its response handler before the reply arrives.
    queueMicrotask(() => this.onmessage?.(reply));
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.onclose?.();
  }
}
