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

export interface SettingsWorkspace {
  readonly id: string;
  readonly path: string;
}

export interface SettingsSafetyInput {
  readonly liveModeEnabled: boolean;
  readonly liveMutationAcknowledged: boolean;
  readonly liveExecutorWorkspaceId: string;
  readonly workspaces: readonly SettingsWorkspace[];
}

export interface SettingsSafetySummary {
  readonly canSave: boolean;
  readonly error: string | null;
  readonly modeLabel: string;
  readonly executorWorkspaceOptions: readonly string[];
}

export interface SelectedTaskSummary extends DashboardTask {
  readonly timeline: readonly DashboardEvent[];
  readonly runs: readonly DashboardRun[];
}

export function settingsSafetySummary(input: SettingsSafetyInput): SettingsSafetySummary {
  const selectedWorkspace = input.workspaces.find((workspace) => workspace.id === input.liveExecutorWorkspaceId) ?? null;
  if (!input.liveModeEnabled) {
    return {
      canSave: true,
      error: null,
      modeLabel: "Fake worker mode",
      executorWorkspaceOptions: input.workspaces.map((workspace) => workspace.path)
    };
  }
  if (!selectedWorkspace) {
    return blockedSettingsSummary(input, "Add an allowlisted workspace before enabling live executor.");
  }
  if (!input.liveMutationAcknowledged) {
    return blockedSettingsSummary(input, "Confirm live executor mutation risk before saving.");
  }
  return {
    canSave: true,
    error: null,
    modeLabel: "Live executor enabled",
    executorWorkspaceOptions: input.workspaces.map((workspace) => workspace.path)
  };
}

function blockedSettingsSummary(input: SettingsSafetyInput, error: string): SettingsSafetySummary {
  return {
    canSave: false,
    error,
    modeLabel: "Live executor blocked",
    executorWorkspaceOptions: input.workspaces.map((workspace) => workspace.path)
  };
}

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
  { status: "running", label: "Running" },
  { status: "done", label: "Done" },
  { status: "review_needed", label: "Review Needed" },
  { status: "blocked", label: "Blocked" }
];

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
      primaryActions: ["Create", "Move", "Run dispatch", "Comment"]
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
