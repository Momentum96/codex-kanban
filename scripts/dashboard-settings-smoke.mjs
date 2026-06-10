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
  const hiddenSettingsCount = await page.locator("section.settings-panel").count();
  if (hiddenSettingsCount !== 0) {
    throw new Error("CK_SETTINGS_VISIBLE_BY_DEFAULT");
  }
  observations.push("settings-hidden=settings panel was absent before clicking Settings");
  await page.click("text=Settings");
  await page.waitForSelector("text=Local settings");
  observations.push("settings-open=settings panel was visible after clicking Settings");

  await page.fill('[name="workspacePath"]', "");
  await page.click("text=Save workspace");
  await page.waitForSelector("text=Workspace path is required.");
  await page.screenshot({ path: settingsErrorScreenshot, fullPage: true });
  observations.push("malformed-input=workspace save without path was blocked in UI");

  await page.fill('[name="workspacePath"]', uiWorkspace);
  await page.fill('[name="codexExecutablePath"]', "codex $(touch /tmp/ck-task15-injected)");
  await page.click("text=Save workspace");
  await page.waitForSelector("text=Workspace saved");
  const savedWorkspace = await page.locator('[name="workspacePath"]').inputValue();
  if (!savedWorkspace.includes("ck-ui-workspace")) {
    throw new Error("CK_SETTINGS_WORKSPACE_NOT_SAVED");
  }
  if (existsSync(injectedFile)) {
    throw new Error("CK_SETTINGS_PROMPT_INJECTION_EXECUTED");
  }
  await page.reload();
  await page.click("text=Settings");
  const reloadedWorkspace = await page.locator('[name="workspacePath"]').inputValue();
  if (!reloadedWorkspace.includes("ck-ui-workspace")) {
    throw new Error("CK_SETTINGS_WORKSPACE_NOT_PERSISTED");
  }
  await page.screenshot({ path: settingsScreenshot, fullPage: true });
  observations.push("stale-state=workspace path remained visible after reload");
  observations.push("prompt-injection=codex command shell text stayed inert and no injected file existed");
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
      "PASS settings-hidden",
      "page.click('text=Settings') PASS settings drawer opened",
      "page.click('text=Save workspace') without workspace PASS blocked",
      `page.fill('[name=\"workspacePath\"]','${uiWorkspace}') PASS`,
      "page.click('text=Save workspace') PASS workspace settings saved",
      "page.reload() PASS workspace path persisted",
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
