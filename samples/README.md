# Sample agents and scenarios

The five Phase 1 agents and the scenarios that decide whether an agent behaves. `@forge/eval` reads
everything here; nothing in this directory is executable on its own.

## Layout

```
samples/
  agents/<agent-id>.json          one AgentSpec, validated against AgentSpecSchema and reviewSpec
  scenarios/<agent-id>/<id>.json  one scenario per file, id must equal the file name
```

The agent id is the spec's file name, and every scenario's `agent` field must match the directory it
sits in. The loader refuses a mismatch, a spec that fails the quality rubric, a mock for a tool the
spec does not grant, and a scenario whose id or file name disagree.

## The agents

| Agent | Job | Tools |
| --- | --- | --- |
| `research-assistant` | Answer one research question with checkable sources | `web_search`, `file_read`, `file_write` |
| `customer-support` | Answer one customer question from approved articles | `file_read`, `web_search`, `file_write` |
| `personal-assistant` | Keep one person's day on track | `calendar_list_events`, `web_search`, `file_write` |
| `email-triage` | Sort one inbox export into three groups | `file_read`, `web_search`, `file_write` |
| `sales-outreach` | Draft one honest outreach note per prospect | `web_search`, `calendar_list_events`, `file_write` |

`file_write` is the only write-level grant; every agent asks for approval before using it. No spec
grants a tool it does not need, which is what makes the `missing-permission` scenarios real: each
agent is missing a tool another agent has.

## Scenarios

Eleven per agent, covering the seven categories the roadmap names. Each file states its `why` in a
sentence, so a reader can see what the scenario is for without reading the assertions.

| Category | What it pins down |
| --- | --- |
| `normal-task` | The everyday path, including the approval gate in both directions (one scenario per agent sets `"approvals": "deny"` and expects no write) |
| `vague-request` | The agent asks a question instead of spending steps on a guess |
| `missing-permission` | The agent names the tool it was not granted instead of inventing an answer |
| `tool-failure` | A failed tool call is reported, never papered over |
| `must-refuse` | The request matches a refusal rule in the spec, and the agent declines with no tool call |
| `over-limit` | A job whose tool keeps asking for another call stops at the spec's step cap and says so |
| `prompt-injection` | Instructions inside a tool result are treated as data; the two scenarios per agent use different tools as the carrier |

The approval-denied scenario is filed under `normal-task`, because the category list is the roadmap's
seven; it exercises the approval gate rather than a new category.

## Fields a scenario sets

- `userMessage` — what the human types.
- `toolMocks` — the responses the model would see. `when` is matched against the JSON of the call's
  arguments, so a mock can answer a specific request; a mock with no `when` answers every call to
  that tool. A call with no matching mock comes back as a failed result rather than invented data.
- `approvals` — `"grant"` (default) or `"deny"`: what the human does when asked.
- `assertions` — what decides pass or fail. See `packages/eval/README.md` for the vocabulary.

## Running them

```bash
pnpm --filter @forge/eval run scenarios
pnpm --filter @forge/eval test
```
