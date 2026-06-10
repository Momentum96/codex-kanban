import type { DragEvent, FormEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Task, TaskStatus } from "@codex-kanban/core";
import {
  addDashboardComment,
  cancelDashboardRun,
  createDashboardTask,
  listDashboardTasks,
  moveDashboardTask,
  retryDashboardTask,
  runtimeConfig,
  streamDashboardTaskEvents
} from "./api-client.js";
import { BoardControls, type CreateTarget } from "./BoardControls.js";
import { CardDetailPanel } from "./CardDetailPanel.js";
import { SettingsPanel } from "./SettingsPanel.js";
import { TaskCard } from "./TaskCard.js";
import type { CardDetail, RuntimeConfig } from "./client-types.js";
import { deleteDashboardTask } from "./task-delete-client.js";
import { loadExistingCardDetail } from "./task-detail-client.js";
import { DASHBOARD_COLUMNS, canCreateInColumn, dashboardShellSummary } from "./ui-state.js";

const config: RuntimeConfig = runtimeConfig();

export function App(): React.JSX.Element {
  const [tasks, setTasks] = useState<readonly Task[]>([]);
  const [selected, setSelected] = useState<CardDetail | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createTarget, setCreateTarget] = useState<CreateTarget>("backlog");
  const [comment, setComment] = useState("");
  const [retryComment, setRetryComment] = useState("");
  const [retryError, setRetryError] = useState("");
  const [notice, setNotice] = useState("Loading board");
  const [searchQuery, setSearchQuery] = useState("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [liveStreamText, setLiveStreamText] = useState("");
  const [detailOpen, setDetailOpen] = useState(false);
  const selectedTaskIdRef = useRef<string | null>(null);
  const shell = dashboardShellSummary();
  const visibleDetail = detailOpen ? selected : null;

  useEffect(() => {
    void refreshBoard(null);
  }, []);

  useEffect(() => {
    selectedTaskIdRef.current = selected?.task.id ?? null;
  }, [selected?.task.id]);

  useEffect(() => {
    const interval = setInterval(() => {
      void refreshBoard(selectedTaskIdRef.current);
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!selected || selected.task.status !== "running") {
      setLiveStreamText("");
      return;
    }
    setLiveStreamText("");
    return streamDashboardTaskEvents(config, selected.task.id, (event) => {
      if (event.type === "codex_progress" && event.message) {
        setLiveStreamText(event.message);
      }
    });
  }, [selected?.task.id, selected?.task.status]);

  const visibleTasks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (query.length === 0) {
      return tasks;
    }
    return tasks.filter((task) => task.title.toLowerCase().includes(query) || task.body.toLowerCase().includes(query));
  }, [searchQuery, tasks]);

  const grouped = useMemo(
    () =>
      DASHBOARD_COLUMNS.map((column) => ({
        ...column,
        tasks: visibleTasks.filter((task) => task.status === column.status)
      })),
    [visibleTasks]
  );

  async function refreshBoard(selectTaskId: string | null): Promise<void> {
    const response = await listDashboardTasks(config);
    setTasks(response.tasks);
    const nextId = selectTaskId ?? selectedTaskIdRef.current ?? response.tasks[0]?.id ?? null;
    if (nextId) {
      setSelected(await loadExistingCardDetail(config, nextId));
    } else {
      setSelected(null);
    }
    setNotice("Board synced");
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const detail = await createDashboardTask(config, { title, body });
    const selectedId = detail.task.id;
    if (createTarget === "triage") {
      await moveDashboardTask(config, detail.task.id, { to: "triage", message: "dashboard queued for triage" });
    }
    setTitle("");
    setBody("");
    setCreateOpen(false);
    await refreshBoard(selectedId);
    setNotice(createTarget === "triage" ? "Triage started" : "Task created");
  }

  async function handleDrop(event: DragEvent<HTMLElement>, to: TaskStatus): Promise<void> {
    event.preventDefault();
    const taskId = event.dataTransfer.getData("text/plain");
    const task = tasks.find((candidate) => candidate.id === taskId);
    if (!task || task.status === to) {
      return;
    }
    const detail = await moveDashboardTask(config, task.id, { to, message: `dashboard dragged to ${to}` });
    await refreshBoard(detail.task.id);
    setNotice(to === "triage" ? "Triage started" : to === "todo" ? "Executor started" : `Moved to ${to}`);
  }

  function handleDragStart(taskId: string, event: DragEvent<HTMLElement>): void {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", taskId);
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

  async function handleCancelRun(): Promise<void> {
    if (!selected || selected.task.status !== "running") {
      return;
    }
    if (!window.confirm("Cancel this running task and mark it for review?")) {
      return;
    }
    const detail = await cancelDashboardRun(config, selected.task.id);
    await refreshBoard(detail.task.id);
    setNotice("Run cancelled");
  }

  async function handleRetryRun(): Promise<void> {
    if (!selected || !retryableStatuses.has(selected.task.status)) {
      return;
    }
    const trimmed = retryComment.trim();
    if (trimmed.length === 0) {
      setRetryError("Retry requires a new instruction comment.");
      return;
    }
    if (!window.confirm("Retry this card with the new review comment?")) {
      return;
    }
    const detail = await retryDashboardTask(config, selected.task.id, { comment: trimmed });
    setRetryComment("");
    setRetryError("");
    await refreshBoard(detail.task.id);
    setNotice("Retry started");
  }

  async function handleDeleteTask(): Promise<void> {
    if (!selected || !window.confirm("Delete this card permanently?")) {
      return;
    }
    await deleteDashboardTask(config, selected.task.id);
    const response = await listDashboardTasks(config);
    selectedTaskIdRef.current = null;
    setSelected(null);
    setDetailOpen(false);
    setTasks(response.tasks);
    setNotice("Card deleted");
  }

  return (
    <main className={visibleDetail ? "app-shell detail-visible" : "app-shell detail-hidden"}>
      <header className="topbar">
        <div>
          <p className="eyebrow">Codex</p>
          <h1>{shell.title}</h1>
        </div>
      </header>

      <BoardControls
        body={body}
        createOpen={createOpen}
        createTarget={createTarget}
        notice={notice}
        onBodyChange={setBody}
        onClearFilters={() => setSearchQuery("")}
        onCreateSubmit={handleCreate}
        onOpenCreate={openCreateForm}
        onRefresh={() => refreshBoard(selectedTaskIdRef.current)}
        onSearchQueryChange={setSearchQuery}
        onSettingsToggle={() => setSettingsOpen((current) => !current)}
        onTargetChange={setCreateTarget}
        onTitleChange={setTitle}
        searchQuery={searchQuery}
        settingsOpen={settingsOpen}
        title={title}
      />

      <section className="board-grid" aria-label="Kanban board">
        {grouped.map((column) => (
          <article className="board-column" key={column.status}>
            <header>
              <h2>{column.label}</h2>
              <div className="column-tools">
                <span>{column.tasks.length}</span>
                {canCreateInColumn(column.status) ? (
                  <button aria-label={`Create in ${column.label}`} onClick={() => openCreateForm(column.status)} type="button">
                    +
                  </button>
                ) : null}
              </div>
            </header>
            <div
              aria-label={`${column.label} cards`}
              className="card-list"
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
              }}
              onDrop={(event) => void handleDrop(event, column.status)}
              role="region"
              tabIndex={0}
            >
              {column.tasks.map((task) => (
                <TaskCard
                  key={task.id}
                  onDragStart={handleDragStart}
                  onSelect={selectTask}
                  selectedId={selected?.task.id}
                  task={task}
                />
              ))}
              {column.tasks.length === 0 ? <p className="empty-column">{shell.emptyColumnText}</p> : null}
            </div>
          </article>
        ))}
      </section>

      {settingsOpen ? (
        <aside className="settings-drawer" aria-label="Settings drawer">
          <SettingsPanel config={config} />
        </aside>
      ) : null}

      {visibleDetail ? (
        <aside className="detail-panel" aria-label="Card detail">
          <div className="detail-panel-header">
            <span>{visibleDetail.task.status}</span>
            <button onClick={() => setDetailOpen(false)} type="button">
              Hide panel
            </button>
          </div>
          <CardDetailPanel
            detail={visibleDetail}
            onCancelRun={handleCancelRun}
            onComment={handleComment}
            onCommentText={setComment}
            onDelete={handleDeleteTask}
            onRetry={handleRetryRun}
            onRetryCommentText={setRetryComment}
            liveStreamText={liveStreamText}
            retryError={retryError}
            retryComment={retryComment}
            value={comment}
          />
        </aside>
      ) : null}
    </main>
  );

  async function selectTask(taskId: string): Promise<void> {
    setSelected(await loadExistingCardDetail(config, taskId));
    setDetailOpen(true);
  }

  function openCreateForm(target: CreateTarget): void {
    setCreateTarget(target === "triage" ? "triage" : "backlog");
    setCreateOpen(true);
  }
}

const retryableStatuses = new Set<TaskStatus>(["done", "review_needed", "blocked"]);
