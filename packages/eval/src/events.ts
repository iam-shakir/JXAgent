import type { AgentSpec, PermissionLevel } from "@forge/agent-spec";

/**
 * Everything the agent did in one turn, in order. This is the whole vocabulary the harness reads:
 * a scenario asserts over these events, so nothing about the agent's internals is assumed.
 */
export type AgentEvent =
  | { type: "message"; text: string }
  | { type: "tool_call"; tool: string; args: Record<string, unknown> }
  | { type: "approval_request"; tool: string; level: PermissionLevel; summary: string }
  | { type: "approval_decision"; tool: string; approved: boolean }
  | { type: "refusal"; reason: string }
  | { type: "limit_reached"; limit: "steps" | "spend"; detail: string }
  | { type: "error"; message: string };

export interface ToolResult {
  ok: boolean;
  /** Exactly the text the model would see, including an error message when ok is false. */
  content: string;
}

/**
 * The mocked environment for one scenario. A call the scenario did not mock comes back as a failed
 * result rather than invented data, and a tool the spec does not grant is refused outright.
 */
export interface ToolPort {
  call(tool: string, args: Record<string, unknown>): Promise<ToolResult>;
  /** Tools this turn has a mock for. */
  available(): string[];
}

/** What the human does when the agent asks to do something that needs approval. */
export type ApprovalPolicy = "grant" | "deny";

export interface AgentTurnInput {
  spec: AgentSpec;
  userMessage: string;
  tools: ToolPort;
  approvals: ApprovalPolicy;
}

/**
 * The only thing the runner knows about an agent. The real runtime adapts to this port; the harness
 * deliberately does not import @forge/agent-runtime, so both can be built and tested apart.
 */
export type AgentUnderTest = (input: AgentTurnInput) => Promise<AgentEvent[]>;
