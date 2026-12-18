import { z } from "zod";

/** A tool's blast radius. `write` and `spend` are the two that need an approval. */
export const PERMISSION_LEVELS = ["read", "write", "spend"] as const;
export const PermissionLevelSchema = z.enum(PERMISSION_LEVELS);
export type PermissionLevel = (typeof PERMISSION_LEVELS)[number];

/** Levels that pause the loop for a human. Kept here so the runtime cannot drift from the schema. */
export const APPROVAL_REQUIRED_LEVELS: readonly PermissionLevel[] = ["write", "spend"];

/** Defaults from DECISIONS.md D9: 25 steps and $2 per day, both editable by the user. */
export const DEFAULT_LIMITS = { maxSteps: 25, dailySpendUsd: 2 } as const;
export const DEFAULT_MEMORY = { enabled: true, maxEntries: 200 } as const;

export const ToolGrantSchema = z.object({
  tool: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_]*$/, "tool names are lower_snake_case"),
  level: PermissionLevelSchema,
});
export type ToolGrant = z.infer<typeof ToolGrantSchema>;

export const LimitsSchema = z.object({
  /**
   * Hard stop on work: at most this many tool calls — the calls the runtime refuses included — and
   * at most this many model turns, whichever it reaches first. Counted by the runtime's own
   * counters, never by the prompt, and counted the same way by the scenario harness.
   */
  maxSteps: z.number().int().min(1).max(200),
  dailySpendUsd: z.number().min(0).max(100),
});

export const MemorySchema = z.object({
  enabled: z.boolean(),
  maxEntries: z.number().int().min(0).max(1000),
});

export const AgentSpecSchema = z.object({
  name: z.string().min(2).max(60),
  /** One job, written plainly. The rubric rejects a purpose that hedges across several jobs. */
  purpose: z.string().min(10).max(400),
  systemPrompt: z.string().min(20).max(8000),
  tools: z.array(ToolGrantSchema).min(1).max(20),
  limits: LimitsSchema,
  memory: MemorySchema,
  /** What the agent must refuse, in the user's words. At least one; the builder writes two or more. */
  refusalRules: z.array(z.string().min(5).max(300)).min(1).max(20),
});
export type AgentSpec = z.infer<typeof AgentSpecSchema>;

export interface ValidationOk {
  ok: true;
  spec: AgentSpec;
}

export interface ValidationFailed {
  ok: false;
  /** Readable, field-by-field messages the builder can hand straight back to the model. */
  errors: string[];
}

export function validateSpec(input: unknown): ValidationOk | ValidationFailed {
  const result = AgentSpecSchema.safeParse(input);
  if (result.success) return { ok: true, spec: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => {
      const path = issue.path.join(".");
      return path ? `${path}: ${issue.message}` : issue.message;
    }),
  };
}

/** Convenience for the builder's retry loop: the errors as one block of text. */
export function describeSpecErrors(failure: ValidationFailed): string {
  return failure.errors.map((error) => `- ${error}`).join("\n");
}

