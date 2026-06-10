import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createLocalToken } from "@codex-kanban/core/security";
import { createKanbanMcpServer } from "@codex-kanban/mcp";
import { createDashboardApi, listenDashboardApp } from "@codex-kanban/dashboard";
import { cleanupHarness, createFakeCodexExecutable, createIsolatedHarness } from "../packages/worker/dist/index.js";

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(root);
const evidenceDir = join(repoRoot, "evidence");
const evidencePath = join(evidenceDir, "task-18-integrated.txt");
const screenshotPath = join(evidenceDir, "task-18-integrated.png");
const injectionFile = join(tmpdir(), "ck-task18-injected");
const keepHome = process.env.KEEP_CK_INTEGRATED === "1";

mkdirSync(evidenceDir, { recursive: true });
rmSync(injectionFile, { force: true });

const home = mkdtempSync(join(tmpdir(), "ck-integrated-"));
const receipts = [];
let runningApi = null;
let browser = null;
const harness = createIsolatedHarness();

try {
  execFileSync("pnpm", ["build"], { cwd: repoRoot, stdio: "inherit" });
  execFileSync("pnpm", ["--filter", "@codex-kanban/dashboard", "build"], { cwd: repoRoot, stdio: "inherit" });

  const cliTask = createTaskViaCli(home);
  commentViaMcp(home, cliTask.id);

  const issued = createLocalToken();
  const api = createDashboardApi({ home, token: issued.token, tokenHash: issued.tokenHash });
  runningApi = await listenDashboardApp(api, { port: 0, publicDir: join(repoRoot, "apps/dashboard/dist/client") });
  await saveLiveSettings(runningApi.url, issued.token, harness, "success");

  const dashboardUrl = runningApi.url;
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.goto(dashboardUrl);
  await page.waitForSelector("text=Integrated shared board");
  await dragCardToColumn(page, "Integrated shared board", "Triage");
  await waitForTaskStatus(runningApi.url, issued.token, cliTask.id, "running");
  await page.click("text=Integrated shared board");
  await page.waitForSelector("text=codex_final");
  await waitForTaskStatus(runningApi.url, issued.token, cliTask.id, "done");
  await page.waitForSelector("text=DONE");
  await page.locator("article.task-card", { hasText: "Integrated shared board" }).locator(".card-open").click();
  await page.waitForSelector("text=executor / succeeded");
  await page.screenshot({ path: screenshotPath, fullPage: true });

  const finalTask = readCliJson(["task", "show", "--home", home, "--id", cliTask.id, "--json"]);
  const finalRuns = readCliJson(["task", "runs", "--home", home, "--id", cliTask.id, "--json"]);
  const finalEvents = readCliJson(["task", "events", "--home", home, "--id", cliTask.id, "--json"]);
  const diagnostics = readCliJson(["board", "diagnostics", "--home", home, "--json"]);

  assert(finalTask.id === cliTask.id, "CLI final task id drifted");
  assert(finalTask.status === "done", `expected final status done got ${String(finalTask.status)}`);
  assert(Array.isArray(finalRuns) && finalRuns.length >= 2, "expected triage and executor runs");
  assert(
    Array.isArray(finalEvents) &&
      finalEvents.some((event) => event.actor === "mcp-integrated" && String(event.message).includes("MCP shared-home comment")),
    "expected MCP comment event to survive dashboard flow"
  );
  assert(diagnostics.taskCount === 1, `expected one task got ${String(diagnostics.taskCount)}`);
  assert(statSync(screenshotPath).size > 0, "expected non-empty dashboard screenshot");
  assert(!existsSync(injectionFile), "prompt-like task/comment content executed unexpectedly");

  writeFileSync(
    evidencePath,
    [
      "PASS integrated CLI/MCP/dashboard acceptance",
      "manual-channel=browser use with Chrome Playwright",
      "page.goto(dashboardUrl) PASS",
      "drag-card-to-column('Integrated shared board','Triage') PASS",
      "auto-triage=move to triage PASS",
      "auto-executor=triage completion PASS",
      `home=${home}`,
      `task_id=${cliTask.id}`,
      `final_status=${String(finalTask.status)}`,
      `runs_count=${String(finalRuns.length)}`,
      `events_count=${String(finalEvents.length)}`,
      `diagnostics_task_count=${String(diagnostics.taskCount)}`,
      "mcp_comment=visible-in-cli-events",
      `screenshot=${screenshotPath} bytes=${String(statSync(screenshotPath).size)}`,
      "prompt_injection=inert",
      "live_mode=not-required"
    ].join("\n") + "\n"
  );
  console.log(`integrated acceptance PASS ${evidencePath}`);
} finally {
  if (browser) {
    await browser.close();
    receipts.push("browser closed");
  }
  if (runningApi) {
    await runningApi.close();
    receipts.push("api closed");
  }
  if (keepHome) {
    receipts.push(`kept ${home} because KEEP_CK_INTEGRATED=1`);
  } else {
    rmSync(home, { recursive: true, force: true });
    receipts.push(`removed ${home}`);
  }
  rmSync(injectionFile, { force: true });
  receipts.push(`removed ${injectionFile} if present`);
  cleanupHarness(harness);
  receipts.push(`removed ${harness.root}`);
  writeFileSync(evidencePath, receipts.map((receipt) => `cleanup=${receipt}`).join("\n") + "\n", { flag: "a" });
}

async function saveLiveSettings(baseUrl, token, harness, fixture) {
  const response = await fetch(`${baseUrl}/api/settings`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      codexExecutablePath: createFakeCodexExecutable(harness, fixture),
      workspacePath: harness.workspace
    })
  });
  if (response.status >= 400) {
    throw new Error(`CK_INTEGRATED_SAVE_SETTINGS_FAILED: ${await response.text()}`);
  }
}

function createTaskViaCli(home) {
  execFileSync("node", ["packages/cli/dist/index.js", "board", "init", "--home", home, "--json"], {
    cwd: repoRoot,
    stdio: "pipe"
  });
  return readCliJson([
    "task",
    "create",
    "--home",
    home,
    "--title",
    "Integrated shared board",
    "--body",
    "Cross-surface task $(touch /tmp/ck-task18-injected)",
    "--json"
  ]);
}

function commentViaMcp(home, taskId) {
  const db = new DatabaseSync(join(home, "board.db"));
  try {
    const server = createKanbanMcpServer({
      db,
      env: { CK_TASK_ID: taskId, CK_RUN_ID: "run_integrated_mcp_comment", CK_RUN_OWNER: "mcp-integrated" }
    });
    const result = server.callTool("kanban_comment", {
      body: "MCP shared-home comment $(touch /tmp/ck-task18-injected)"
    });
    assert(result.ok === true, `expected MCP comment ok got ${JSON.stringify(result)}`);
  } finally {
    db.close();
  }
}

function readCliJson(args) {
  const output = execFileSync("node", ["packages/cli/dist/index.js", ...args], {
    cwd: repoRoot,
    encoding: "utf8"
  });
  return JSON.parse(output);
}

async function dragCardToColumn(page, title, columnLabel) {
  await page
    .locator("article.task-card", { hasText: title })
    .dragTo(page.getByRole("region", { name: `${columnLabel} cards` }));
}

async function waitForTaskStatus(baseUrl, token, taskId, status) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(`${baseUrl}/api/tasks/${taskId}`, {
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
    if (response.ok) {
      const task = await response.json();
      if (task.status === status) {
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`expected task ${taskId} to reach ${status}`);
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(`CK_INTEGRATED_ASSERTION_FAILED: ${message}`);
  }
}
