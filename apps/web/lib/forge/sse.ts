export interface SseSession {
  send(payload: unknown): void;
  close(): void;
  /** Cleanup for the moment the client goes away or the stream closes. */
  onClose(handler: () => void): void;
}

/**
 * A server-sent-events response. `open` gets a session that can send payloads and close the stream;
 * a client that navigates away aborts the request, and the same cleanup runs either way.
 */
export function sseResponse(request: Request, open: (session: SseSession) => void): Response {
  const encoder = new TextEncoder();
  const cleanups = new Set<() => void>();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      function shut(): void {
        if (closed) return;
        closed = true;
        for (const handler of cleanups) {
          try {
            handler();
          } catch {
            // Cleanup must never break the stream.
          }
        }
        try {
          controller.close();
        } catch {
          // Already closed by the client.
        }
      }

      const session: SseSession = {
        send(payload) {
          if (closed) return;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        },
        close() {
          shut();
        },
        onClose(handler) {
          cleanups.add(handler);
        },
      };

      controller.enqueue(encoder.encode(": forge stream open\n\n"));
      request.signal.addEventListener("abort", shut, { once: true });
      open(session);
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  });
}

/** Client side of the same protocol: calls `onPayload` for each `data:` line in a stream. */
export async function readSse(
  response: Response,
  onPayload: (payload: unknown) => void,
): Promise<void> {
  const body = response.body;
  if (body === null) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? "";
    for (const part of parts) {
      const line = part.split("\n").find((candidate) => candidate.startsWith("data:"));
      if (line === undefined) continue;
      try {
        onPayload(JSON.parse(line.slice("data:".length).trim()));
      } catch {
        // A malformed frame is not worth breaking the stream over.
      }
    }
  }
}
