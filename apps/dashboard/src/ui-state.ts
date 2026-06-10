import type { TaskStatus } from "@codex-kanban/core";

export interface DashboardColumn {
  readonly status: Exclude<TaskStatus, "archived">;
  readonly label: string;
}

export interface DashboardTask {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly status: Exclude<TaskStatus, "archived">;
  readonly specSteps: readonly string[];
}

export interface DashboardEvent {
  readonly type: string;
  readonly message: string;
}

export interface DashboardRun {
  readonly id: string;
  readonly role: string;
  readonly status: string;
}

export interface DashboardState {
  readonly tasks: readonly DashboardTask[];
  readonly events: Readonly<Record<string, readonly DashboardEvent[]>>;
  readonly runs: Readonly<Record<string, readonly DashboardRun[]>>;
  readonly selectedTaskId: string | null;
}

export interface DashboardSummary {
  readonly columns: Readonly<Record<DashboardColumn["status"], readonly DashboardTask[]>>;
  readonly selectedTask: SelectedTaskSummary | null;
  readonly mobile: {
    readonly cards: readonly DashboardTask[];
    readonly primaryActions: readonly string[];
  };
}

export interface DashboardShellSummary {
  readonly title: string;
  readonly boardFirst: boolean;
  readonly createPlacement: "compact-toolbar";
  readonly settingsPlacement: "drawer";
  readonly emptyColumnText: string;
  readonly toolbarActions: readonly string[];
  readonly columns: readonly DashboardColumn[];
}

export interface SettingsSafetyInput {
  readonly workspacePath: string;
}

export interface SettingsSafetySummary {
  readonly canSave: boolean;
  readonly error: string | null;
}

export interface SelectedTaskSummary extends DashboardTask {
  readonly timeline: readonly DashboardEvent[];
  readonly runs: readonly DashboardRun[];
}

export function settingsSafetySummary(input: SettingsSafetyInput): SettingsSafetySummary {
  if (input.workspacePath.trim().length === 0) {
    return { canSave: false, error: "Workspace path is required." };
  }
  return { canSave: true, error: null };
}

export function settingsErrorMessage(errorCode: string): string {
  return (
    settingsErrorMessages[errorCode] ??
    (errorCode.startsWith("CK_") ? "Settings could not be saved." : errorCode)
  );
}

const settingsErrorMessages: Readonly<Record<string, string>> = {
  CK_WORKSPACE_DIRECTORY_MISSING: "Workspace directory does not exist.",
  CK_WORKSPACE_DIRECTORY_REQUIRED: "Workspace path must be a directory.",
  CK_SETTINGS_WORKSPACE_PATH_REQUIRED: "Workspace path is required."
};

type DashboardAction =
  | { readonly type: "create-task"; readonly title: string; readonly body: string }
  | {
      readonly type: "fake-dispatch-finished";
      readonly taskId: string;
      readonly finalStatus: Exclude<TaskStatus, "archived">;
      readonly runId: string;
      readonly role: string;
      readonly comment: string;
      readonly specSteps: readonly string[];
    };

export const DASHBOARD_COLUMNS: readonly DashboardColumn[] = [
  { status: "backlog", label: "Backlog" },
  { status: "triage", label: "Triage" },
  { status: "todo", label: "Todo" },
  { status: "running", label: "In Progress" },
  { status: "blocked", label: "Blocked" },
  { status: "review_needed", label: "Review" },
  { status: "done", label: "Done" }
];

export function dashboardShellSummary(): DashboardShellSummary {
  return {
    title: "Kanban",
    boardFirst: true,
    createPlacement: "compact-toolbar",
    settingsPlacement: "drawer",
    emptyColumnText: "-- no tasks --",
    toolbarActions: ["+ New card", "Settings", "Search", "Refresh", "Clear filters"],
    columns: DASHBOARD_COLUMNS
  };
}

export function canCreateInColumn(status: DashboardColumn["status"]): boolean {
  return status === "backlog" || status === "triage";
}

export function dashboardStatusLabel(status: TaskStatus): string {
  if (status === "backlog") {
    return "Backlog";
  }
  if (status === "triage") {
    return "Triage";
  }
  if (status === "running") {
    return "In Progress";
  }
  if (status === "review_needed") {
    return "Review";
  }
  return status.charAt(0).toUpperCase() + status.slice(1).replaceAll("_", " ");
}

export function createEmptyDashboardState(): DashboardState {
  return {
    tasks: [],
    events: {},
    runs: {},
    selectedTaskId: null
  };
}

export function createTaskDraft(title: string, body: string): DashboardAction {
  return { type: "create-task", title, body };
}

export function reduceDashboardState(state: DashboardState, action: DashboardAction): DashboardState {
  switch (action.type) {
    case "create-task": {
      const task = {
        id: `local_${state.tasks.length + 1}`,
        title: action.title,
        body: action.body,
        status: "backlog",
        specSteps: []
      } satisfies DashboardTask;
      return {
        ...state,
        tasks: [...state.tasks, task],
        selectedTaskId: task.id
      };
    }
    case "fake-dispatch-finished": {
      const tasks = state.tasks.map((task) =>
        task.id === action.taskId ? { ...task, status: action.finalStatus, specSteps: action.specSteps } : task
      );
      const timeline = [
        ...(state.events[action.taskId] ?? []),
        { type: "comment_added", message: action.comment },
        { type: "run_finished", message: action.finalStatus }
      ];
      const runs = [...(state.runs[action.taskId] ?? []), { id: action.runId, role: action.role, status: "succeeded" }];
      return {
        tasks,
        events: { ...state.events, [action.taskId]: timeline },
        runs: { ...state.runs, [action.taskId]: runs },
        selectedTaskId: action.taskId
      };
    }
    default:
      return assertNever(action);
  }
}

export function dashboardSummary(state: DashboardState): DashboardSummary {
  const columns = Object.fromEntries(
    DASHBOARD_COLUMNS.map((column) => [column.status, state.tasks.filter((task) => task.status === column.status)])
  );
  const selected = state.tasks.find((task) => task.id === state.selectedTaskId) ?? null;
  return {
    columns: normalizeColumns(columns),
    selectedTask: selected
      ? {
          ...selected,
          timeline: state.events[selected.id] ?? [],
          runs: state.runs[selected.id] ?? []
        }
      : null,
    mobile: {
      cards: state.tasks,
      primaryActions: ["+ New card", "Drag card", "Comment"]
    }
  };
}

function normalizeColumns(value: Record<string, readonly DashboardTask[]>): DashboardSummary["columns"] {
  return {
    backlog: value["backlog"] ?? [],
    triage: value["triage"] ?? [],
    todo: value["todo"] ?? [],
    running: value["running"] ?? [],
    done: value["done"] ?? [],
    review_needed: value["review_needed"] ?? [],
    blocked: value["blocked"] ?? []
  };
}

function assertNever(value: never): never {
  throw new Error(`CK_DASHBOARD_STATE_UNREACHABLE: ${String(value)}`);
}
