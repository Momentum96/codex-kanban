import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DASHBOARD_COLUMNS,
  canCreateInColumn,
  createEmptyDashboardState,
  createTaskDraft,
  dashboardShellSummary,
  dashboardStatusLabel,
  dashboardSummary,
  reduceDashboardState,
  settingsErrorMessage,
  settingsSafetySummary
} from "./ui-state.js";

const testDir = dirname(fileURLToPath(import.meta.url));

describe("dashboard-ui workflow model", () => {
  it("creates all work columns and keeps rough cards in backlog", () => {
    const state = reduceDashboardState(createEmptyDashboardState(), createTaskDraft("Update README", "Clean copy"));
    const summary = dashboardSummary(state);

    expect(DASHBOARD_COLUMNS.map((column) => column.status)).toEqual([
      "backlog",
      "triage",
      "todo",
      "running",
      "blocked",
      "review_needed",
      "done"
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
    expect(summary.mobile.primaryActions).toEqual(["+ New card", "Drag card", "Comment"]);
  });

  it("summarizes simplified workspace settings state", () => {
    const missing = settingsSafetySummary({ workspacePath: "" });
    const ready = settingsSafetySummary({ workspacePath: "/tmp/ck-ui-workspace" });

    expect(missing.canSave).toBe(false);
    expect(missing.error).toBe("Workspace path is required.");
    expect(ready.canSave).toBe(true);
    expect(ready.error).toBeNull();
  });

  it("maps workspace settings API errors to user-facing messages", () => {
    const missing = settingsErrorMessage("CK_WORKSPACE_DIRECTORY_MISSING");
    const notDirectory = settingsErrorMessage("CK_WORKSPACE_DIRECTORY_REQUIRED");

    expect(missing).toBe("Workspace directory does not exist.");
    expect(notDirectory).toBe("Workspace path must be a directory.");
  });

  it("describes a Hermes-like board-first shell with hidden settings", () => {
    const shell = dashboardShellSummary();

    expect(shell.title).toBe("Kanban");
    expect(shell.boardFirst).toBe(true);
    expect(shell.createPlacement).toBe("compact-toolbar");
    expect(shell.settingsPlacement).toBe("drawer");
    expect(shell.emptyColumnText).toBe("-- no tasks --");
    expect(shell.toolbarActions).toEqual([
      "+ New card",
      "Settings",
      "Search",
      "Refresh",
      "Clear filters"
    ]);
    expect(shell.columns.map((column) => column.label)).toEqual([
      "Backlog",
      "Triage",
      "Todo",
      "In Progress",
      "Blocked",
      "Review",
      "Done"
    ]);
  });

  it("keeps create affordances and move labels honest to the visible lanes", () => {
    expect(DASHBOARD_COLUMNS.filter((column) => canCreateInColumn(column.status)).map((column) => column.label)).toEqual([
      "Backlog",
      "Triage",
    ]);
    expect(dashboardStatusLabel("backlog")).toBe("Backlog");
    expect(dashboardStatusLabel("triage")).toBe("Triage");
    expect(dashboardStatusLabel("todo")).toBe("Todo");
    expect(dashboardStatusLabel("review_needed")).toBe("Review");
  });

  it("uses drag-and-drop instead of move buttons for status changes", () => {
    const appSource = readFileSync(join(testDir, "App.tsx"), "utf8");
    const taskCardSource = readFileSync(join(testDir, "TaskCard.tsx"), "utf8");

    expect(taskCardSource).toMatch(/draggable=/);
    expect(taskCardSource).toMatch(/onDragStart=/);
    expect(appSource).toMatch(/onDrop=/);
    expect(appSource).toMatch(/onDragOver=/);
    expect(`${appSource}\n${taskCardSource}`).not.toMatch(/data-testid=\{`move-|className="card-actions"|dashboardStatusLabel/);
  });

  it("keeps settings focused on one workspace path", () => {
    const settingsSource = readFileSync(join(testDir, "SettingsPanel.tsx"), "utf8");

    expect(settingsSource).toMatch(/Workspace/);
    expect(settingsSource).toMatch(/Save workspace/);
    expect(settingsSource).not.toMatch(/Live Codex smoke|Codex config|Enable live executor mutation/);
    expect(settingsSource).not.toMatch(/I understand live executor can edit|Allowed workspace|Add workspace/);
    expect(settingsSource).not.toMatch(/modeLabel|workspace-list|Remove/);
    expect(settingsSource).not.toMatch(/placeholder=|\/Users\/gwjeon|\/tmp\/ck-ui-workspace/);
  });

  it("shows comments and Codex output as separate card detail surfaces", () => {
    const detailSource = readFileSync(join(testDir, "CardDetailPanel.tsx"), "utf8");

    expect(detailSource).toMatch(/<h3>Comments<\/h3>/);
    expect(detailSource).toMatch(/<h3>Codex output<\/h3>/);
    expect(detailSource).toMatch(/detail\.comments/);
    expect(detailSource).toMatch(/detail\.runLogs/);
    expect(detailSource).toMatch(/<pre>/);
  });

  it("renders live Codex stream text with a typewriter surface", () => {
    const appSource = readFileSync(join(testDir, "App.tsx"), "utf8");
    const detailSource = readFileSync(join(testDir, "CardDetailPanel.tsx"), "utf8");
    const clientSource = readFileSync(join(testDir, "api-client.ts"), "utf8");

    expect(clientSource).toMatch(/streamDashboardTaskEvents/);
    expect(appSource).toMatch(/streamDashboardTaskEvents/);
    expect(detailSource).toMatch(/Live Codex stream/);
    expect(detailSource).toMatch(/useTypewriterText/);
  });

  it("exposes a destructive delete action in the card detail header", () => {
    const appSource = readFileSync(join(testDir, "App.tsx"), "utf8");
    const detailSource = readFileSync(join(testDir, "CardDetailPanel.tsx"), "utf8");

    expect(detailSource).toMatch(/Delete card/);
    expect(detailSource).toMatch(/onDelete/);
    expect(detailSource).toMatch(/detail-header/);
    expect(appSource).toMatch(/deleteDashboardTask/);
    expect(appSource).toMatch(/loadExistingCardDetail/);
    expect(appSource).toMatch(/setSelected\(null\)/);
  });

  it("lets users hide the card detail panel and reopens it from card selection", () => {
    const appSource = readFileSync(join(testDir, "App.tsx"), "utf8");

    expect(appSource).toMatch(/detailOpen/);
    expect(appSource).toMatch(/setDetailOpen\(false\)/);
    expect(appSource).toMatch(/setDetailOpen\(true\)/);
    expect(appSource).toMatch(/Hide panel/);
    expect(appSource).toMatch(/detail-panel-header/);
    expect(appSource).toMatch(/detail-hidden/);
  });
});
