import type { FormEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import type { Task, TaskStatus } from "@codex-kanban/core";
import {
  addDashboardComment,
  createDashboardTask,
  listDashboardTasks,
  loadCardDetail,
  moveDashboardTask,
  runDashboardDispatch,
  runtimeConfig
} from "./api-client.js";
import { CardDetailPanel } from "./CardDetailPanel.js";
import type { CardDetail, RuntimeConfig } from "./client-types.js";
import { DASHBOARD_COLUMNS } from "./ui-state.js";

const config: RuntimeConfig = runtimeConfig();

export function App(): React.JSX.Element {
  const [tasks, setTasks] = useState<readonly Task[]>([]);
  const [selected, setSelected] = useState<CardDetail | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [comment, setComment] = useState("");
  const [notice, setNotice] = useState("Loading board");

  useEffect(() => {
    void refreshBoard(null);
  }, []);

  const grouped = useMemo(
    () =>
      DASHBOARD_COLUMNS.map((column) => ({
        ...column,
        tasks: tasks.filter((task) => task.status === column.status)
      })),
    [tasks]
  );

  async function refreshBoard(selectTaskId: string | null): Promise<void> {
    const response = await listDashboardTasks(config);
    setTasks(response.tasks);
    const nextId = selectTaskId ?? selected?.task.id ?? response.tasks[0]?.id ?? null;
    if (nextId) {
      setSelected(await loadCardDetail(config, nextId));
    } else {
      setSelected(null);
    }
    setNotice("Board synced");
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const detail = await createDashboardTask(config, { title, body });
    setTitle("");
    setBody("");
    await refreshBoard(detail.task.id);
    setNotice("Task created");
  }

  async function handleMove(task: Task, to: TaskStatus): Promise<void> {
    const detail = await moveDashboardTask(config, task.id, { to, message: `dashboard moved to ${to}` });
    await refreshBoard(detail.task.id);
    setNotice(`Moved to ${to}`);
  }

  async function handleComment(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!selected || comment.trim().length === 0) {
      return;
    }
    const detail = await addDashboardComment(config, selected.task.id, { body: comment });
    setComment("");
    await refreshBoard(detail.task.id);
    setNotice("Comment added");
  }

  async function handleDispatch(): Promise<void> {
    const response = await runDashboardDispatch(config);
    const processed = response.processed[0];
    await refreshBoard(processed?.taskId ?? selected?.task.id ?? null);
    setNotice(processed ? `${processed.role} dispatch finished: ${processed.finalStatus}` : "No eligible cards");
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">Codex Kanban</p>
          <h1>Board</h1>
        </div>
        <button className="primary-button" onClick={handleDispatch} type="button">
          Run dispatch
        </button>
      </header>

      <section className="workbench">
        <form className="task-form" onSubmit={handleCreate}>
          <label>
            <span>Title</span>
            <input name="title" onChange={(event) => setTitle(event.target.value)} required value={title} />
          </label>
          <label>
            <span>Body</span>
            <textarea name="body" onChange={(event) => setBody(event.target.value)} required value={body} />
          </label>
          <button type="submit">Create</button>
        </form>
        <p className="notice" role="status">
          {notice}
        </p>
      </section>

      <section className="board-grid" aria-label="Kanban board">
        {grouped.map((column) => (
          <article className="board-column" key={column.status}>
            <header>
              <h2>{column.label}</h2>
              <span>{column.tasks.length}</span>
            </header>
            <div className="card-list">
              {column.tasks.map((task) => (
                <TaskCard key={task.id} onMove={handleMove} onSelect={selectTask} selectedId={selected?.task.id} task={task} />
              ))}
            </div>
          </article>
        ))}
      </section>

      <aside className="detail-panel" aria-label="Card detail">
        {selected ? <CardDetailPanel detail={selected} onComment={handleComment} onCommentText={setComment} value={comment} /> : null}
      </aside>
    </main>
  );

  async function selectTask(taskId: string): Promise<void> {
    setSelected(await loadCardDetail(config, taskId));
  }
}

interface TaskCardProps {
  readonly task: Task;
  readonly selectedId: string | undefined;
  readonly onSelect: (taskId: string) => Promise<void>;
  readonly onMove: (task: Task, to: TaskStatus) => Promise<void>;
}

function TaskCard(props: TaskCardProps): React.JSX.Element {
  const nextMoves = moveTargets(props.task.status);
  return (
    <article className={props.selectedId === props.task.id ? "task-card selected" : "task-card"}>
      <button className="card-open" onClick={() => void props.onSelect(props.task.id)} type="button">
        <strong>{props.task.title}</strong>
        <span>{props.task.body}</span>
      </button>
      <div className="card-actions">
        {nextMoves.map((status) => (
          <button data-testid={`move-${status}`} key={status} onClick={() => void props.onMove(props.task, status)} type="button">
            {statusLabel(status)}
          </button>
        ))}
      </div>
    </article>
  );
}

function moveTargets(status: TaskStatus): readonly TaskStatus[] {
  if (status === "backlog") {
    return ["triage"];
  }
  if (status === "done" || status === "review_needed" || status === "blocked") {
    return ["todo"];
  }
  return [];
}

function statusLabel(status: TaskStatus): string {
  return status === "review_needed" ? "Review" : status.charAt(0).toUpperCase() + status.slice(1).replaceAll("_", " ");
}
