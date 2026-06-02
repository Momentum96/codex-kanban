# State Machine

The board state machine is explicit. Every status change must pass through `@codex-kanban/core`, append a `task_events` row, and preserve old comments and run history.

## Statuses

- `backlog`: human-created rough card, not yet analyzed.
- `triage`: card is ready for Codex triage.
- `todo`: card has enough detail for execution.
- `running`: a dispatcher has claimed the card and created a run.
- `done`: executor completed the task and verification passed.
- `review_needed`: executor finished or failed in a way that requires human review or more instructions.
- `blocked`: executor cannot make progress without an external change.
- `archived`: card is hidden from active work but remains durable.

## Allowed Transitions

- `backlog -> triage`: human asks Codex to analyze a rough card.
- `triage -> running`: dispatcher claims a triage card for the triage worker.
- `running -> todo`: triage worker writes a concrete spec and hands off to execution.
- `running -> review_needed`: triage or executor finds ambiguity, failure, or verification evidence that needs a human.
- `running -> blocked`: worker cannot proceed because a hard blocker exists.
- `todo -> running`: dispatcher claims a concrete task for executor work.
- `running -> done`: executor completed the task and verification passed.
- `done -> todo`: human adds follow-up instructions to already completed work.
- `review_needed -> todo`: human adds review instructions and asks the executor to retry.
- `blocked -> todo`: human removes the blocker and asks the executor to retry.
- `non-running -> archived`: human archives any card that is not currently claimed.

## Forbidden Transitions

- Direct `backlog -> todo` is forbidden because triage must create a concrete spec first.
- Direct `todo -> done` is forbidden because executor verification must run in a run.
- Direct `running -> archived` is forbidden because active runs must finish, cancel, block, or need review first.
- Direct `done -> running` is forbidden; the human must move `done -> todo` with a new comment so the retry has instructions.

## Dispatch Semantics

Moving a card does not synchronously execute Codex. A status move records intent, and a dispatcher claims eligible `triage` or `todo` cards asynchronously. CLI one-shot dispatch is allowed for deterministic QA.

## Done, Review Needed, And Blocked Criteria

`done` requires successful worker completion metadata and passing verification evidence. `review_needed` is used when work produced output but verification failed, ambiguity remains, a non-zero Codex exit occurred, malformed JSON was captured, or the user needs to inspect risk. `blocked` is used when the worker identifies an external dependency that retrying cannot fix without human or environment change.
