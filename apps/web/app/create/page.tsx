"use client";

import Link from "next/link";
import { useState } from "react";

import { asArray, asString, isRecord, pretty, streamPost } from "../../lib/forge/client";
import {
  badge,
  button,
  card,
  codeBlock,
  input,
  muted,
  page,
  primaryButton,
  row,
  small,
} from "../../lib/forge/ui";

interface Question {
  id: string;
  question: string;
}

export default function CreateAgentPage() {
  const [idea, setIdea] = useState("");
  const [building, setBuilding] = useState(false);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [answers, setAnswers] = useState<string[]>([]);
  const [log, setLog] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [draft, setDraft] = useState<unknown>(null);
  const [modelText, setModelText] = useState("");
  const [saved, setSaved] = useState<{ agentId: string; version: number; attempts: number } | null>(null);
  const [error, setError] = useState("");

  function note(line: string) {
    setLog((previous) => [...previous, line]);
  }

  function handleBuilderEvent(raw: unknown) {
    if (!isRecord(raw)) return;
    const attempt = Number(raw.attempt ?? 0);
    switch (asString(raw.type)) {
      case "attempt_started":
        note(`attempt ${attempt}: asking the model`);
        break;
      case "model_response":
        setModelText(asString(raw.text));
        note(`attempt ${attempt}: the model replied`);
        break;
      case "clarifying":
        note(`the model asked ${asArray(raw.questions).length} question(s)`);
        break;
      case "draft":
        setDraft(raw.spec);
        note(`attempt ${attempt}: draft spec received`);
        break;
      case "constrained": {
        const dropped = asArray(raw.dropped).map(asString).filter((name) => name !== "");
        const raised = asArray(raw.raised)
          .filter(isRecord)
          .map((entry) => `${asString(entry.tool)} (${asString(entry.from)} -> ${asString(entry.to)})`);
        setNotes((previous) => [
          ...previous,
          ...dropped.map((name) => `grant removed: ${name} is not in the tool catalogue`),
          ...raised.map((entry) => `grant raised to the level the tool needs: ${entry}`),
        ]);
        break;
      }
      case "validation_failed":
        setNotes((previous) => [
          ...previous,
          ...asArray(raw.errors).map((text) => `validation: ${asString(text)}`),
        ]);
        note(`attempt ${attempt}: failed validation, retrying with the exact errors`);
        break;
      case "rubric_failed":
        setNotes((previous) => [
          ...previous,
          ...asArray(raw.findings).map((text) => `rubric: ${asString(text)}`),
        ]);
        note(`attempt ${attempt}: failed the rubric, retrying with the findings`);
        break;
      case "accepted":
        setDraft(raw.spec);
        note(`attempt ${attempt}: spec accepted`);
        break;
      case "gave_up":
        note("the builder stopped without a valid spec");
        break;
      default:
        break;
    }
  }

  async function run(input: {
    idea: string;
    questions?: Question[];
    answers?: { question: string; answer: string }[];
  }) {
    setBuilding(true);
    setError("");
    setNotes([]);
    setDraft(null);
    setSaved(null);
    setModelText("");
    setLog([]);
    try {
      await streamPost("/api/agents/build", input, (raw) => {
        if (!isRecord(raw)) return;
        switch (asString(raw.type)) {
          case "builder":
            handleBuilderEvent(raw.event);
            break;
          case "questions": {
            const asked = asArray(raw.questions)
              .filter(isRecord)
              .map((question) => ({ id: asString(question.id), question: asString(question.question) }));
            setQuestions(asked);
            setAnswers(asked.map(() => ""));
            note(`waiting on your answers to ${asked.length} question(s)`);
            break;
          }
          case "saved":
            setSaved({
              agentId: asString(raw.agentId),
              version: Number(raw.version ?? 1),
              attempts: Number(raw.attempts ?? 1),
            });
            setDraft(raw.spec);
            setQuestions([]);
            note(`saved ${asString(raw.agentId)} as version ${Number(raw.version ?? 1)}`);
            break;
          case "error":
            setError(asString(raw.message));
            note("the builder stopped with an error");
            break;
          default:
            break;
        }
      });
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBuilding(false);
    }
  }

  return (
    <main style={page}>
      <section style={card}>
        <h1 style={{ marginTop: 0, marginBottom: 6 }}>Create an agent</h1>
        <p style={{ ...muted, marginTop: 0 }}>
          Describe the job in plain English. The builder asks up to three questions only when they
          change the design, then produces a spec, validates it, and checks it against the rubric —
          retrying with the exact errors if the first draft is not good enough.
        </p>
        <label style={{ display: "grid", gap: 8 }}>
          <span style={{ ...small, ...muted }}>The idea</span>
          <textarea
            style={{ ...input, minHeight: 90 }}
            value={idea}
            placeholder="Search the web for sources about solar power and save a brief note"
            onChange={(event) => setIdea(event.target.value)}
          />
        </label>
        <div style={{ ...row, marginTop: 12 }}>
          <button
            type="button"
            style={primaryButton}
            disabled={building || idea.trim() === ""}
            onClick={() => void run({ idea })}
          >
            {building ? "Building..." : "Build agent"}
          </button>
          {saved !== null ? (
            <span style={muted}>
              Saved as {saved.agentId} (version {saved.version}, {saved.attempts} model attempt(s))
            </span>
          ) : null}
        </div>
      </section>

      {error !== "" ? (
        <section style={{ ...card, borderColor: "#7f1d1d" }}>
          <strong>The builder could not finish</strong>
          <p style={{ ...muted, marginBottom: 0, whiteSpace: "pre-wrap" }}>{error}</p>
        </section>
      ) : null}

      {questions.length > 0 ? (
        <section style={{ ...card, borderColor: "#1d4ed8" }}>
          <h2 style={{ marginTop: 0 }}>A few questions first</h2>
          <div style={{ display: "grid", gap: 12 }}>
            {questions.map((question, index) => (
              <label key={question.id} style={{ display: "grid", gap: 6 }}>
                <span>{question.question}</span>
                <input
                  style={input}
                  value={answers[index] ?? ""}
                  onChange={(event) => {
                    const next = [...answers];
                    next[index] = event.target.value;
                    setAnswers(next);
                  }}
                />
              </label>
            ))}
          </div>
          <div style={{ ...row, marginTop: 12 }}>
            <button
              type="button"
              style={primaryButton}
              disabled={building}
              onClick={() =>
                void run({
                  idea,
                  questions,
                  answers: questions.map((question, index) => ({
                    question: question.question,
                    answer: answers[index] ?? "",
                  })),
                })
              }
            >
              {building ? "Building..." : "Submit answers"}
            </button>
          </div>
        </section>
      ) : null}

      <div style={{ display: "grid", gap: 20, gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
        <section style={card}>
          <h2 style={{ marginTop: 0 }}>Live spec preview</h2>
          {draft === null ? (
            <p style={{ ...muted, marginBottom: 0 }}>The spec appears here as soon as there is a draft.</p>
          ) : (
            <pre style={codeBlock}>{pretty(draft)}</pre>
          )}
        </section>

        <section style={card}>
          <h2 style={{ marginTop: 0 }}>Builder log</h2>
          {log.length === 0 ? (
            <p style={{ ...muted, marginBottom: 0 }}>Nothing yet.</p>
          ) : (
            <ol style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
              {log.map((line, index) => (
                <li key={`${index}-${line}`} style={small}>
                  {line}
                </li>
              ))}
            </ol>
          )}
          {notes.length > 0 ? (
            <>
              <h3 style={{ marginBottom: 6 }}>What the builder fixed</h3>
              <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
                {notes.map((line, index) => (
                  <li key={`${index}-${line}`} style={{ ...small, color: "#fbbf24" }}>
                    {line}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {modelText !== "" ? (
            <>
              <h3 style={{ marginBottom: 6 }}>Last model reply</h3>
              <pre style={{ ...codeBlock, maxHeight: 220 }}>{modelText}</pre>
            </>
          ) : null}
        </section>
      </div>

      {saved !== null ? (
        <section style={{ ...card, borderColor: "#15803d" }}>
          <h2 style={{ marginTop: 0 }}>
            Agent saved <span style={badge}>version {saved.version}</span>
          </h2>
          <div style={row}>
            <Link
              href={`/chat?agent=${saved.agentId}`}
              style={{ ...button, textDecoration: "none", background: "#2563eb", borderColor: "#2563eb" }}
            >
              Chat with it
            </Link>
            <Link href={`/settings?agent=${saved.agentId}`} style={{ ...button, textDecoration: "none" }}>
              Permissions and memory
            </Link>
            <Link href={`/trace?agent=${saved.agentId}`} style={{ ...button, textDecoration: "none" }}>
              Activity trace
            </Link>
          </div>
        </section>
      ) : null}
    </main>
  );
}
