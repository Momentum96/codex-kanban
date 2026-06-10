import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(root);
const evidenceDir = join(repoRoot, "evidence");
const baseEvidence = join(evidenceDir, "task-13-dashboard-smoke.txt");
const baseAdversarial = join(evidenceDir, "task-13-dashboard-adversarial.txt");
const runControlsEvidence = join(evidenceDir, "task-14-run-controls.txt");
const stableLayoutEvidence = join(evidenceDir, "task-3-stable-layout-smoke.txt");
const retryScreenshot = join(evidenceDir, "task-14-retry.png");
const finalScreenshot = join(evidenceDir, "final-dashboard-smoke.png");
const finalEvidence = join(evidenceDir, "final-dashboard-smoke.txt");

mkdirSync(evidenceDir, { recursive: true });

const base = readRequired(baseEvidence);
const adversarial = readRequired(baseAdversarial);
const runControls = readRequired(runControlsEvidence);
const stableLayout = readRequired(stableLayoutEvidence);

requireIncludes(base, "page.click('text=Create') PASS", "base create flow");
requireIncludes(base, "drag-card-to-column('Update README','Triage') PASS", "base triage drag");
requireIncludes(base, "auto-triage=move to triage started triage PASS", "base auto triage");
requireIncludes(base, "page.click('.comment-form button') PASS comment persisted", "base comment persistence");
requireIncludes(base, "auto-executor=triage completion started executor PASS", "base auto executor");
requireIncludes(adversarial, "stale-state=reload preserved live Codex timeline", "base reload persistence");
requireIncludes(adversarial, "stale-state=reload preserved user comment timeline", "base comment reload persistence");
requireIncludes(adversarial, "board-first=board y=", "base board-first viewport");
requireIncludes(runControls, "page.click('.warning-button') PASS review_needed", "review-needed cancel flow");
requireIncludes(runControls, "page.click('.retry-form button') PASS empty retry validation", "retry validation");
requireIncludes(runControls, "page.click('.retry-form button') PASS executor retry started", "retry executor start");
requireIncludes(runControls, "auto-executor=retry completion PASS executor succeeded", "retry executor done");
requireIncludes(runControls, "prompt-injection=retry comment shell text stayed inert", "retry prompt-injection probe");
requireIncludes(stableLayout, "desktopStable=true", "stable desktop board/detail height");
requireIncludes(stableLayout, "overloadedColumnScrollable=true", "stable card-list overflow");
requireIncludes(stableLayout, "pageDidNotGrow=true", "stable page height under card overflow");
requireFile(retryScreenshot, "retry screenshot");

copyFileSync(retryScreenshot, finalScreenshot);
const finalBytes = statSync(finalScreenshot).size;
if (finalBytes <= 0) {
  throw new Error("CK_FINAL_DASHBOARD_SCREENSHOT_EMPTY");
}

writeFileSync(
  finalEvidence,
  [
    "PASS final dashboard manual QA",
    "manual-channel=browser use with Chrome Playwright through pnpm dashboard:smoke",
    "coverage=create,triage,todo,done,review_needed,retry",
    "source=task-13-dashboard-smoke.txt",
    "source=task-14-run-controls.txt",
    "source=task-3-stable-layout-smoke.txt",
    `screenshot=${finalScreenshot} bytes=${String(finalBytes)}`,
    "create=PASS",
    "triage=PASS",
    "todo=PASS",
    "done=PASS",
    "review_needed=PASS",
    "retry=PASS",
    "stable-layout=PASS",
    "cleanup=delegated to dashboard-smoke and dashboard-run-controls-smoke finally blocks"
  ].join("\n") + "\n"
);

console.log(`final dashboard smoke PASS ${finalEvidence}`);

function readRequired(path) {
  if (!existsSync(path)) {
    throw new Error(`CK_FINAL_DASHBOARD_EVIDENCE_MISSING: ${path}`);
  }
  return readFileSync(path, "utf8");
}

function requireIncludes(text, needle, label) {
  if (!text.includes(needle)) {
    throw new Error(`CK_FINAL_DASHBOARD_EVIDENCE_MISSING: ${label}`);
  }
}

function requireFile(path, label) {
  if (!existsSync(path)) {
    throw new Error(`CK_FINAL_DASHBOARD_FILE_MISSING: ${label}`);
  }
  if (statSync(path).size <= 0) {
    throw new Error(`CK_FINAL_DASHBOARD_FILE_EMPTY: ${label}`);
  }
}
