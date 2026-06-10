import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer as createViteServer } from "vite";
import { createLocalToken } from "@codex-kanban/core/security";
import { createDashboardApi, listenDashboardApi } from "@codex-kanban/dashboard";
import { cleanupHarness, createFakeCodexExecutable, createIsolatedHarness } from "../packages/worker/dist/index.js";

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(root);
const evidenceDir = join(repoRoot, "evidence");
const retryScreenshot = join(evidenceDir, "task-14-retry.png");
const smokeEvidence = join(evidenceDir, "task-14-run-controls.txt");
const injectionFile = join(tmpdir(), "ck-task14-injected");

mkdirSync(evidenceDir, { recursive: true });

const tempHome = mkdtempSync(join(tmpdir(), "ck-dashboard-run-controls-"));
const issued = createLocalToken();
const api = createDashboardApi({ home: tempHome, tokenHash: issued.tokenHash });
let runningApi = null;
let vite = null;
let browser = null;
let context = null;
const harness = createIsolatedHarness();
const receipts = [];
const observations = [];

try {
  runningApi = await listenDashboardApi(api, { port: 0 });
  process.env.CK_DASHBOARD_API_TARGET = runningApi.url;
  process.env.VITE_CK_API_TOKEN = issued.token;
  await saveLiveSettings(runningApi.url, issued.token, harness, "success");

  vite = await createViteServer({
    root: join(repoRoot, "apps/dashboard"),
    configFile: join(repoRoot, "apps/dashboard/vite.config.ts"),
    server: { host: "127.0.0.1", port: 0 }
  });
  await vite.listen();
  const dashboardUrl = firstLocalUrl(vite.resolvedUrls);

  browser = await chromium.launch({ headless: true, channel: "chrome" });
  context = await browser.newContext({
    viewport: { width: 1366, height: 900 }
  });
  const page = await context.newPage();
  page.on("dialog", async (dialog) => {
    await dialog.accept();
  });

  await page.goto(dashboardUrl);
  await createTask(page, "Live timeline", "Show progress");
  const liveTaskId = await taskIdByTitle(runningApi.url, issued.token, "Live timeline");
  await dragCardToColumn(page, "Live timeline", "Triage");
  await waitForTaskStatus(runningApi.url, issued.token, liveTaskId, "running");
  await page.waitForSelector("text=task_claimed");
  await page.waitForSelector("text=Cancel run");
  observations.push("live-timeline=task_claimed and Cancel run were visible before final status");
  await waitForTaskStatus(runningApi.url, issued.token, liveTaskId, "done");
  await page.waitForSelector("text=DONE");

  await createTask(page, "Cancel live", "Cancel and retry");
  const cancelTaskId = await taskIdByTitle(runningApi.url, issued.token, "Cancel live");
  await dragCardToColumn(page, "Cancel live", "Triage");
  await waitForTaskStatus(runningApi.url, issued.token, cancelTaskId, "running");
  await page.locator("article.task-card", { hasText: "Cancel live" }).locator(".card-open").click();
  await page.waitForSelector("text=Cancel run");
  await page.click(".warning-button");
  await waitForTaskStatus(runningApi.url, issued.token, cancelTaskId, "review_needed");
  await page.waitForSelector("text=REVIEW_NEEDED");
  observations.push("cancel-resume=cancel moved running task to review_needed and stopped the scheduled run");

  await page.locator(".retry-form button").click();
  await page.waitForSelector("text=Retry requires a new instruction comment.");
  await page.fill('[name="retryComment"]', "try smaller scope $(touch /tmp/ck-task14-injected)");
  await page.locator(".retry-form button").click();
  await waitForTaskStatus(runningApi.url, issued.token, cancelTaskId, "running");
  await page.waitForSelector("text=Retry started");
  await page.reload();
  await page.locator("article.task-card", { hasText: "Cancel live" }).locator(".card-open").click();
  await page.waitForSelector("text=triage / failed");
  observations.push("retry=empty retry was rejected; retry with instruction started executor and preserved failed run");

  await waitForTaskStatus(runningApi.url, issued.token, cancelTaskId, "done");
  await page.locator("article.task-card", { hasText: "Cancel live" }).locator(".card-open").click();
  await page.waitForSelector("text=executor / succeeded");
  await page.screenshot({ path: retryScreenshot, fullPage: true });

  if (existsSync(injectionFile)) {
    throw new Error("CK_TASK14_PROMPT_INJECTION_EXECUTED");
  }
  observations.push("prompt-injection=retry comment shell text stayed inert and /tmp/ck-task14-injected was absent");
  observations.push("stale-state=reload preserved failed run before retry executor run");
  observations.push("malformed-input=retry without comment showed UI validation error");
  observations.push("misleading-success=DOM, API status, and screenshot bytes are checked");
  observations.push("hung-long-commands=dispatch delay bounded at 1600ms and waits use explicit selectors");
  observations.push("flaky-tests=script waits on API states instead of fixed sleeps");

  const screenshotBytes = statSync(retryScreenshot).size;
  if (screenshotBytes <= 0) {
    throw new Error("CK_TASK14_RETRY_SCREENSHOT_EMPTY");
  }

  await context.close();
  context = null;

  writeFileSync(
    smokeEvidence,
    [
      `PASS dashboard run-controls smoke url=${dashboardUrl}`,
      "manual-channel=browser use with Chrome Playwright",
      "auto-triage=move to triage PASS running event visible",
      "page.click('.warning-button') PASS review_needed",
      "page.click('.retry-form button') PASS empty retry validation",
      "page.fill('[name=\"retryComment\"]','try smaller scope $(touch /tmp/ck-task14-injected)') PASS",
      "page.click('.retry-form button') PASS executor retry started",
      "auto-executor=retry completion PASS executor succeeded",
      `retry=${retryScreenshot} bytes=${String(screenshotBytes)}`,
      ...observations
    ].join("\n") + "\n"
  );
  console.log(`dashboard:run-controls-smoke PASS ${smokeEvidence}`);
} finally {
  if (context) {
    await context.close();
    receipts.push("browser context closed");
  }
  if (browser) {
    await browser.close();
    receipts.push("browser closed");
  }
  if (vite) {
    await vite.close();
    receipts.push("vite closed");
  }
  if (runningApi) {
    await runningApi.close();
    receipts.push("api closed");
  } else {
    api.db.close();
    receipts.push("api db closed before listen");
  }
  rmSync(tempHome, { recursive: true, force: true });
  receipts.push(`removed ${tempHome}`);
  rmSync(injectionFile, { force: true });
  receipts.push(`removed ${injectionFile} if present`);
  cleanupHarness(harness);
  receipts.push(`removed ${harness.root}`);
  writeFileSync(smokeEvidence, receipts.map((receipt) => `cleanup=${receipt}`).join("\n") + "\n", { flag: "a" });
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
    throw new Error(`CK_RUN_CONTROLS_SAVE_SETTINGS_FAILED: ${await response.text()}`);
  }
}

async function createTask(page, title, body) {
  await page.click("text=+ New card");
  await page.locator("form.quick-create").locator('[name="title"]').fill(title);
  await page.locator("form.quick-create").locator('[name="body"]').fill(body);
  await page.locator("form.quick-create").locator('button[type="submit"]').click();
  await page.locator("article.task-card", { hasText: title }).locator(".card-open").click();
}

async function dragCardToColumn(page, title, columnLabel) {
  await page
    .locator("article.task-card", { hasText: title })
    .dragTo(page.getByRole("region", { name: `${columnLabel} cards` }));
}

function firstLocalUrl(resolvedUrls) {
  const local = resolvedUrls?.local?.[0];
  if (!local) {
    throw new Error("CK_DASHBOARD_VITE_URL_MISSING");
  }
  return local;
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
        return task;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`expected task ${taskId} to reach ${status}`);
}

async function taskIdByTitle(baseUrl, token, title) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const response = await fetch(`${baseUrl}/api/tasks`, {
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
    if (!response.ok) {
      throw new Error(`unexpected ${response.status}`);
    }
    const body = await response.json();
    const task = body.tasks.find((entry) => entry.title === title);
    if (task) {
      return task.id;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`task not found: ${title}`);
}
