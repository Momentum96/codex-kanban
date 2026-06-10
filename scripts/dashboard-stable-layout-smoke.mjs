import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createTask as createCoreTask } from "@codex-kanban/core";
import { createLocalToken } from "@codex-kanban/core/security";
import { createDashboardApi, listenDashboardApp } from "@codex-kanban/dashboard";

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(root);
const evidenceDir = join(repoRoot, "evidence");
const smokeEvidence = join(evidenceDir, "task-3-stable-layout-smoke.txt");
const desktopScreenshot = join(evidenceDir, "task-3-stable-layout-desktop.png");
const mobileScreenshot = join(evidenceDir, "task-3-stable-layout-mobile.png");

mkdirSync(evidenceDir, { recursive: true });

const tempHome = mkdtempSync(join(tmpdir(), "ck-stable-layout-smoke-"));
const issued = createLocalToken();
const api = createDashboardApi({ home: tempHome, token: issued.token, tokenHash: issued.tokenHash });
let runningApi = null;
let browser = null;
const receipts = [];

try {
  runningApi = await listenDashboardApp(api, { port: 0, publicDir: join(repoRoot, "apps/dashboard/dist/client") });
  const dashboardUrl = runningApi.url;

  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  await page.goto(dashboardUrl, { waitUntil: "networkidle" });
  await page.waitForSelector("text=Kanban");
  const emptyDesktop = await collectLayoutMetrics(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const emptyMobile = await collectLayoutMetrics(page);

  await seedCards(runningApi.url, issued.token, api.db);
  const laneCounts = await apiLaneCounts(runningApi.url, issued.token);
  await addLongDetailFixture(runningApi.url, issued.token, api.db);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector("text=Stable backlog 00");
  await page.locator("article.task-card", { hasText: "Stable backlog 00" }).locator(".card-open").click();
  await page.waitForSelector(".detail-panel");
  const fullDesktop = await collectLayoutMetrics(page);
  await page.screenshot({ path: desktopScreenshot, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForSelector("text=Stable backlog 00");
  const fullMobile = await collectLayoutMetrics(page);
  await page.screenshot({ path: mobileScreenshot, fullPage: true });

  const desktopBytes = statSync(desktopScreenshot).size;
  const mobileBytes = statSync(mobileScreenshot).size;
  const desktopStable = stableBox(emptyDesktop.board, fullDesktop.board);
  const overloadedColumnScrollable = fullDesktop.cardLists.some((list) => list.scrollable && list.scrolled);
  const pageDidNotGrow = fullDesktop.documentScrollHeight <= emptyDesktop.documentScrollHeight + 1;
  const mobileStable = stableBox(emptyMobile.board, fullMobile.board);
  const detailStackScrollable = fullDesktop.detailStack.scrollable;
  const detailStackScrolled = fullDesktop.detailStack.scrolled;
  const pass =
    desktopStable &&
    overloadedColumnScrollable &&
    pageDidNotGrow &&
    mobileStable &&
    detailStackScrollable &&
    detailStackScrolled &&
    laneCounts.backlog === 42 &&
    laneCounts.triage === 14 &&
    laneCounts.todo === 7 &&
    desktopBytes > 10000 &&
    mobileBytes > 10000;

  writeFileSync(
    smokeEvidence,
    [
      `PASS stable-layout-smoke=${String(pass)}`,
      `url=${dashboardUrl}`,
      "manual-channel=browser use with Chrome Playwright",
      `page.goto('${dashboardUrl}') PASS`,
      "seed=42 backlog via POST /api/tasks, 14 triage and 7 todo via core fixture PASS",
      `laneCounts=${JSON.stringify(laneCounts)}`,
      `desktopStable=${String(desktopStable)}`,
      `mobileStable=${String(mobileStable)}`,
      `overloadedColumnScrollable=${String(overloadedColumnScrollable)}`,
      `detailStackScrollable=${String(detailStackScrollable)}`,
      `detailStackScrolled=${String(detailStackScrolled)}`,
      `pageDidNotGrow=${String(pageDidNotGrow)}`,
      `emptyBoardHeight=${String(emptyDesktop.board.height)}`,
      `fullBoardHeight=${String(fullDesktop.board.height)}`,
      `emptyDetailHeight=${String(emptyDesktop.detail.height)}`,
      `fullDetailHeight=${String(fullDesktop.detail.height)}`,
      `emptyMobileBoardHeight=${String(emptyMobile.board.height)}`,
      `fullMobileBoardHeight=${String(fullMobile.board.height)}`,
      `emptyMobileDetailHeight=${String(emptyMobile.detail.height)}`,
      `fullMobileDetailHeight=${String(fullMobile.detail.height)}`,
      `emptyDocumentScrollHeight=${String(emptyDesktop.documentScrollHeight)}`,
      `fullDocumentScrollHeight=${String(fullDesktop.documentScrollHeight)}`,
      `desktop=${desktopScreenshot} bytes=${String(desktopBytes)}`,
      `mobile=${mobileScreenshot} bytes=${String(mobileBytes)}`
    ].join("\n") + "\n"
  );
  if (!pass) {
    throw new Error(`CK_STABLE_LAYOUT_SMOKE_FAILED ${smokeEvidence}`);
  }
  console.log(`dashboard:stable-layout-smoke PASS ${smokeEvidence}`);
} finally {
  if (browser) {
    await browser.close();
    receipts.push("browser closed");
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

async function seedCards(baseUrl, token, db) {
  for (let index = 0; index < 42; index += 1) {
    await createApiTask(baseUrl, token, `Stable backlog ${String(index).padStart(2, "0")}`, "Overflow card");
  }
  for (let index = 0; index < 7; index += 1) {
    createCoreTask(db, {
      title: `Stable todo ${String(index).padStart(2, "0")}`,
      body: "Overflow card",
      status: "todo"
    });
  }
  for (let index = 0; index < 14; index += 1) {
    createCoreTask(db, {
      title: `Stable triage ${String(index).padStart(2, "0")}`,
      body: "Overflow card",
      status: "triage"
    });
  }
}

async function createApiTask(baseUrl, token, title, body) {
  const response = await fetch(`${baseUrl}/api/tasks`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ title, body })
  });
  if (!response.ok) {
    throw new Error(`CK_STABLE_LAYOUT_CREATE_FAILED: ${response.status}`);
  }
  const task = await response.json();
  return task.id;
}

async function apiLaneCounts(baseUrl, token) {
  const response = await fetch(`${baseUrl}/api/tasks`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  if (!response.ok) {
    throw new Error(`CK_STABLE_LAYOUT_LIST_FAILED: ${response.status}`);
  }
  const body = await response.json();
  return body.tasks.reduce(
    (counts, task) => ({
      ...counts,
      [task.status]: (counts[task.status] ?? 0) + 1
    }),
    { backlog: 0, triage: 0, todo: 0 }
  );
}

async function addLongDetailFixture(baseUrl, token, db) {
  const response = await fetch(`${baseUrl}/api/tasks`, {
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  if (!response.ok) {
    throw new Error(`CK_STABLE_LAYOUT_DETAIL_LIST_FAILED: ${response.status}`);
  }
  const body = await response.json();
  const task = body.tasks.find((entry) => entry.title === "Stable backlog 00");
  if (!task) {
    throw new Error("CK_STABLE_LAYOUT_DETAIL_TASK_MISSING");
  }
  for (let index = 0; index < 36; index += 1) {
    const commentResponse = await fetch(`${baseUrl}/api/tasks/${task.id}/comments`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ body: `Stable detail comment ${String(index).padStart(2, "0")}` })
    });
    if (!commentResponse.ok) {
      throw new Error(`CK_STABLE_LAYOUT_COMMENT_FAILED: ${commentResponse.status}`);
    }
  }
  for (let index = 0; index < 18; index += 1) {
    const now = `2026-06-08T00:${String(index).padStart(2, "0")}:00.000Z`;
    db.prepare(
      "INSERT INTO task_runs (id, task_id, role, status, started_at, heartbeat_at, finished_at, metadata_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      `r_stable_${String(index).padStart(2, "0")}`,
      task.id,
      index % 2 === 0 ? "triage" : "executor",
      "succeeded",
      now,
      now,
      now,
      JSON.stringify({ commands_run: ["pnpm test"], tests_run: ["layout smoke"], findings: [`run ${index}`] })
    );
  }
}

async function collectLayoutMetrics(page) {
  return page.evaluate(() => {
    const board = document.querySelector(".board-grid");
    const detail = document.querySelector(".detail-panel");
    const detailStack = document.querySelector(".detail-stack");
    if (!(board instanceof HTMLElement)) {
      throw new Error("stable layout nodes missing");
    }
    if (detailStack instanceof HTMLElement) {
      detailStack.scrollTop = detailStack.scrollHeight;
    }
    const rectMetrics = (element) => {
      const box = element.getBoundingClientRect();
      return {
        y: box.y,
        height: box.height
      };
    };
    for (const list of document.querySelectorAll(".card-list")) {
      if (list instanceof HTMLElement) {
        list.scrollTop = list.scrollHeight;
      }
    }
    return {
      board: rectMetrics(board),
      detail: detail instanceof HTMLElement ? rectMetrics(detail) : { y: 0, height: 0 },
      detailStack:
        detailStack instanceof HTMLElement
          ? {
              clientHeight: detailStack.clientHeight,
              scrollHeight: detailStack.scrollHeight,
              scrollTop: detailStack.scrollTop,
              scrollable: detailStack.scrollHeight > detailStack.clientHeight + 1,
              scrolled: detailStack.scrollTop > 0
            }
          : {
              clientHeight: 0,
              scrollHeight: 0,
              scrollTop: 0,
              scrollable: false,
              scrolled: false
            },
      documentScrollHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      cardLists: Array.from(document.querySelectorAll(".card-list")).map((list) => {
        if (!(list instanceof HTMLElement)) {
          throw new Error("card list node missing");
        }
        return {
          clientHeight: list.clientHeight,
          scrollHeight: list.scrollHeight,
          scrollTop: list.scrollTop,
          scrollable: list.scrollHeight > list.clientHeight + 1,
          scrolled: list.scrollTop > 0
        };
      })
    };
  });
}

function stableBox(before, after) {
  return Math.abs(before.y - after.y) <= 1 && Math.abs(before.height - after.height) <= 1;
}
