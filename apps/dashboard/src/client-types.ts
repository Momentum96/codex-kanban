import type { Task, TaskEvent, TaskRun, TaskStatus } from "@codex-kanban/core";

export interface TasksResponse {
  readonly tasks: readonly Task[];
}

export interface EventsResponse {
  readonly events: readonly TaskEvent[];
}

export interface RunsResponse {
  readonly runs: readonly TaskRun[];
}

export interface DispatchResponse {
  readonly processed: readonly DispatchResult[];
}

export interface DispatchResult {
  readonly taskId: string;
  readonly runId: string;
  readonly role: string;
  readonly finalStatus: TaskStatus;
  readonly runStatus: string;
}

export interface CreateTaskInput {
  readonly title: string;
  readonly body: string;
}

export interface MoveTaskInput {
  readonly to: TaskStatus;
  readonly message?: string;
}

export interface CommentInput {
  readonly body: string;
}

export interface RetryTaskInput {
  readonly comment: string;
}

export interface CardDetail {
  readonly task: Task;
  readonly events: readonly TaskEvent[];
  readonly runs: readonly TaskRun[];
}

export interface RuntimeConfig {
  readonly token: string;
}
