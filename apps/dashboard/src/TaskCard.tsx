import type { DragEvent } from "react";
import type { Task } from "@codex-kanban/core";

interface TaskCardProps {
  readonly task: Task;
  readonly selectedId: string | undefined;
  readonly onSelect: (taskId: string) => Promise<void>;
  readonly onDragStart: (taskId: string, event: DragEvent<HTMLElement>) => void;
}

export function TaskCard(props: TaskCardProps): React.JSX.Element {
  return (
    <article
      className={props.selectedId === props.task.id ? "task-card selected" : "task-card"}
      data-task-id={props.task.id}
      draggable={true}
      onDragStart={(event) => props.onDragStart(props.task.id, event)}
    >
      <button className="card-open" onClick={() => void props.onSelect(props.task.id)} type="button">
        <strong>{props.task.title}</strong>
        <span>{props.task.body}</span>
      </button>
    </article>
  );
}
