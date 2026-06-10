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

export interface TaskComment {
  readonly id: string;
  readonly task_id: string;
  readonly author: string;
  readonly body: string;
  readonly created_at: string;
}

export type RunLogStream = "stdout_jsonl" | "stderr" | "final_message";

export interface TaskRunLog {
  readonly id: string;
  readonly task_id: string;
  readonly run_id: string;
  readonly stream: RunLogStream;
  readonly body: string;
  readonly created_at: string;
}

export interface CommentsResponse {
  readonly comments: readonly TaskComment[];
}

export interface RunLogsResponse {
  readonly logs: readonly TaskRunLog[];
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
  readonly comments: readonly TaskComment[];
  readonly runLogs: readonly TaskRunLog[];
}

export interface RuntimeConfig {
  readonly token: string;
}

export type CodexConfigMode = "inherit" | "isolated";

export interface WorkspaceEntry {
  readonly id: string;
  readonly path: string;
  readonly created_at: string;
}

export interface WorkspacesResponse {
  readonly workspaces: readonly WorkspaceEntry[];
}

export interface DashboardSettings {
  readonly home: string;
  readonly host: "127.0.0.1";
  readonly requireToken: boolean;
  readonly tokenPresent: boolean;
  readonly codexExecutablePath: string;
  readonly codexConfigMode: CodexConfigMode;
  readonly workerMode: "fake" | "live";
  readonly liveModeEnabled: boolean;
  readonly liveExecutorWorkspaceId: string;
  readonly liveMutationAcknowledged: boolean;
  readonly liveCodexSmoke: "opt-in";
  readonly workspacePath: string;
}

export interface SaveDashboardSettingsInput {
  readonly codexExecutablePath: string;
  readonly workspacePath: string;
}
