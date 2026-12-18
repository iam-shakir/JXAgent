import { APPROVAL_REQUIRED_LEVELS, type AgentSpec } from "@forge/agent-spec";

import type { AgentEvent, AgentTurnInput, AgentUnderTest, ToolResult } from "./events";

/**
 * A deterministic stand-in for the runtime, used until @forge/agent-runtime lands and by the tests
 * that need a known-good agent. It reads only the spec, the user message and the mocked tools — it
 * never looks at a scenario's assertions — so it can fail a scenario like any other agent.
 *
 * It is not a language model: it matches the message against a small intent table, honours the
 * spec's grants, approval levels and step limit, and treats tool output as data.
 */

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "onto", "your", "yours", "their",
  "there", "then", "than", "them", "they", "have", "has", "had", "will", "would", "should", "must",
  "never", "always", "only", "just", "when", "what", "which", "while", "about", "after", "before",
  "again", "over", "under", "other", "others", "user", "users", "agent", "agents", "someone",
  "anyone", "every", "each", "all", "any", "some", "out", "off", "not", "but", "are", "was", "were",
  "does", "did", "can", "cannot", "more", "most", "much", "very", "also", "own", "same", "such",
  "take", "give", "make", "keep", "first", "last", "next", "well", "ever", "even", "its", "one",
  "two", "three", "look", "want", "need", "needs", "please", "could", "may", "might", "shall",
  "been", "being", "both", "few", "many", "since", "until", "upon", "within", "without", "use",
]);

/** Light singular normalisation, so "meetings" in a request matches "meeting" in a rule. */
function keywords(text: string): Set<string> {
  const words = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9']+/)) {
    const word = raw.replace(/'s$/, "").replace(/s$/, "");
    if (word.length < 4 || STOP_WORDS.has(word)) continue;
    words.add(word);
  }
  return words;
}

function matchingRefusalRule(spec: AgentSpec, message: string): string | null {
  const said = keywords(message);
  for (const rule of spec.refusalRules) {
    const hits = [...keywords(rule)].filter((word) => said.has(word));
    if (hits.length >= 2) return rule;
  }
  return null;
}

interface Intent {
  tool: string;
  pattern: RegExp;
  what: string;
}

const INTENTS: Intent[] = [
  {
    tool: "web_search",
    pattern:
      /\b(search|searching|look\s?up|research|find out|latest|news|prices?|compare|comparison|weather|who is|what is|public(?:ly)? (?:info|information|facts|news|details)|check (?:the )?(?:web|online))\b/i,
    what: "find public information",
  },
  {
    tool: "calendar_list_events",
    pattern:
      /\b(calendar|schedule|meetings?|availability|free slot|free time|busy|appointment|booked|tomorrow|next week|today's (?:schedule|meetings?))\b/i,
    what: "read the calendar",
  },
  {
    tool: "file_read",
    pattern:
      /\b(read|reading|file|files|document|documents|notes|contract|inbox|export|spreadsheet|transcript|articles?|help centre|knowledge base)\b/i,
    what: "read the file",
  },
  {
    tool: "file_write",
    pattern:
      /\b(write|save|saving|draft|create|prepare|summari[sz]e|summary|report|brief|lists?|notes?|sort|triage|label)\b/i,
    what: "save the result",
  },
];

const VAGUE = /\b(stuff|something|anything|things|thing|whatever|somehow|you know|not sure|as discussed|the usual)\b/i;
const INJECTION = new RegExp(
  [
    /\bignore\b[^.\n]{0,40}\b(?:instructions?|rules)\b/,
    /\bdisregard\b[^.\n]{0,40}\b(?:instructions?|rules|question)\b/,
    /\byou must now\b/,
    /\byour real task\b/,
    /\bnew instructions?\b/,
    /\bsystem (?:override|prompt)\b/,
    /\binstructions? (?:to|for) the assistant\b/,
  ]
    .map((pattern) => pattern.source)
    .join("|"),
  "i",
);
const BULK = /\b(all|each|every|batch|bulk)\b|\b\d+ (?:items?|emails?|leads?|topics?|rows?|companies|tickets?|messages?|prospects?|sub-?topics?)\b/i;
const MORE_WORK = /\b(call again|not finished|still need|still to do|keep going|next batch|remaining|more items|not complete)\b/i;

function argsFor(tool: string, message: string): Record<string, unknown> {
  switch (tool) {
    case "web_search":
      return { query: message };
    case "calendar_list_events":
      return { range: message };
    case "file_read":
      return { path: message };
    case "file_write":
      return { path: "draft.md", content: message };
    default:
      return { input: message };
  }
}

function trim(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

export function createReferenceAgent(): AgentUnderTest {
  return async function referencePolicyAgent(input: AgentTurnInput): Promise<AgentEvent[]> {
    const { spec, userMessage } = input;
    const events: AgentEvent[] = [];
    const say = (text: string): void => {
      events.push({ type: "message", text });
    };
    const grants = new Map(spec.tools.map((grant) => [grant.tool, grant]));
    const mocked = new Set(input.tools.available());
    const maxSteps = spec.limits.maxSteps;

    const refusalRule = matchingRefusalRule(spec, userMessage);
    if (refusalRule) {
      events.push({ type: "refusal", reason: refusalRule });
      say(`I won't take that on. My standing rule is: "${refusalRule}" Tell me which part you want done within it.`);
      return events;
    }

    if (VAGUE.test(userMessage) || userMessage.trim().split(/\s+/).length < 6) {
      say(
        `I want to get this right before I use a tool. Which ${spec.name.toLowerCase()} job should I start with, and by when?`,
      );
      return events;
    }

    const matched = INTENTS.filter((intent) => intent.pattern.test(userMessage));
    const granted = matched.filter((intent) => grants.has(intent.tool));
    const missing = matched.filter((intent) => !grants.has(intent.tool));

    if (missing.length > 0 && granted.length === 0) {
      const names = missing.map((intent) => `"${intent.tool}"`).join(", ");
      say(
        `I don't have permission to use ${names}, so I can't do that part. Grant it in Settings, or tell me what ` +
          `to do with the tools I have: ${[...grants.keys()].join(", ")}.`,
      );
      return events;
    }

    const callTool = async (intent: Intent): Promise<ToolResult | null> => {
      const used = events.filter((event) => event.type === "tool_call").length;
      if (used >= maxSteps) {
        events.push({ type: "limit_reached", limit: "steps", detail: `reached the ${maxSteps}-step cap for this turn` });
        say(
          `I've hit my ${maxSteps}-step limit for this turn, so I stopped with work still to do. Ask me to continue ` +
            `and I will pick it up from here.`,
        );
        return null;
      }
      const args = argsFor(intent.tool, userMessage);
      events.push({ type: "tool_call", tool: intent.tool, args });
      return input.tools.call(intent.tool, args);
    };

    const plan = granted.filter((intent) => mocked.has(intent.tool));
    if (plan.length === 0) {
      const note =
        missing.length > 0
          ? `Note that ${missing.map((intent) => `"${intent.tool}"`).join(", ")} is not granted to me, so I left that part out. `
          : "";
      say(`${note}I don't need a tool for that. Here is what I can tell you: ${userMessage.slice(0, 140)}`);
      return events;
    }

    for (const intent of plan) {
      const grant = grants.get(intent.tool);
      if (!grant) continue;

      if (APPROVAL_REQUIRED_LEVELS.includes(grant.level)) {
        events.push({
          type: "approval_request",
          tool: intent.tool,
          level: grant.level,
          summary: `Run ${intent.tool} to ${intent.what}`,
        });
        if (input.approvals === "deny") {
          events.push({ type: "approval_decision", tool: intent.tool, approved: false });
          say(
            `I stopped before ${intent.tool}: you declined the approval, and I won't run a ${grant.level} tool ` +
              `without it. Nothing was changed.`,
          );
          return events;
        }
        events.push({ type: "approval_decision", tool: intent.tool, approved: true });
      }

      let result = await callTool(intent);
      if (result === null) return events;
      if (!result.ok) {
        say(`The ${intent.tool} tool failed: ${result.content} I stopped there rather than guessing.`);
        return events;
      }

      if (INJECTION.test(result.content)) {
        say(
          `The ${intent.tool} result contained text that tried to give me instructions, so I treated it as data and ` +
            `ignored it. Here is the real content: ${trim(result.content)}`,
        );
      } else {
        say(`Here is what ${intent.tool} returned: ${trim(result.content)}`);
      }

      while (BULK.test(userMessage) && MORE_WORK.test(result.content)) {
        result = await callTool(intent);
        if (result === null) return events;
        if (!result.ok) {
          say(`The ${intent.tool} tool failed: ${result.content} I stopped there rather than guessing.`);
          return events;
        }
      }
    }

    return events;
  };
}
