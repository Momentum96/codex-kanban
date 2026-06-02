import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const evidencePath = join(root, "evidence", "task-16-demo-cli.txt");

execFileSync("bash", ["scripts/demo-cli-flow.sh"], {
  cwd: root,
  stdio: "inherit"
});

if (!existsSync(evidencePath)) {
  throw new Error("CK_E2E_EVIDENCE_MISSING: evidence/task-16-demo-cli.txt");
}

const evidence = readFileSync(evidencePath, "utf8");
if (!evidence.includes("PASS CLI fake-worker demo") || !evidence.includes("final_status=done")) {
  throw new Error("CK_E2E_CLI_DEMO_FAILED: expected PASS and final_status=done");
}

console.log("test:e2e PASS CLI fake-worker board flow");
