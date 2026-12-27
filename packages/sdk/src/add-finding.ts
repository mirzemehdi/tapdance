import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { TapdanceError } from "@tapdance/core";
import { loadBaseline } from "./baseline.js";
import { FINDINGS_FILE, checkpointRef, readFindings, validateFinding, writeFindings, type Finding } from "./findings.js";
import { proofData, renderProofHtml, renderProofMessage } from "./proof-page.js";
import type { ScenarioReport } from "./scenario.js";
import type { Tapdance } from "./tapdance.js";

export interface AddFindingInput {
  title: string;
  detail?: string;
  /** The name of a checkpoint the run passed; default: the last one it passed. */
  checkpoint?: string;
}

export interface AddFindingOptions {
  /** Checks the folder of the run's baseline before its screenshots are read for the page; what it throws leaves them out. */
  resolveBaseline?: (folder: string) => string;
}

export interface AddFindingResult {
  finding: Finding;
  findingsPath: string;
  /** How many findings the file holds now. */
  count: number;
  proofPath: string;
  proofMessagePath: string;
}

/**
 * The report of the run in `dir`, with its files looked up in that folder by name: the report holds
 * the paths of the machine that wrote it, and a file a page reads must be one of this folder.
 */
async function reportIn(dir: string): Promise<ScenarioReport> {
  let report: ScenarioReport;
  try {
    report = JSON.parse(await readFile(join(dir, "report.json"), "utf8")) as ScenarioReport;
    if (!Array.isArray(report.steps) || !Array.isArray(report.checks) || !Array.isArray(report.verdict?.criteria) || typeof report.evidenceDir !== "string") throw new Error("not a run's report");
  } catch {
    throw new TapdanceError("USAGE", `The folder ${dir} has no report.json of a scenario run`, { hint: "Name the folder of a run; `tapdance run <file> --out <folder>` writes a run to a folder you name." });
  }
  const here = (path: string) => join(dir, basename(path));
  const moved = (path: string) => (dirname(path) === report.evidenceDir ? here(path) : path);
  return {
    ...report,
    evidenceDir: dir,
    steps: report.steps.map((s) => (s.evidence ? { ...s, evidence: Object.fromEntries(Object.entries(s.evidence).map(([kind, path]) => [kind, here(path)])) } : s)),
    verdict: { ...report.verdict, criteria: report.verdict.criteria.map((c) => (c.files ? { ...c, files: c.files.map((f) => (f.endsWith("-diff.png") ? here(f) : moved(f))) } : c)) },
    proofPath: join(dir, "proof.html"),
    proofMessagePath: join(dir, "proof-message.txt"),
  };
}

/** One at a time per folder: two findings added at once must both be in the file. */
const queues = new Map<string, Promise<unknown>>();

/**
 * Adds a finding the caller claims to the run in `folder`, pointing at a checkpoint of that run, and
 * writes the run's proof.html and proof-message.txt again with it. The finding is marked `agent`;
 * its evidence is `screenshot` when the checkpoint's screenshot is in the folder and `none`
 * otherwise. report.json and the verdict are not touched: a claim decides nothing.
 */
export function addFinding(folder: string, input: AddFindingInput, options: AddFindingOptions = {}): Promise<AddFindingResult> {
  const dir = resolve(folder);
  const result = (queues.get(dir) ?? Promise.resolve()).catch(() => undefined).then(() => add(dir, input, options));
  queues.set(dir, result);
  return result.finally(() => {
    if (queues.get(dir) === result) queues.delete(dir);
  });
}

async function add(dir: string, input: AddFindingInput, options: AddFindingOptions): Promise<AddFindingResult> {
  const report = await reportIn(dir);
  const taken = report.steps.filter((s) => s.status === "pass" && s.checkpoint);
  const step = input.checkpoint === undefined ? taken.at(-1) : taken.find((s) => s.checkpoint!.name === input.checkpoint);
  if (input.checkpoint !== undefined && !step) {
    throw new TapdanceError("USAGE", `The run has no checkpoint "${input.checkpoint}"${taken.length ? `; its checkpoints: ${taken.map((s) => s.checkpoint!.name).join(", ")}` : "; it passed no checkpoint"}`, {
      hint: "Name a checkpoint the run passed, or name none: the finding then points at the last one.",
    });
  }
  const checkpoint = step ? await checkpointRef(dir, step) : undefined;
  const finding = validateFinding(
    {
      title: input.title,
      ...(input.detail !== undefined ? { detail: input.detail } : {}),
      source: "agent",
      evidence: checkpoint?.screenshot ? "screenshot" : "none",
      ...(checkpoint ? { checkpoint } : {}),
    },
    "to add",
  );
  const findings = await writeFindings(dir, [...((await readFindings(dir)) ?? []), finding]);
  let baseline;
  try {
    baseline = report.baseline ? await loadBaseline((options.resolveBaseline ?? ((f) => f))(report.baseline)) : undefined;
  } catch {
    // The baseline's folder is gone or not allowed: the page keeps the comparison's words and has no picture of before.
  }
  await writeFile(report.proofPath, renderProofHtml(await proofData(report, baseline, findings)));
  await writeFile(report.proofMessagePath, renderProofMessage(report, findings));
  return { finding: findings.at(-1)!, findingsPath: join(dir, FINDINGS_FILE), count: findings.length, proofPath: report.proofPath, proofMessagePath: report.proofMessagePath };
}

/** The folder of the latest scenario run this session wrote, from its artifacts; nothing when it ran none. */
export async function latestRunDir(tapdance: Tapdance): Promise<string | undefined> {
  const reports = (await tapdance.listArtifacts()).filter((a) => basename(a.path) === "report.json" && existsSync(a.path));
  return reports.length ? dirname(reports.at(-1)!.path) : undefined;
}
