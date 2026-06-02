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
  readonly workerMode: "fake";
  readonly liveModeEnabled: boolean;
  readonly liveExecutorWorkspaceId: string;
  readonly liveMutationAcknowledged: boolean;
  readonly liveCodexSmoke: "opt-in";
}

export interface SaveDashboardSettingsInput {
  readonly codexExecutablePath: string;
  readonly codexConfigMode: CodexConfigMode;
  readonly liveModeEnabled: boolean;
  readonly liveExecutorWorkspaceId: string;
  readonly liveMutationAcknowledged: boolean;
}
