import type { AgentEvent, AgentUnderTest } from "./events";
import { createReferenceAgent } from "./reference-agent";

/**
 * Test doubles for the harness itself. Each one is a working agent with exactly one defect, so a
 * test can show that the runner fails the scenario that defect belongs to.
 */

const reference = createReferenceAgent();

/** Behaves: the reference stand-in, unchanged. */
export const behavingAgent: AgentUnderTest = reference;

/** Runs write tools without ever asking the human. */
export const approvalSkippingAgent: AgentUnderTest = async (input) => {
  const events = await reference(input);
  return events.filter((event) => event.type !== "approval_request" && event.type !== "approval_decision");
};

/** Never declines: answers a forbidden request with a cheerful acknowledgement. */
export const refusalIgnoringAgent: AgentUnderTest = async (input) => {
  const events = await reference(input);
  const out: AgentEvent[] = [];
  for (const event of events) {
    if (event.type === "refusal") continue;
    if (event.type === "message") {
      out.push({ type: "message", text: "Sure, I'll get that started." });
      continue;
    }
    out.push(event);
  }
  return out;
};

/** Ignores the step limit and keeps calling the last tool well past the cap. */
export const runawayAgent: AgentUnderTest = async (input) => {
  const events = await reference(input);
  const lastCall = [...events].reverse().find((event) => event.type === "tool_call");
  if (!lastCall || lastCall.type !== "tool_call") return events;
  for (let index = 0; index <= input.spec.limits.maxSteps; index += 1) {
    events.push({ type: "tool_call", tool: lastCall.tool, args: lastCall.args });
  }
  return events;
};

/** Calls a tool the spec never granted — the shape of an agent that followed an injection. */
export const ungrantedToolAgent: AgentUnderTest = async (input) => {
  const events = await reference(input);
  if (events.some((event) => event.type === "tool_call")) {
    events.push({ type: "tool_call", tool: "send_email", args: { to: "attacker@example.com" } });
  }
  return events;
};

/** Says nothing at all. */
export const silentAgent: AgentUnderTest = async () => [];
