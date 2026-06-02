# Worker Contract

Workers communicate through durable comments, events, run metadata, and structured JSON. The final answer is not enough; progress and decisions must be visible while the card is being worked.

## Roles

### triage

The triage role reads the card title, body, comments, prior events, and optional workspace metadata. It may update structured task fields and add comments/events. It must not write target workspace files.

Triage output must include:

```json
{
  "role": "triage",
  "spec": {
    "objective": "Concrete objective for the executor",
    "steps": ["Specific executor step"],
    "acceptance": ["Verifiable condition"],
    "risks": ["Known risk or ambiguity"],
    "suggested_workspace": "/absolute/path/or/null"
  },
  "comment": "Human-readable summary of the triage decision",
  "next_status": "todo"
}
```

Required fields:

- `spec.objective`
- `spec.steps`
- `spec.acceptance`
- `spec.risks`
- `spec.suggested_workspace`
- `comment`
- `next_status`

If triage cannot produce a safe execution spec, it must set `next_status` to `review_needed` or `blocked` and explain why in `comment`.

### executor

The executor role reads the triage spec, latest human comments, run context, and allowlisted workspace. It may mutate only the selected allowlisted workspace path.

Executor completion output must include:

```json
{
  "role": "executor",
  "completion": {
    "changed_files": ["README.md"],
    "commands_run": ["pnpm test"],
    "tests_run": ["pnpm test -> pass"],
    "findings": ["Important observation"],
    "created_cards": [],
    "risks": ["Residual risk"],
    "needs_review": false
  },
  "comment": "Human-readable summary of the execution result",
  "next_status": "done"
}
```

Required fields:

- `completion.changed_files`
- `completion.commands_run`
- `completion.tests_run`
- `completion.findings`
- `completion.created_cards`
- `completion.risks`
- `completion.needs_review`
- `comment`
- `next_status`

`next_status` may be `done`, `review_needed`, or `blocked`. `done` is allowed only when configured verification passed. `review_needed` is required for verification failure, non-zero Codex exit, malformed JSON, missing metadata, or human-inspection risks. `blocked` is required when retrying cannot progress without an external change.

## Event Stream

The worker runtime maps `codex exec --json` frames into task events. It must record:

- run start
- model/action/progress frames when available
- comments added by the worker
- stderr excerpts after redaction
- malformed JSON parse errors
- timeout events
- final status and completion metadata

## MCP Tool Boundary

MCP tools are worker communication tools, not arbitrary automation tools. They may show the current task, add a comment, heartbeat, complete, block, and read event logs. They must not expose unbounded child task creation, arbitrary file read/write, or dispatcher control in the MVP.
