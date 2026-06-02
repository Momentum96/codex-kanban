import type { FormEvent } from "react";
import type { CardDetail } from "./client-types.js";
import { eventLabel, runSummary, specFromTask } from "./detail-format.js";

export interface CardDetailPanelProps {
  readonly detail: CardDetail;
  readonly value: string;
  readonly onComment: (event: FormEvent<HTMLFormElement>) => Promise<void>;
  readonly onCommentText: (value: string) => void;
}

export function CardDetailPanel(props: CardDetailPanelProps): React.JSX.Element {
  const spec = specFromTask(props.detail.task);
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
      {summary ? <List title="Tests" values={summary.testsRun} /> : null}
      {summary ? <List title="Findings" values={summary.findings} /> : null}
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
