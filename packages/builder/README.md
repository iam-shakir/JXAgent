# `@forge/builder`

Turns a plain-English idea into a valid `AgentSpec`.

- **Clarifying questions:** at most three, and only when the answer changes the design; the model
  asks them once, then the spec is due.
- **Validate and review:** every draft goes through `validateSpec` and `reviewSpec`. A failure feeds
  the exact validation errors and the must-fix rubric findings back to the model, at most three
  times; after that the builder throws `BuilderError` rather than looping.
- **The catalogue is the ceiling:** grants are constrained against the real `@forge/tools` catalogue
  before validation, so a generated spec cannot grant a tool that does not exist. Grants below a
  tool's own level are raised to the level the tool needs.
- **Models:** `createBuilderModel` returns the OpenAI-compatible client when a key is configured and
  `StubBuilderModel` when there is none. The stub needs no key and performs no network call, so the
  app and the tests run offline and deterministically.
- **Persistence:** pass an `AgentSpecStore` to persist a built spec (`save`) and later edits as a new
  version (`saveVersion`).
- **Live progress:** pass `onEvent` to `start`/`resume` to stream attempts, drafts, findings and the
  accepted spec as they happen.

```ts
const builder = new AgentBuilder({ model: createBuilderModel(), store });
const first = await builder.start(idea, { onEvent: (event) => stream(event) });
const outcome =
  first.kind === "questions" ? await builder.resume({ idea, answers, questions: first.questions }) : first;
if (outcome.kind === "spec") await builder.save(outcome.spec);
```

Scripts: `typecheck` (`tsc --noEmit`) and `test` (`node --import tsx --test src/*.test.ts`).
