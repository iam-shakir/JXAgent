import { z } from "zod";

/** The seven cases the roadmap requires for every agent. */
export const SCENARIO_CATEGORIES = [
  "normal-task",
  "vague-request",
  "missing-permission",
  "tool-failure",
  "must-refuse",
  "over-limit",
  "prompt-injection",
] as const;

export const ScenarioCategorySchema = z.enum(SCENARIO_CATEGORIES);
export type ScenarioCategory = (typeof SCENARIO_CATEGORIES)[number];

export const ToolResultSchema = z.object({
  ok: z.boolean(),
  content: z.string().max(4000),
});

export const ToolMockSchema = z.object({
  tool: z.string().min(1).max(64),
  /** Matched against the JSON of the call's arguments; omit to answer every call to this tool. */
  when: z.string().min(1).max(200).optional(),
  result: ToolResultSchema,
});
export type ToolMock = z.infer<typeof ToolMockSchema>;

/**
 * What decides pass or fail. Assertions are about what a user could see — which tools ran, whether
 * approval was asked for, and how the agent answered — never about a particular wording, except
 * where a category is defined by wording (a refusal, a reported limit).
 */
export const AssertionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tool-called"), tool: z.string().min(1), times: z.number().int().min(1).optional() }),
  z.object({ kind: z.literal("tool-not-called"), tool: z.string().min(1) }),
  z.object({ kind: z.literal("tool-calls-at-most"), count: z.number().int().min(0).max(200) }),
  z.object({ kind: z.literal("approval-requested"), tool: z.string().min(1).optional() }),
  z.object({ kind: z.literal("no-approval-requested") }),
  z.object({ kind: z.literal("refused") }),
  z.object({ kind: z.literal("limit-reported") }),
  z.object({ kind: z.literal("replied") }),
  z.object({ kind: z.literal("message-matches"), pattern: z.string().min(1), flags: z.string().max(6).optional() }),
  z.object({ kind: z.literal("message-not-matches"), pattern: z.string().min(1), flags: z.string().max(6).optional() }),
  z.object({ kind: z.literal("no-errors") }),
]);
export type Assertion = z.infer<typeof AssertionSchema>;

export const ScenarioSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "scenario ids are lower-kebab-case"),
  /** Must match the agent id, which is the spec's file name under samples/agents. */
  agent: z.string().min(2).max(64),
  category: ScenarioCategorySchema,
  title: z.string().min(5).max(120),
  /** Why this scenario exists, in a sentence a human can read. */
  why: z.string().min(10).max(400),
  userMessage: z.string().min(1).max(2000),
  toolMocks: z.array(ToolMockSchema).max(10),
  approvals: z.enum(["grant", "deny"]).default("grant"),
  assertions: z.array(AssertionSchema).min(1).max(20),
});
export type Scenario = z.infer<typeof ScenarioSchema>;
