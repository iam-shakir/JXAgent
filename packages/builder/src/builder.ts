import type { PermissionLevel, AgentSpecStore, AgentSpec, RubricReport } from "@forge/agent-spec";
import { fixesFor, reviewSpec, validateSpec } from "@forge/agent-spec";
import type { ModelClient, ModelMessage, ModelRequest } from "@forge/agent-runtime";

import { constrainGrants, createToolCatalogue, type ToolCatalogue } from "./catalogue";
import { messageOf } from "./json";
import {
  answersMessage,
  builderSystemPrompt,
  feedbackMessage,
  ideaMessage,
  parseBuilderReply,
  SPEC_NOW_TEXT,
  type ClarifyAnswer,
  type ClarifyingQuestion,
} from "./prompt";

/** One draft plus three retries, which is the cap in the brief. */
export const MAX_BUILD_ATTEMPTS = 4;

export interface BuildFailure {
  attempts: number;
  errors: string[];
  findings: string[];
}

/**
 * Thrown instead of looping when the model cannot produce a spec that validates and passes the
 * rubric within the attempt cap. It carries the last errors and findings so a screen can show why.
 */
export class BuilderError extends Error {
  readonly attempts: number;
  readonly errors: string[];
  readonly findings: string[];

  constructor(failure: BuildFailure) {
    const details = [
      failure.errors.length > 0
        ? `Validation errors:\n${failure.errors.map((error) => `  - ${error}`).join("\n")}`
        : undefined,
      failure.findings.length > 0
        ? `Unmet must-fix findings:\n${failure.findings.map((finding) => `  - ${finding}`).join("\n")}`
        : undefined,
    ]
      .filter((section): section is string => section !== undefined)
      .join("\n");
    super(
      `the builder could not produce a valid spec after ${failure.attempts} attempts` +
        (details === "" ? "." : `:\n${details}`),
    );
    this.name = "BuilderError";
    this.attempts = failure.attempts;
    this.errors = failure.errors;
    this.findings = failure.findings;
  }
}

export type BuilderEvent =
  | { type: "attempt_started"; attempt: number }
  | { type: "model_response"; attempt: number; text: string }
  | { type: "clarifying"; attempt: number; questions: ClarifyingQuestion[] }
  | { type: "draft"; attempt: number; spec: unknown }
  | {
      type: "constrained";
      attempt: number;
      dropped: string[];
      raised: { tool: string; from: PermissionLevel; to: PermissionLevel }[];
    }
  | { type: "validation_failed"; attempt: number; errors: string[] }
  | { type: "rubric_failed"; attempt: number; findings: string[] }
  | {
      type: "accepted";
      attempt: number;
      spec: AgentSpec;
      report: RubricReport;
      dropped: string[];
      raised: { tool: string; from: PermissionLevel; to: PermissionLevel }[];
    }
  | { type: "gave_up"; attempts: number; errors: string[]; findings: string[] };

export type BuildOutcome =
  | { kind: "questions"; questions: ClarifyingQuestion[] }
  | {
      kind: "spec";
      spec: AgentSpec;
      attempts: number;
      report: RubricReport;
      dropped: string[];
      raised: { tool: string; from: PermissionLevel; to: PermissionLevel }[];
    };

export interface BuilderHooks {
  /** Called as the draft is produced, so a screen can show the spec before it is finished. */
  onEvent?: (event: BuilderEvent) => void;
}

export interface BuilderOptions {
  model: ModelClient;
  /** Defaults to the real tool catalogue, so a spec can never name a tool that does not exist. */
  catalogue?: ToolCatalogue;
  /** When given, `save`/`saveVersion` persist through it. */
  store?: AgentSpecStore;
  maxAttempts?: number;
}

/**
 * Turns a plain-English idea into a valid `AgentSpec`.
 *
 * The model proposes; this class decides. Every draft is constrained to the real tool catalogue,
 * validated by `validateSpec`, and reviewed by `reviewSpec`. A draft that fails either is fed back
 * with the exact errors and findings and retried, at most three times.
 */
export class AgentBuilder {
  private readonly model: ModelClient;
  private readonly catalogue: ToolCatalogue;
  private readonly store: AgentSpecStore | undefined;
  private readonly maxAttempts: number;

  constructor(options: BuilderOptions) {
    this.model = options.model;
    this.catalogue = options.catalogue ?? createToolCatalogue();
    this.store = options.store;
    this.maxAttempts = options.maxAttempts ?? MAX_BUILD_ATTEMPTS;
  }

  get toolCatalogue(): ToolCatalogue {
    return this.catalogue;
  }

  /** First pass: the model either asks up to three questions, or produces a spec. */
  async start(idea: string, hooks: BuilderHooks = {}): Promise<BuildOutcome> {
    return this.attemptLoop({
      conversation: [{ role: "user", content: ideaMessage(idea) }],
      allowQuestions: true,
      hooks,
    });
  }

  /** Second pass: the answers are in, so the model must produce the spec. */
  async resume(
    input: { idea: string; answers: readonly ClarifyAnswer[]; questions?: readonly ClarifyingQuestion[] },
    hooks: BuilderHooks = {},
  ): Promise<BuildOutcome> {
    const asked: ClarifyingQuestion[] =
      input.questions !== undefined
        ? [...input.questions]
        : input.answers.map((answer, index) => ({ id: `q${index + 1}`, question: answer.question }));
    return this.attemptLoop({
      conversation: [
        { role: "user", content: ideaMessage(input.idea) },
        { role: "assistant", content: JSON.stringify({ kind: "clarify", questions: asked }) },
        { role: "user", content: answersMessage(input.answers) },
      ],
      allowQuestions: false,
      hooks,
    });
  }

  /** Persists a new agent through the store, as version 1. */
  async save(spec: AgentSpec, note?: string): Promise<{ id: string; version: number }> {
    return this.requireStore().create(spec, note);
  }

  /** Persists an edited spec as the next version of an existing agent. */
  async saveVersion(id: string, spec: AgentSpec, note?: string): Promise<{ version: number }> {
    return this.requireStore().update(id, spec, note);
  }

  private requireStore(): AgentSpecStore {
    if (this.store === undefined) {
      throw new Error("this AgentBuilder was built without a store, so it cannot persist a spec");
    }
    return this.store;
  }

  private async attemptLoop(input: {
    conversation: ModelMessage[];
    allowQuestions: boolean;
    hooks: BuilderHooks;
  }): Promise<BuildOutcome> {
    const conversation = [...input.conversation];
    const emit = input.hooks.onEvent ?? ((): void => {});
    const catalogueNames = this.catalogue.names();
    let errors: string[] = [];
    let findings: string[] = [];
    let dropped: string[] = [];
    let raised: { tool: string; from: PermissionLevel; to: PermissionLevel }[] = [];

    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      emit({ type: "attempt_started", attempt });
      const request: ModelRequest = {
        system: builderSystemPrompt(this.catalogue),
        messages: [...conversation],
        tools: [],
      };
      const response = await this.model.complete(request);
      const text = response.kind === "text" ? response.text : (response.text ?? "");
      emit({ type: "model_response", attempt, text });

      let reply;
      try {
        reply = parseBuilderReply(text);
      } catch (error) {
        errors = [messageOf(error)];
        findings = [];
        dropped = [];
        raised = [];
        emit({ type: "validation_failed", attempt, errors: [...errors] });
        conversation.push({ role: "assistant", content: text });
        conversation.push({ role: "user", content: this.retryMessage({ errors, findings, dropped, raised, catalogueNames }) });
        continue;
      }

      if (reply.kind === "clarify") {
        if (input.allowQuestions && attempt === 1) {
          emit({ type: "clarifying", attempt, questions: reply.questions });
          return { kind: "questions", questions: reply.questions };
        }
        errors = ["the reply asked more clarifying questions after the spec was due"];
        findings = [];
        dropped = [];
        raised = [];
        emit({ type: "validation_failed", attempt, errors: [...errors] });
        conversation.push({ role: "assistant", content: text });
        conversation.push({ role: "user", content: this.retryMessage({ errors, findings, dropped, raised, catalogueNames }) });
        continue;
      }

      emit({ type: "draft", attempt, spec: reply.spec });
      const constraint = constrainGrants(reply.spec, this.catalogue);
      dropped = constraint.dropped;
      raised = constraint.raised;
      if (dropped.length > 0 || raised.length > 0) {
        emit({ type: "constrained", attempt, dropped: [...dropped], raised: [...raised] });
      }

      const validation = validateSpec(constraint.candidate);
      if (!validation.ok) {
        errors = validation.errors;
        findings = [];
        emit({ type: "validation_failed", attempt, errors: [...errors] });
        conversation.push({ role: "assistant", content: text });
        conversation.push({ role: "user", content: this.retryMessage({ errors, findings, dropped, raised, catalogueNames }) });
        continue;
      }

      const report = reviewSpec(validation.spec);
      if (!report.passed) {
        findings = fixesFor(report);
        errors = [];
        emit({ type: "rubric_failed", attempt, findings: [...findings] });
        conversation.push({ role: "assistant", content: text });
        conversation.push({ role: "user", content: this.retryMessage({ errors, findings, dropped, raised, catalogueNames }) });
        continue;
      }

      emit({
        type: "accepted",
        attempt,
        spec: validation.spec,
        report,
        dropped: [...dropped],
        raised: [...raised],
      });
      return { kind: "spec", spec: validation.spec, attempts: attempt, report, dropped, raised };
    }

    emit({ type: "gave_up", attempts: this.maxAttempts, errors: [...errors], findings: [...findings] });
    throw new BuilderError({ attempts: this.maxAttempts, errors, findings });
  }

  private retryMessage(input: {
    errors: string[];
    findings: string[];
    dropped: string[];
    raised: { tool: string; from: PermissionLevel; to: PermissionLevel }[];
    catalogueNames: string[];
  }): string {
    const feedback = feedbackMessage({
      errors: input.errors,
      findings: input.findings,
      dropped: input.dropped,
      raised: input.raised.map((entry) => ({ tool: entry.tool, from: entry.from, to: entry.to })),
      catalogueNames: input.catalogueNames,
    });
    return `${feedback}\n${SPEC_NOW_TEXT}`;
  }
}
