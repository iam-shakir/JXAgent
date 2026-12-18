import type { PermissionLevel } from "@forge/agent-spec";

/**
 * What a paused run asks for. It carries everything a UI needs to show the call and decide it, and
 * the deadline, so a screen can show the user how long is left.
 */
export interface ApprovalRequest {
  id: string;
  runId: string;
  agentId: string;
  tool: string;
  input: unknown;
  level: PermissionLevel;
  /** Why the tool is being called, taken from the model's own words when it gave any. */
  reason: string;
  requestedAt: string;
  expiresAt: string;
}

export interface ApprovalDecision {
  outcome: "approved" | "rejected";
  decidedBy?: string;
  note?: string;
}

export interface ApprovalGateway {
  /** Resolves when a human approves or rejects. The runtime, not the gateway, enforces the timeout. */
  request(request: ApprovalRequest): Promise<ApprovalDecision>;
}

export interface ApprovalSettlement {
  outcome: "approved" | "rejected" | "expired";
  decidedBy?: string;
  note?: string;
  waitedMs: number;
}

const EXPIRED = "__expired__";

/**
 * Wait for a decision, but never forever. The timeout lives here rather than in the gateway so that
 * a gateway which simply never answers still cannot hang a run.
 */
export async function settleApproval(options: {
  gateway: ApprovalGateway;
  request: ApprovalRequest;
  timeoutMs: number;
  now?: () => Date;
}): Promise<ApprovalSettlement> {
  const now = options.now ?? (() => new Date());
  const startedAt = now().getTime();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<typeof EXPIRED>((resolve) => {
    timer = setTimeout(() => resolve(EXPIRED), Math.max(0, options.timeoutMs));
  });

  try {
    const answered = await Promise.race([options.gateway.request(options.request), expired]);
    const waitedMs = Math.max(0, now().getTime() - startedAt);
    if (typeof answered === "string") return { outcome: "expired", waitedMs };
    return {
      outcome: answered.outcome,
      ...(answered.decidedBy ? { decidedBy: answered.decidedBy } : {}),
      ...(answered.note ? { note: answered.note } : {}),
      waitedMs,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface QueueApprovalGatewayOptions {
  /** Called as soon as a request is registered; a UI hook or a test's auto-answer goes here. */
  onRequest?: (request: ApprovalRequest) => void;
}

/**
 * An in-memory gateway: requests queue up, `pending()` is what a screen lists, and
 * `approve`/`reject` resolve them. A run left unanswered simply stays pending, and the runtime's
 * timeout ends the run.
 */
export class QueueApprovalGateway implements ApprovalGateway {
  private readonly waiting = new Map<
    string,
    { request: ApprovalRequest; resolve: (decision: ApprovalDecision) => void }
  >();
  private readonly history: ApprovalRequest[] = [];

  constructor(private readonly options: QueueApprovalGatewayOptions = {}) {}

  request(request: ApprovalRequest): Promise<ApprovalDecision> {
    const promise = new Promise<ApprovalDecision>((resolve) => {
      this.waiting.set(request.id, { request, resolve });
    });
    this.history.push(request);
    this.options.onRequest?.(request);
    return promise;
  }

  /** Everything asked for so far, answered or not — the screen's audit list. */
  requested(): readonly ApprovalRequest[] {
    return this.history;
  }

  pending(): ApprovalRequest[] {
    return [...this.waiting.values()].map((entry) => entry.request);
  }

  approve(id: string, options: { decidedBy?: string; note?: string } = {}): boolean {
    return this.decide(id, "approved", options);
  }

  reject(id: string, options: { decidedBy?: string; note?: string } = {}): boolean {
    return this.decide(id, "rejected", options);
  }

  private decide(
    id: string,
    outcome: ApprovalDecision["outcome"],
    options: { decidedBy?: string; note?: string },
  ): boolean {
    const waiter = this.waiting.get(id);
    if (!waiter) return false;
    this.waiting.delete(id);
    waiter.resolve({
      outcome,
      ...(options.decidedBy ? { decidedBy: options.decidedBy } : {}),
      ...(options.note ? { note: options.note } : {}),
    });
    return true;
  }
}
