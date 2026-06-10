import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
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
const smokeEvidence = join(evidenceDir, "task-3-materiality-smoke.txt");
const createScreenshot = join(evidenceDir, "task-3-materiality-create.png");
const desktopScreenshot = join(evidenceDir, "task-3-materiality-desktop.png");
const mobileScreenshot = join(evidenceDir, "task-3-materiality-mobile.png");

mkdirSync(evidenceDir, { recursive: true });

const tempHome = mkdtempSync(join(tmpdir(), "ck-materiality-smoke-"));
const issued = createLocalToken();
const api = createDashboardApi({ home: tempHome, tokenHash: issued.tokenHash });
let runningApi = null;
let vite = null;
let browser = null;
const receipts = [];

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
  const serverAddress = vite.httpServer?.address();
  if (!serverAddress || typeof serverAddress === "string") {
    throw new Error("CK_MATERIALITY_SMOKE_SERVER_ADDRESS_MISSING");
  }
  const dashboardUrl = `http://127.0.0.1:${serverAddress.port}/`;

  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  await page.goto(dashboardUrl, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Kanban");
  await page.waitForSelector("text=Triage");

  const title = `Materiality smoke ${Date.now()}`;
  await page.click("text=+ New card");
  await page.waitForSelector("form.quick-create");
  const quickCreateStyles = await collectQuickCreateStyles(page);
  await page.screenshot({ path: createScreenshot, fullPage: true });
  await page.locator("form.quick-create").locator('[name="title"]').fill(title);
  await page.locator("form.quick-create").locator('[name="body"]').fill("Chrome materiality smoke card");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.waitForSelector(`text=${title}`);
  await dragCardToColumn(page, title, "Triage");
  await page.waitForSelector("text=triage prepared a concrete plan");
  await page.waitForSelector("text=Review request body:");
  await page.evaluate(() => window.scrollTo(0, 0));
  const boardYBeforeSettings = await page.locator(".board-grid").evaluate((element) => element.getBoundingClientRect().y);
  await page.click("text=Settings");
  await page.waitForSelector("text=Local settings");
  await page.evaluate(() => window.scrollTo(0, 0));

  const desktopStyles = await collectStyles(page);
  await page.screenshot({ path: desktopScreenshot, fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector(`text=${title}`);
  const mobileStyles = await collectStyles(page);
  await page.screenshot({ path: mobileScreenshot, fullPage: true });

  const createBytes = statSync(createScreenshot).size;
  const desktopBytes = statSync(desktopScreenshot).size;
  const mobileBytes = statSync(mobileScreenshot).size;
  const pass =
    desktopStyles.url === dashboardUrl &&
    desktopStyles.fontOk &&
    desktopStyles.motionOk &&
    desktopStyles.noContentBlur &&
    desktopStyles.toolbarMaterial &&
    desktopStyles.columnMaterial &&
    desktopStyles.cardMaterial &&
    desktopStyles.detailMaterial &&
    desktopStyles.darkSurfaceOk &&
    quickCreateStyles.quickCreateMaterial &&
    desktopStyles.settingsMaterial &&
    desktopStyles.specMaterial &&
    desktopStyles.runMaterial &&
    desktopStyles.cardRadiusOk &&
    desktopStyles.runRadiusOk &&
    desktopStyles.specRadiusOk &&
    boardYBeforeSettings <= 380 &&
    mobileStyles.mobileUsable &&
    createBytes > 10000 &&
    desktopBytes > 10000 &&
    mobileBytes > 10000;

  writeFileSync(
    smokeEvidence,
    [
      `PASS materiality smoke=${String(pass)}`,
      `url=${dashboardUrl}`,
      "manual-channel=browser use with Chrome Playwright",
      `page.goto('${dashboardUrl}') PASS`,
      "page.click('text=+ New card') PASS",
      `page.fill('form.quick-create [name=\"title\"]','${title}') PASS`,
      "page.fill('form.quick-create [name=\"body\"]','Chrome materiality smoke card') PASS",
      "page.click('button[name=Create exact]') PASS",
      `createdCardVisible=${String(await page.locator(`text=${title}`).first().isVisible())}`,
      `fontFamily=${desktopStyles.fontFamily}`,
      `bodyBackground=${desktopStyles.bodyBackground}`,
      `cardBackground=${desktopStyles.cardBackground}`,
      `darkSurfaceOk=${String(desktopStyles.darkSurfaceOk)}`,
      `toolbarTransition=${desktopStyles.toolbarTransition}`,
      `toolbarBoxShadow=${desktopStyles.toolbarBoxShadow}`,
      `toolbarRadius=${desktopStyles.toolbarRadius}`,
      `quickCreatePosition=${quickCreateStyles.quickCreatePosition}`,
      `quickCreateBoxShadow=${quickCreateStyles.quickCreateBoxShadow}`,
      `settingsPosition=${desktopStyles.settingsPosition}`,
      `settingsBoxShadow=${desktopStyles.settingsBoxShadow}`,
      `columnBoxShadow=${desktopStyles.columnBoxShadow}`,
      `columnRadius=${desktopStyles.columnRadius}`,
      `cardBoxShadow=${desktopStyles.cardBoxShadow}`,
      `cardRadius=${desktopStyles.cardRadius}`,
      `detailBoxShadow=${desktopStyles.detailBoxShadow}`,
      `specBoxShadow=${desktopStyles.specBoxShadow}`,
      `specRadius=${desktopStyles.specRadius}`,
      `runBoxShadow=${desktopStyles.runBoxShadow}`,
      `runRadius=${desktopStyles.runRadius}`,
      `boardYBeforeSettings=${String(boardYBeforeSettings)}`,
      `boardYWithSettings=${String(desktopStyles.boardY)}`,
      `mobileBoardY=${String(mobileStyles.boardY)}`,
      `create=${createScreenshot} bytes=${String(createBytes)}`,
      `desktop=${desktopScreenshot} bytes=${String(desktopBytes)}`,
      `mobile=${mobileScreenshot} bytes=${String(mobileBytes)}`
    ].join("\n") + "\n"
  );
  if (!pass) {
    throw new Error(`CK_MATERIALITY_SMOKE_FAILED ${smokeEvidence}`);
  }
  console.log(`dashboard:materiality-smoke PASS ${smokeEvidence}`);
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
  writeFileSync(smokeEvidence, receipts.map((receipt) => `cleanup=${receipt}`).join("\n") + "\n", { flag: "a" });
}

async function collectStyles(page) {
  return page.evaluate(() => {
    const bodyStyle = getComputedStyle(document.body);
    const toolbar = document.querySelector(".board-toolbar");
    const column = document.querySelector(".board-column");
    const card = document.querySelector(".task-card");
    const detail = document.querySelector(".detail-panel");
    const settings = document.querySelector(".settings-panel");
    const spec = document.querySelector(".spec-box");
    const run = document.querySelector(".run-card");
    const board = document.querySelector(".board-grid");
    if (
      !(toolbar instanceof HTMLElement) ||
      !(column instanceof HTMLElement) ||
      !(card instanceof HTMLElement) ||
      !(detail instanceof HTMLElement) ||
      !(settings instanceof HTMLElement) ||
      !(spec instanceof HTMLElement) ||
      !(run instanceof HTMLElement) ||
      !(board instanceof HTMLElement)
    ) {
      throw new Error("required materiality nodes missing");
    }
    const toolbarStyle = getComputedStyle(toolbar);
    const columnStyle = getComputedStyle(column);
    const cardStyle = getComputedStyle(card);
    const detailStyle = getComputedStyle(detail);
    const settingsStyle = getComputedStyle(settings);
    const specStyle = getComputedStyle(spec);
    const runStyle = getComputedStyle(run);
    const boardBox = board.getBoundingClientRect();
    const fontFamily = bodyStyle.fontFamily;
    return {
      url: window.location.href,
      fontFamily,
      bodyBackground: bodyStyle.backgroundColor,
      cardBackground: cardStyle.backgroundColor,
      fontOk: !/(Inter|Roboto|Arial|Open Sans|Helvetica)/.test(fontFamily),
      toolbarTransition: toolbarStyle.transitionTimingFunction,
      motionOk: toolbarStyle.transitionTimingFunction.includes("cubic-bezier"),
      noContentBlur: toolbarStyle.backdropFilter === "none" && columnStyle.backdropFilter === "none",
      toolbarBoxShadow: toolbarStyle.boxShadow,
      toolbarRadius: toolbarStyle.borderRadius,
      settingsPosition: settingsStyle.position,
      settingsBoxShadow: settingsStyle.boxShadow,
      columnBoxShadow: columnStyle.boxShadow,
      columnRadius: columnStyle.borderRadius,
      cardBoxShadow: cardStyle.boxShadow,
      detailBoxShadow: detailStyle.boxShadow,
      specBoxShadow: specStyle.boxShadow,
      runBoxShadow: runStyle.boxShadow,
      cardRadius: cardStyle.borderRadius,
      specRadius: specStyle.borderRadius,
      runRadius: runStyle.borderRadius,
      toolbarMaterial: toolbarStyle.boxShadow !== "none" && Number.parseFloat(toolbarStyle.borderRadius) <= 8,
      columnMaterial: columnStyle.boxShadow !== "none" && Number.parseFloat(columnStyle.borderRadius) <= 8,
      cardMaterial: cardStyle.boxShadow !== "none",
      darkSurfaceOk: bodyStyle.backgroundColor === "rgb(5, 7, 10)" && cardStyle.backgroundColor === "rgb(16, 24, 33)",
      detailMaterial: detailStyle.boxShadow !== "none",
      settingsMaterial: settingsStyle.position === "relative" && settingsStyle.boxShadow !== "none",
      specMaterial: specStyle.boxShadow !== "none",
      runMaterial: runStyle.boxShadow !== "none",
      cardRadiusOk: Number.parseFloat(cardStyle.borderRadius) <= 8,
      specRadiusOk: Number.parseFloat(specStyle.borderRadius) <= 8,
      runRadiusOk: Number.parseFloat(runStyle.borderRadius) <= 8,
      boardY: boardBox.y,
      boardFirst: boardBox.y <= 380,
      mobileUsable: window.innerWidth < 768 ? boardBox.y <= 420 : true
    };
  });
}

async function dragCardToColumn(page, title, columnLabel) {
  await page
    .locator("article.task-card", { hasText: title })
    .dragTo(page.getByRole("region", { name: `${columnLabel} cards` }));
}

async function collectQuickCreateStyles(page) {
  return page.evaluate(() => {
    const quickCreate = document.querySelector(".quick-create");
    if (!(quickCreate instanceof HTMLElement)) {
      throw new Error("quick create missing");
    }
    const quickCreateStyle = getComputedStyle(quickCreate);
    return {
      quickCreatePosition: quickCreateStyle.position,
      quickCreateBoxShadow: quickCreateStyle.boxShadow,
      quickCreateMaterial: quickCreateStyle.position === "relative" && quickCreateStyle.boxShadow !== "none"
    };
  });
}
