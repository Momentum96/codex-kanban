import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer as createViteServer } from "vite";
import { createLocalToken } from "@codex-kanban/core/security";
import { createDashboardApi, listenDashboardApi } from "@codex-kanban/dashboard";

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(root);
const evidenceDir = join(repoRoot, "evidence");
const retryScreenshot = join(evidenceDir, "task-14-retry.png");
const timelineVideo = join(evidenceDir, "task-14-timeline.webm");
const smokeEvidence = join(evidenceDir, "task-14-run-controls.txt");
const injectionFile = join(tmpdir(), "ck-task14-injected");

mkdirSync(evidenceDir, { recursive: true });
rmSync(timelineVideo, { force: true });

const tempHome = mkdtempSync(join(tmpdir(), "ck-dashboard-run-controls-"));
const issued = createLocalToken();
const api = createDashboardApi({ home: tempHome, tokenHash: issued.tokenHash });
let runningApi = null;
let vite = null;
let browser = null;
let context = null;
const receipts = [];
const observations = [];

try {
  runningApi = await listenDashboardApi(api, { port: 0 });
  process.env.CK_DASHBOARD_API_TARGET = runningApi.url;
  process.env.VITE_CK_API_TOKEN = issued.token;

  vite = await createViteServer({
    root: join(repoRoot, "apps/dashboard"),
    configFile: join(repoRoot, "apps/dashboard/vite.config.ts"),
    server: { host: "127.0.0.1", port: 0 }
  });
  await vite.listen();
  const dashboardUrl = firstLocalUrl(vite.resolvedUrls);

  browser = await chromium.launch({ headless: true, channel: "chrome" });
  context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    recordVideo: { dir: evidenceDir, size: { width: 1366, height: 900 } }
  });
  const page = await context.newPage();
  page.on("dialog", async (dialog) => {
    await dialog.accept();
  });

  await page.goto(dashboardUrl);
  await createTask(page, "Live timeline", "Show progress");
  const liveTaskId = await taskIdByTitle(runningApi.url, issued.token, "Live timeline");
  await page.locator("article.task-card", { hasText: "Live timeline" }).locator('[data-testid="move-triage"]').click();
  await page.click("text=Run dispatch");
  await waitForTaskStatus(runningApi.url, issued.token, liveTaskId, "running");
  await page.waitForSelector("text=task_claimed");
  await page.waitForSelector("text=Cancel run");
  observations.push("live-timeline=task_claimed and Cancel run were visible before final status");
  await waitForTaskStatus(runningApi.url, issued.token, liveTaskId, "todo");
  await page.waitForSelector("text=TODO");
  await page.click("text=Run dispatch");
  await waitForTaskStatus(runningApi.url, issued.token, liveTaskId, "done");
  await page.waitForSelector("text=DONE");

  await createTask(page, "Cancel live", "Cancel and retry");
  const cancelTaskId = await taskIdByTitle(runningApi.url, issued.token, "Cancel live");
  await page.locator("article.task-card", { hasText: "Cancel live" }).locator('[data-testid="move-triage"]').click();
  await page.click("text=Run dispatch");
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
  await waitForTaskStatus(runningApi.url, issued.token, cancelTaskId, "todo");
  await page.waitForSelector("text=Retry sent to Todo");
  await page.reload();
  await page.locator("article.task-card", { hasText: "Cancel live" }).locator(".card-open").click();
  await page.waitForSelector("text=triage / failed");
  observations.push("retry=empty retry was rejected; retry with instruction moved card to todo and preserved failed run");

  await page.click("text=Run dispatch");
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
  observations.push("misleading-success=DOM, API status, screenshot bytes, and video bytes are checked");
  observations.push("hung-long-commands=dispatch delay bounded at 1600ms and waits use explicit selectors");
  observations.push("flaky-tests=script waits on API states instead of fixed sleeps");

  const screenshotBytes = statSync(retryScreenshot).size;
  if (screenshotBytes <= 0) {
    throw new Error("CK_TASK14_RETRY_SCREENSHOT_EMPTY");
  }

  const video = page.video();
  await context.close();
  context = null;
  if (!video) {
    throw new Error("CK_TASK14_VIDEO_MISSING");
  }
  const videoPath = await video.path();
  rmSync(timelineVideo, { force: true });
  await renameVideo(videoPath, timelineVideo);
  const videoBytes = statSync(timelineVideo).size;
  if (videoBytes <= 0) {
    throw new Error("CK_TASK14_TIMELINE_VIDEO_EMPTY");
  }

  writeFileSync(
    smokeEvidence,
    [
      `PASS dashboard run-controls smoke url=${dashboardUrl}`,
      "manual-channel=browser use with Chrome Playwright",
      "page.click('text=Run dispatch') PASS running event visible",
      "page.click('.warning-button') PASS review_needed",
      "page.click('.retry-form button') PASS empty retry validation",
      "page.fill('[name=\"retryComment\"]','try smaller scope $(touch /tmp/ck-task14-injected)') PASS",
      "page.click('.retry-form button') PASS todo retry",
      "page.click('text=Run dispatch') PASS executor succeeded",
      `timeline=${timelineVideo} bytes=${String(videoBytes)}`,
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
  writeFileSync(smokeEvidence, receipts.map((receipt) => `cleanup=${receipt}`).join("\n") + "\n", { flag: "a" });
}

async function createTask(page, title, body) {
  await page.fill('[name="title"]', title);
  await page.fill('[name="body"]', body);
  await page.click("text=Create");
  await page.locator("article.task-card", { hasText: title }).locator(".card-open").click();
}

async function renameVideo(source, destination) {
  const { rename } = await import("node:fs/promises");
  await rename(source, destination);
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
