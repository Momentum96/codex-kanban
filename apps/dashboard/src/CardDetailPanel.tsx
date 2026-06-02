import type { FormEvent } from "react";
import type { TaskStatus } from "@codex-kanban/core";
import type { CardDetail } from "./client-types.js";
import { eventLabel, runSummary, specFromTask } from "./detail-format.js";

export interface CardDetailPanelProps {
  readonly detail: CardDetail;
  readonly value: string;
  readonly retryComment: string;
  readonly retryError: string;
  readonly onComment: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  readonly onCommentText: (value: string) => void;
  readonly onCancelRun: () => Promise<void>;
  readonly onRetry: () => Promise<void>;
  readonly onRetryCommentText: (value: string) => void;
}

export function CardDetailPanel(props: CardDetailPanelProps): React.JSX.Element {
  const spec = specFromTask(props.detail.task);
  const isRunning = props.detail.task.status === "running";
  const canRetry = retryableStatuses.has(props.detail.task.status);
  const tailRun = props.detail.runs.at(-1) ?? null;

  return (
    <div className="detail-stack">
      <div>
        <p className="eyebrow">{props.detail.task.status}</p>
        <h2>{props.detail.task.title}</h2>
        <p>{props.detail.task.body}</p>
      </div>

      <section>
        <h3>Spec</h3>
        {spec ? (
          <div className="spec-box">
            <p>{spec.objective}</p>
            <List title="Steps" values={spec.steps} />
            <List title="Acceptance" values={spec.acceptance} />
            <List title="Risks" values={spec.risks} />
          </div>
        ) : (
          <p className="muted">No triage spec yet.</p>
        )}
      </section>

      <section>
        <h3>Timeline</h3>
        <ol className="timeline">
          {props.detail.events.map((event) => (
            <li key={event.id}>
              <span>{event.type}</span>
              <p>{eventLabel(event)}</p>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h3>Runs</h3>
        <div className="run-list">
          {props.detail.runs.map((run) => (
            <RunCard key={run.id} run={run} />
          ))}
        </div>
      </section>

      <section className="run-controls">
        <h3>Review loop</h3>
        {isRunning ? (
          <button className="warning-button" onClick={() => void props.onCancelRun()} type="button">
            Cancel run
          </button>
        ) : null}
        {canRetry ? (
          <form className="retry-form" onSubmit={(event) => void handleRetrySubmit(event, props.onRetry)}>
            <label>
              <span>Retry comment</span>
              <textarea
                name="retryComment"
                onChange={(event) => props.onRetryCommentText(event.target.value)}
                placeholder="try smaller scope"
                value={props.retryComment}
              />
            </label>
            {props.retryError ? <p className="error-text">{props.retryError}</p> : null}
            <button type="submit">Retry</button>
          </form>
        ) : (
          <p className="muted">Retry is available for Done, Review Needed, or Blocked cards.</p>
        )}
      </section>

      <section className="run-tail">
        <h3>Run tail</h3>
        {tailRun ? <RunTail run={tailRun} /> : <p className="muted">No run tail yet.</p>}
      </section>

      <form className="comment-form" onSubmit={(event) => void props.onComment(event)}>
        <label>
          <span>Comment</span>
          <textarea name="comment" onChange={(event) => props.onCommentText(event.target.value)} value={props.value} />
        </label>
        <button type="submit">Comment</button>
      </form>
    </div>
  );
}

function RunCard({ run }: { readonly run: CardDetail["runs"][number] }): React.JSX.Element {
  const summary = runSummary(run);
  return (
    <article className="run-card">
      <strong>
        {run.role} / {run.status}
      </strong>
      <span>{run.id}</span>
      <div className="run-metadata">
        <span>Started: {run.started_at}</span>
        <span>Heartbeat: {run.heartbeat_at ?? "none"}</span>
        <span>Finished: {run.finished_at ?? "pending"}</span>
      </div>
      {summary ? <List title="Tests" values={summary.testsRun} /> : null}
      {summary ? <List title="Findings" values={summary.findings} /> : null}
    </article>
  );
}

function RunTail({ run }: { readonly run: CardDetail["runs"][number] }): React.JSX.Element {
  const summary = runSummary(run);
  return (
    <article className="run-card run-tail-card">
      <strong>
        {run.role} / {run.status}
      </strong>
      <p>{run.heartbeat_at ? `Heartbeat at ${run.heartbeat_at}` : `Started at ${run.started_at}`}</p>
      {summary ? <List title="Commands" values={summary.commandsRun} /> : null}
      {summary ? <List title="Changed files" values={summary.changedFiles} /> : null}
    </article>
  );
}

function List({ title, values }: { readonly title: string; readonly values: readonly string[] }): React.JSX.Element | null {
  if (values.length === 0) {
    return null;
  }
  return (
    <div className="mini-list">
      <strong>{title}</strong>
      <ul>
        {values.map((value) => (
          <li key={value}>{value}</li>
        ))}
      </ul>
    </div>
  );
}

async function handleRetrySubmit(event: FormEvent<HTMLFormElement>, onRetry: () => Promise<void>): Promise<void> {
  event.preventDefault();
  await onRetry();
}

const retryableStatuses = new Set<TaskStatus>(["done", "review_needed", "blocked"]);
