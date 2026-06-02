import { describe, expect, it } from "vitest";
import {
  DASHBOARD_COLUMNS,
  createEmptyDashboardState,
  createTaskDraft,
  dashboardSummary,
  reduceDashboardState,
  settingsSafetySummary
} from "./ui-state.js";

describe("dashboard-ui workflow model", () => {
  it("creates all work columns and keeps rough cards in backlog", () => {
    const state = reduceDashboardState(createEmptyDashboardState(), createTaskDraft("Update README", "Clean copy"));
    const summary = dashboardSummary(state);

    expect(DASHBOARD_COLUMNS.map((column) => column.status)).toEqual([
      "backlog",
      "triage",
      "todo",
      "running",
      "done",
      "review_needed",
      "blocked"
    ]);
    expect(summary.columns.backlog.map((task) => task.title)).toEqual(["Update README"]);
    expect(summary.selectedTask?.title).toBe("Update README");
  });

  it("moves a task to triage, records spec, and exposes timeline and run details", () => {
    const withTask = reduceDashboardState(
      createEmptyDashboardState(),
      createTaskDraft("Update README", "Clean copy")
    );
    const taskId = withTask.tasks[0]?.id;
    if (!taskId) {
      throw new Error("expected task id");
    }
    const triaged = reduceDashboardState(withTask, {
      type: "fake-dispatch-finished",
      taskId,
      finalStatus: "todo",
      runId: "r_123",
      role: "triage",
      comment: "triage prepared a concrete plan",
      specSteps: ["Review README", "Apply focused cleanup"]
    });
    const summary = dashboardSummary(triaged);

    expect(summary.columns.todo.map((task) => task.title)).toEqual(["Update README"]);
    expect(summary.selectedTask?.specSteps).toEqual(["Review README", "Apply focused cleanup"]);
    expect(summary.selectedTask?.timeline.map((event) => event.type)).toContain("run_finished");
    expect(summary.selectedTask?.runs.map((run) => run.id)).toEqual(["r_123"]);
  });

  it("keeps long mobile card titles available without truncating workflow controls", () => {
    const title = "Update README with a very long card title that still needs usable controls";
    const state = reduceDashboardState(createEmptyDashboardState(), createTaskDraft(title, "Mobile check"));
    const summary = dashboardSummary(state);

    expect(summary.mobile.cards[0]?.title).toBe(title);
    expect(summary.mobile.primaryActions).toEqual(["Create", "Move", "Run dispatch", "Comment"]);
  });

  it("summarizes live executor settings safety state", () => {
    const blocked = settingsSafetySummary({
      liveModeEnabled: true,
      liveMutationAcknowledged: false,
      liveExecutorWorkspaceId: "",
      workspaces: []
    });
    const ready = settingsSafetySummary({
      liveModeEnabled: true,
      liveMutationAcknowledged: true,
      liveExecutorWorkspaceId: "awl_1",
      workspaces: [{ id: "awl_1", path: "/tmp/ck-ui-workspace" }]
    });

    expect(blocked.canSave).toBe(false);
    expect(blocked.error).toBe("Add an allowlisted workspace before enabling live executor.");
    expect(ready.canSave).toBe(true);
    expect(ready.executorWorkspaceOptions).toEqual(["/tmp/ck-ui-workspace"]);
  });
});
