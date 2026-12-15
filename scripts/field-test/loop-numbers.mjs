#!/usr/bin/env node
// Prints the numbers of scenario runs as one Markdown table, for the "Loop numbers" section of an
// evidence record. Dev tooling: it reads report.json files that `tapdance run` or run_scenario wrote,
// and touches no device.
//
//   node scripts/field-test/loop-numbers.mjs <folder> [<folder> ...]
//
// A folder is one run's evidence folder (it holds report.json) or a folder of such folders, for
// example <artifacts>/<session>/runs.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const folders = process.argv.slice(2);
if (folders.length === 0) {
  console.error("Usage: node scripts/field-test/loop-numbers.mjs <run folder or folder of runs> [...]");
  process.exit(1);
}

const runs = [];
for (const folder of folders.map((f) => resolve(f))) {
  const found = existsSync(join(folder, "report.json"))
    ? [folder]
    : (existsSync(folder) ? readdirSync(folder) : []).map((name) => join(folder, name)).filter((dir) => existsSync(join(dir, "report.json")));
  if (found.length === 0) {
    console.error(`No report.json in ${folder} or in the folders inside it`);
    process.exit(1);
  }
  for (const dir of found) runs.push({ name: basename(dir), report: JSON.parse(readFileSync(join(dir, "report.json"), "utf8")) });
}
runs.sort((a, b) => String(a.report.startedAt).localeCompare(String(b.report.startedAt)));

const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const cell = (value) => String(value).replace(/\|/g, "\\|").replace(/\s+/g, " ");
const missing = "not in the report";

let stepsPassedVerdictFailed = 0;
const rows = runs.map(({ name, report }) => {
  const steps = report.steps ?? [];
  const checks = report.checks ?? [];
  const verdict = report.verdict?.status ?? report.status;
  const slowest = steps.reduce((a, b) => (a === undefined || b.durationMs > a.durationMs ? b : a), undefined);
  // The count a script can make: the steps say the flow worked, a check or a comparison says it did not.
  const falseSuccess = steps.length > 0 && steps.every((s) => s.status === "pass") && verdict === "fail";
  if (falseSuccess) stepsPassedVerdictFailed += 1;
  const lease = report.leaseMs !== undefined ? seconds(report.leaseMs) : report.leased ? missing : "kept device";
  const run = report.leaseMs !== undefined ? seconds(report.durationMs - report.leaseMs) : `${seconds(report.durationMs)}${report.leased ? " with the lease" : ""}`;
  const checked = checks.length > 0 && checks.every((c) => typeof c.durationMs === "number") ? seconds(checks.reduce((sum, c) => sum + c.durationMs, 0)) : missing;
  return [
    name,
    report.scenario,
    report.startedAt,
    lease,
    run,
    checked,
    slowest ? `${slowest.index} ${slowest.name} (${seconds(slowest.durationMs)})` : "no steps",
    String(verdict).toUpperCase(),
    falseSuccess ? "yes" : "no",
  ];
});

const header = ["Run", "Scenario", "Started", "Lease", "Run", "Checks", "Slowest step", "Verdict", "Steps passed, verdict FAIL"];
console.log(`| ${header.join(" | ")} |`);
console.log(`| ${header.map(() => "---").join(" | ")} |`);
for (const row of rows) console.log(`| ${row.map(cell).join(" | ")} |`);
console.log("");
console.log(`Runs: ${runs.length}. Every step passed while the verdict was FAIL (a check or a comparison failed): ${stepsPassedVerdictFailed}.`);
console.log("Counted by hand, not here: the times the agent said the app works while the verdict was FAIL or UNSURE, or with no run.");
