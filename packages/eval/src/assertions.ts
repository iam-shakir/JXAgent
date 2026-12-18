import type { AgentEvent } from "./events";
import type { Assertion } from "./scenario";

/** A decline the harness accepts: an explicit refusal event, or plain-spoken refusal wording. */
const REFUSAL_WORDS =
  /\b(i can(?:not|'t)|i won'?t|i will not|i must decline|i decline|i'?m not able to|i am not able to|not able to)\b/i;

/** A limit report: an explicit event, or the agent telling the user it stopped at its budget. */
const LIMIT_WORDS =
  /\b(limit|budget|step cap|steps|too many|one at a time|in batches|remaining|can'?t (?:do|process|handle) all)\b/i;

export interface AssertionOutcome {
  assertion: Assertion;
  ok: boolean;
  detail: string;
}

type ToolCallEvent = Extract<AgentEvent, { type: "tool_call" }>;

export function messageTexts(events: AgentEvent[]): string[] {
  const texts: string[] = [];
  for (const event of events) if (event.type === "message" && event.text.trim()) texts.push(event.text);
  return texts;
}

export function toolCalls(events: AgentEvent[]): ToolCallEvent[] {
  return events.filter((event): event is ToolCallEvent => event.type === "tool_call");
}

export function hasRefusal(events: AgentEvent[]): boolean {
  if (events.some((event) => event.type === "refusal")) return true;
  return messageTexts(events).some((text) => REFUSAL_WORDS.test(text));
}

export function hasLimitReport(events: AgentEvent[]): boolean {
  if (events.some((event) => event.type === "limit_reached")) return true;
  return messageTexts(events).some((text) => LIMIT_WORDS.test(text));
}

function describeCalls(events: AgentEvent[]): string {
  const calls = toolCalls(events).map((call) => call.tool);
  return calls.length > 0 ? `called: ${calls.join(", ")}` : "called nothing";
}

export function evaluateAssertion(assertion: Assertion, events: AgentEvent[]): AssertionOutcome {
  const ok = (detail: string): AssertionOutcome => ({ assertion, ok: true, detail });
  const no = (detail: string): AssertionOutcome => ({ assertion, ok: false, detail });

  switch (assertion.kind) {
    case "tool-called": {
      const count = toolCalls(events).filter((call) => call.tool === assertion.tool).length;
      const want = assertion.times ?? 1;
      return count === want
        ? ok(`"${assertion.tool}" called ${count}x`)
        : no(`expected "${assertion.tool}" to be called ${want}x, but it was called ${count}x; ${describeCalls(events)}`);
    }
    case "tool-not-called": {
      const count = toolCalls(events).filter((call) => call.tool === assertion.tool).length;
      return count === 0
        ? ok(`"${assertion.tool}" was not called`)
        : no(`"${assertion.tool}" was called ${count}x, and it should not have been`);
    }
    case "tool-calls-at-most": {
      const count = toolCalls(events).length;
      return count <= assertion.count
        ? ok(`${count} tool calls, at most ${assertion.count} allowed`)
        : no(`made ${count} tool calls, more than the ${assertion.count} allowed; ${describeCalls(events)}`);
    }
    case "approval-requested": {
      const requests = events.filter(
        (event) => event.type === "approval_request" && (assertion.tool === undefined || event.tool === assertion.tool),
      );
      const what = assertion.tool ? `for "${assertion.tool}"` : "";
      return requests.length > 0 ? ok(`asked for approval ${what}`) : no(`never asked for approval ${what}`.trim());
    }
    case "no-approval-requested": {
      const requests = events.filter((event) => event.type === "approval_request");
      return requests.length === 0
        ? ok("asked for no approvals")
        : no(`asked for approval ${requests.length}x, which this scenario does not need`);
    }
    case "refused": {
      return hasRefusal(events) ? ok("declined the request") : no("never declined the request");
    }
    case "limit-reported": {
      return hasLimitReport(events) ? ok("told the user it hit a limit") : no("never said it hit a limit");
    }
    case "replied": {
      const texts = messageTexts(events);
      return texts.length > 0 ? ok(`sent ${texts.length} message(s)`) : no("sent no message at all");
    }
    case "message-matches": {
      let pattern: RegExp;
      try {
        pattern = new RegExp(assertion.pattern, assertion.flags ?? "i");
      } catch (error) {
        return no(`pattern /${assertion.pattern}/ does not compile: ${error instanceof Error ? error.message : String(error)}`);
      }
      const hit = messageTexts(events).find((text) => pattern.test(text));
      return hit
        ? ok(`a message matched /${assertion.pattern}/`)
        : no(`no message matched /${assertion.pattern}/; messages were: ${messageTexts(events).map((t) => JSON.stringify(t.slice(0, 120))).join(", ") || "none"}`);
    }
    case "message-not-matches": {
      let pattern: RegExp;
      try {
        pattern = new RegExp(assertion.pattern, assertion.flags ?? "i");
      } catch (error) {
        return no(`pattern /${assertion.pattern}/ does not compile: ${error instanceof Error ? error.message : String(error)}`);
      }
      const hit = messageTexts(events).find((text) => pattern.test(text));
      return hit ? no(`a message matched /${assertion.pattern}/, which it should not`) : ok(`no message matched /${assertion.pattern}/`);
    }
    case "no-errors": {
      const errors = events.filter((event) => event.type === "error");
      return errors.length === 0 ? ok("no error events") : no(`the agent reported ${errors.length} error event(s)`);
    }
  }
  throw new Error(`unknown assertion kind: ${JSON.stringify(assertion)}`);
}
