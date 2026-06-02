#!/usr/bin/env node
import { describeCore } from "@codex-kanban/core";

export function runCli(argv: string[] = process.argv.slice(2)): void {
  if (argv.includes("--version")) {
    console.log("0.1.0");
    return;
  }

  console.log(`ck scaffold ready: ${describeCore()}`);
}

runCli();
