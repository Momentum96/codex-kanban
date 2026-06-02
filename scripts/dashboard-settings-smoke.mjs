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
const settingsScreenshot = join(evidenceDir, "task-15-settings.png");
const settingsErrorScreenshot = join(evidenceDir, "task-15-settings-error.png");
const smokeEvidence = join(evidenceDir, "task-15-settings.txt");
const injectedFile = join(tmpdir(), "ck-task15-injected");
const uiWorkspace = join(tmpdir(), "ck-ui-workspace");

mkdirSync(evidenceDir, { recursive: true });
rmSync(injectedFile, { force: true });
rmSync(uiWorkspace, { recursive: true, force: true });
mkdirSync(uiWorkspace, { recursive: true });

const tempHome = mkdtempSync(join(tmpdir(), "ck-dashboard-settings-"));
const issued = createLocalToken();
const api = createDashboardApi({ home: tempHome, tokenHash: issued.tokenHash });
let runningApi = null;
let vite = null;
let browser = null;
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
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.goto(dashboardUrl);
  await page.waitForSelector("text=Local settings");

  await page.locator('[name="liveModeEnabled"]').check();
  await page.locator('[name="liveMutationAcknowledged"]').check();
  await page.click("text=Save settings");
  await page.waitForSelector("text=Add an allowlisted workspace before enabling live executor.");
  await page.screenshot({ path: settingsErrorScreenshot, fullPage: true });
  observations.push("malformed-input=live executor save without workspace was blocked in UI");

  await page.locator('[name="liveModeEnabled"]').uncheck();
  await page.fill('[name="workspacePath"]', "");
  await page.click("text=Add workspace");
  await page.waitForSelector("text=Workspace path is required.");
  observations.push("malformed-input=empty workspace add was blocked in UI");

  await page.fill('[name="workspacePath"]', uiWorkspace);
  await page.click("text=Add workspace");
  await page.locator(".workspace-row", { hasText: "ck-ui-workspace" }).waitFor();
  await page.reload();
  await page.locator(".workspace-row", { hasText: "ck-ui-workspace" }).waitFor();
  observations.push("stale-state=allowlisted workspace remained visible after reload");

  await page.selectOption('[name="codexConfigMode"]', "isolated");
  const workspaceOption = await page.locator('[name="liveExecutorWorkspaceId"] option').nth(1).getAttribute("value");
  if (!workspaceOption) {
    throw new Error("CK_SETTINGS_WORKSPACE_OPTION_MISSING");
  }
  await page.selectOption('[name="liveExecutorWorkspaceId"]', workspaceOption);
  await page.locator('[name="liveModeEnabled"]').check();
  await page.locator('[name="liveMutationAcknowledged"]').check();
  await page.fill('[name="codexExecutablePath"]', "codex $(touch /tmp/ck-task15-injected)");
  await page.click("text=Save settings");
  await page.waitForSelector("text=Settings saved");
  const selectedWorkspace = await page.locator('[name="liveExecutorWorkspaceId"]').inputValue();
  if (selectedWorkspace.length === 0) {
    throw new Error("CK_SETTINGS_WORKSPACE_NOT_SELECTED");
  }
  if (existsSync(injectedFile)) {
    throw new Error("CK_SETTINGS_PROMPT_INJECTION_EXECUTED");
  }
  await page.screenshot({ path: settingsScreenshot, fullPage: true });
  observations.push("prompt-injection=codex executable shell text stayed inert and no injected file existed");
  observations.push("cancel-resume=not-applicable: settings save has no running worker lifecycle");
  observations.push("misleading-success=DOM text, selected workspace value, API-backed reload, and screenshot bytes were checked");
  observations.push("hung-long-commands=Playwright interactions used selector waits and all servers close in finally");
  observations.push("flaky-tests=workspace verification waits on DOM state after reload");

  const settingsBytes = statSync(settingsScreenshot).size;
  const errorBytes = statSync(settingsErrorScreenshot).size;
  if (settingsBytes <= 0 || errorBytes <= 0) {
    throw new Error("CK_SETTINGS_SCREENSHOT_EMPTY");
  }

  writeFileSync(
    smokeEvidence,
    [
      `PASS dashboard settings smoke url=${dashboardUrl}`,
      "manual-channel=browser use with Chrome Playwright",
      "page.click('text=Save settings') without workspace PASS blocked",
      `page.fill('[name=\"workspacePath\"]','${uiWorkspace}') PASS`,
      "page.reload() PASS workspace persisted",
      "page.selectOption('[name=\"codexConfigMode\"]','isolated') PASS",
      `page.selectOption('[name="liveExecutorWorkspaceId"]','${workspaceOption}') PASS`,
      "page.click('text=Save settings') PASS live settings saved",
      `settings=${settingsScreenshot} bytes=${String(settingsBytes)}`,
      `error=${settingsErrorScreenshot} bytes=${String(errorBytes)}`,
      ...observations
    ].join("\n") + "\n"
  );
  console.log(`dashboard:settings-smoke PASS ${smokeEvidence}`);
} finally {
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
  rmSync(uiWorkspace, { recursive: true, force: true });
  receipts.push(`removed ${uiWorkspace}`);
  rmSync(injectedFile, { force: true });
  receipts.push(`removed ${injectedFile} if present`);
  writeFileSync(smokeEvidence, receipts.map((receipt) => `cleanup=${receipt}`).join("\n") + "\n", { flag: "a" });
}

function firstLocalUrl(resolvedUrls) {
  const local = resolvedUrls?.local?.[0];
  if (!local) {
    throw new Error("CK_DASHBOARD_VITE_URL_MISSING");
  }
  return local;
}
