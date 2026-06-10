import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { claimTask, finishRun, getTask, type Task } from "@codex-kanban/core";
import { buildWorkerPrompt, runCodexWorkerSdk, runFakeRoleWorker } from "@codex-kanban/worker";
import type { DashboardApi } from "./api.js";
import { ApiError } from "./api-errors.js";
import { type ApiRole, roleFixture, roleFromRun } from "./api-inputs.js";
import { getApiSettings, getApiWorkspacePath } from "./api-settings.js";

interface ScheduledRunInput {
  readonly taskId: string;
  readonly runId: string;
  readonly role: ApiRole;
  readonly delayMs: number;
}

interface WorkerRunResult {
  readonly finalStatus: "todo" | "done" | "review_needed" | "blocked";
  readonly runStatus: "succeeded" | "failed" | "timed_out" | "blocked";
}

export function startAutoRunForTask(api: DashboardApi, taskId: string, status: "triage" | "todo"): Task {
  const claim = claimTask(api.db, {
    taskId,
    owner: "dashboard-api",
    eligibleStatuses: [status],
    lockTtlMs: workerLockTtlMsForStatus(status)
  });
  if (!claim) {
    return requireTask(api.db, taskId);
  }
  scheduleAutoRun(api, {
    taskId,
    runId: claim.run.id,
    role: roleFromRun(claim.run.role),
    delayMs: 1600
  });
  return requireTask(api.db, taskId);
}

export function cancelScheduledRun(api: DashboardApi, runId: string): void {
  const timer = api.scheduledRuns.get(runId);
  if (timer) {
    clearTimeout(timer);
    api.scheduledRuns.delete(runId);
  }
}

export function requireTask(db: DatabaseSync, taskId: string): Task {
  const task = getTask(db, taskId);
  if (!task) {
    throw new ApiError(404, "CK_TASK_NOT_FOUND");
  }
  return task;
}

function scheduleAutoRun(api: DashboardApi, input: ScheduledRunInput): void {
  const timer = setTimeout(() => {
    api.scheduledRuns.delete(input.runId);
    void runConfiguredWorker(api, input).then((result) => {
      if (result.finalStatus === "todo") {
        startAutoRunForTask(api, input.taskId, "todo");
      }
    });
  }, input.delayMs);
  api.scheduledRuns.set(input.runId, timer);
}

function runConfiguredWorker(api: DashboardApi, input: ScheduledRunInput): Promise<WorkerRunResult> {
  const settings = getApiSettings(api);
  if (settings.workspacePath.length === 0) {
    return Promise.resolve(finishMissingWorkspace(api, input));
  }
  if (!settings.liveModeEnabled) {
    return Promise.resolve(runFakeRoleWorker(api.db, {
      taskId: input.taskId,
      runId: input.runId,
      owner: "dashboard-api",
      role: input.role,
      fixture: roleFixture(undefined, input.role)
    }));
  }

  const task = requireTask(api.db, input.taskId);
  const cwd = getApiWorkspacePath(api.db, settings.liveExecutorWorkspaceId);
  const codexHome = settings.codexConfigMode === "isolated" ? join(api.home, "codex-home") : undefined;
  if (codexHome) {
    mkdirSync(codexHome, { recursive: true });
  }
  return runCodexWorkerSdk(api.db, {
    executable: settings.codexExecutablePath,
    prompt: buildWorkerPrompt({ role: input.role, task }),
    cwd,
    codexHome,
    ignoreUserConfig: settings.codexConfigMode === "isolated",
    timeoutMs: workerTimeoutMsForRole(input.role),
    owner: "dashboard-api",
    taskId: input.taskId,
    runId: input.runId
  });
}

export function workerTimeoutMsForRole(_role: ApiRole): null {
  return null;
}

export function workerLockTtlMsForStatus(_status: "triage" | "todo"): number {
  return 86_400_000;
}

function finishMissingWorkspace(api: DashboardApi, input: ScheduledRunInput): WorkerRunResult {
  finishRun(api.db, {
    runId: input.runId,
    taskId: input.taskId,
    owner: "dashboard-api",
    finalStatus: "review_needed",
    runStatus: "failed",
    metadata: { reason: "workspace_required" }
  });
  return { finalStatus: "review_needed", runStatus: "failed" };
}
