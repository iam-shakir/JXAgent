import { sseResponse } from "../../../../lib/forge/sse";
import { objectArrayField, readJsonObject, stringField } from "../../../../lib/forge/body";
import { forgeRegistry } from "../../../../lib/forge/registry";
import { BuilderError, type ClarifyAnswer, type ClarifyingQuestion } from "@forge/builder";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Builds a spec from an idea and streams the builder's progress: each attempt, each draft, the
 * rubric findings, and finally the saved agent. Answers to the clarifying questions come back to
 * this same route, which resumes the build.
 */
export async function POST(request: Request): Promise<Response> {
  const registry = forgeRegistry();
  const body = await readJsonObject(request);
  if (body === undefined) return Response.json({ error: "expected a JSON body" }, { status: 400 });

  const idea = stringField(body, "idea");
  if (idea === "") return Response.json({ error: "an idea is required" }, { status: 400 });

  const answers: ClarifyAnswer[] = objectArrayField(body, "answers")
    .map((entry) => ({ question: stringField(entry, "question"), answer: stringField(entry, "answer") }))
    .filter((entry) => entry.answer !== "");
  const questions: ClarifyingQuestion[] = objectArrayField(body, "questions")
    .map((entry, index) => ({
      id: stringField(entry, "id") === "" ? `q${index + 1}` : stringField(entry, "id"),
      question: stringField(entry, "question"),
    }))
    .filter((entry) => entry.question !== "");

  return sseResponse(request, (session) => {
    void (async () => {
      const builder = registry.builder();
      const hooks = { onEvent: (event: unknown) => session.send({ type: "builder", event }) };
      try {
        const outcome =
          answers.length > 0
            ? await builder.resume(
                { idea, answers, ...(questions.length > 0 ? { questions } : {}) },
                hooks,
              )
            : await builder.start(idea, hooks);

        if (outcome.kind === "questions") {
          session.send({ type: "questions", questions: outcome.questions });
          return;
        }
        const saved = await builder.save(outcome.spec, `built from: ${idea.slice(0, 80)}`);
        session.send({
          type: "saved",
          agentId: saved.id,
          version: saved.version,
          attempts: outcome.attempts,
          spec: outcome.spec,
          dropped: outcome.dropped,
          report: outcome.report,
        });
      } catch (error) {
        session.send({
          type: "error",
          message: error instanceof Error ? error.message : String(error),
          ...(error instanceof BuilderError
            ? { attempts: error.attempts, errors: error.errors, findings: error.findings }
            : {}),
        });
      } finally {
        session.close();
      }
    })();
  });
}
