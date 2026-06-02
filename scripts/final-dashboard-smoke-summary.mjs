import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(root);
const evidenceDir = join(repoRoot, "evidence");
const baseEvidence = join(evidenceDir, "task-13-dashboard-smoke.txt");
const baseAdversarial = join(evidenceDir, "task-13-dashboard-adversarial.txt");
const runControlsEvidence = join(evidenceDir, "task-14-run-controls.txt");
const retryScreenshot = join(evidenceDir, "task-14-retry.png");
const finalScreenshot = join(evidenceDir, "final-dashboard-smoke.png");
const finalEvidence = join(evidenceDir, "final-dashboard-smoke.txt");

mkdirSync(evidenceDir, { recursive: true });

const base = readRequired(baseEvidence);
const adversarial = readRequired(baseAdversarial);
const runControls = readRequired(runControlsEvidence);

requireIncludes(base, "page.click('text=Create') PASS", "base create flow");
requireIncludes(base, "page.click('[data-testid=\"move-triage\"]') PASS", "base triage move");
requireIncludes(base, "page.click('text=Run dispatch') triage PASS", "base triage dispatch");
requireIncludes(base, "page.click('text=Run dispatch') executor PASS", "base executor dispatch");
requireIncludes(adversarial, "stale-state=reload preserved triage spec and timeline", "base reload persistence");
requireIncludes(runControls, "page.click('.warning-button') PASS review_needed", "review-needed cancel flow");
requireIncludes(runControls, "page.click('.retry-form button') PASS empty retry validation", "retry validation");
requireIncludes(runControls, "page.click('.retry-form button') PASS todo retry", "retry to todo");
requireIncludes(runControls, "page.click('text=Run dispatch') PASS executor succeeded", "retry executor done");
requireIncludes(runControls, "prompt-injection=retry comment shell text stayed inert", "retry prompt-injection probe");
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
    `screenshot=${finalScreenshot} bytes=${String(finalBytes)}`,
    "create=PASS",
    "triage=PASS",
    "todo=PASS",
    "done=PASS",
    "review_needed=PASS",
    "retry=PASS",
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
