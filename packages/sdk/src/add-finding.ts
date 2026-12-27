import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { TapdanceError } from "@tapdance/core";
import { loadBaseline } from "./baseline.js";
import { FINDINGS_FILE, REPLAY_PREFIX, checkpointRef, fitFindings, readFindings, replayOutcome, saveFindings, validateFinding, type Finding, type ShownFinding } from "./findings.js";
import { parseProofReport } from "./proof-comment.js";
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
  /**
   * Only when the page written again has less than the run's own page could have: each note names a
   * file or folder the page is made from that could not be read, and what the page is without.
   */
  notes?: string[];
}

/**
 * The report of the run in `dir`, with its files looked up in that folder by name: the report holds
 * the paths of the machine that wrote it, and a file a page reads must be one of this folder.
 */
export async function reportIn(dir: string): Promise<ScenarioReport> {
  const file = join(dir, "report.json");
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    throw new TapdanceError("USAGE", `The folder ${dir} has no report.json of a scenario run`, { hint: "Name the folder of a run; `tapdance run <file> --out <folder>` writes a run to a folder you name." });
  }
  // The fields the pull request comment reads are checked the way it checks them; the page reads more, see `add`.
  parseProofReport(text, file);
  const report = JSON.parse(text) as ScenarioReport;
  if (typeof report.evidenceDir !== "string") throw unfit(file, "evidenceDir is not a folder's path");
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

function unfit(file: string, what: string): TapdanceError {
  return new TapdanceError("USAGE", `${file} is not a report of \`tapdance run\` a page can be made from: ${what}`, { hint: "Name the folder a `tapdance run` wrote (its --out); the report in it is read as it is." });
}

/** The files of the run the page shows or plays, by their names in the folder. */
function pageFiles(report: ScenarioReport): string[] {
  const steps = report.steps.flatMap((s) => [...((s.checkpoint && s.status === "pass") || s.status === "fail" ? [s.evidence?.screenshot] : []), s.action === "start_recording" && s.status === "pass" ? s.evidence?.recording : undefined]);
  const differences = report.verdict.criteria.flatMap((c) => (c.files ?? []).filter((f) => f.endsWith("-diff.png")));
  return [...new Set([...steps, ...differences].flatMap((f) => (f ? [f] : [])))];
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
  return queued(dir, () => add(dir, input, options));
}

/** Runs `work` after every earlier change to the findings of the run in `dir` in this process. */
export function queued<T>(dir: string, work: () => Promise<T>): Promise<T> {
  const result = (queues.get(dir) ?? Promise.resolve()).catch(() => undefined).then(work);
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
  const existing = (await readFindings(dir)) ?? [];
  const written = await writeAgain(dir, report, existing, [...existing, finding], options);
  return { finding: written.findings.at(-1)!, findingsPath: written.findingsPath, count: written.findings.length, proofPath: report.proofPath, proofMessagePath: report.proofMessagePath, ...(written.notes ? { notes: written.notes } : {}) };
}

/**
 * Writes the findings of the run in `dir` as `next`, and its proof.html and proof-message.txt again
 * with them. `existing` is what the file held: a finding in it that Tapdance did not decide is refused.
 */
export async function writeAgain(dir: string, report: ScenarioReport, existing: Finding[], next: Finding[], options: AddFindingOptions): Promise<{ findings: Finding[]; findingsPath: string; notes?: string[] }> {
  // Who says so is not the file's to change: a finding marked as decided by Tapdance needs the failed check of this run behind it.
  const unbacked = existing.find((f) => f.source === "tapdance" && !report.checks.some((c) => c.id === f.check && c.status === "fail"));
  if (unbacked) {
    throw new TapdanceError("USAGE", `${join(dir, FINDINGS_FILE)} holds a finding decided by Tapdance for the check ${unbacked.check}, and that check did not fail in this run's report.json`, {
      hint: "A run writes the findings Tapdance decides; take that finding out of the file, or mark it as the agent's (source: agent, no check, and evidence: none or, with its checkpoint's screenshot, screenshot).",
    });
  }
  const findings = fitFindings(next);

  const notes: string[] = [];
  let baseline;
  if (report.baseline) {
    try {
      baseline = await loadBaseline((options.resolveBaseline ?? ((f) => f))(report.baseline));
    } catch {
      notes.push(`The baseline's folder ${basename(report.baseline)} cannot be read: the page is written without the baseline's screenshots.`);
    }
  }
  // A baseline that named a screenshot had it on the run's own page.
  const compared = new Set([...report.steps.flatMap((s) => (s.checkpoint ? [s.checkpoint.name] : [])), ...report.verdict.criteria.flatMap((c) => (c.kind === "checkpoint" ? [c.name] : []))]);
  for (const [name, saved] of baseline?.checkpoints ?? []) {
    if (compared.has(name) && saved.screenshot && !existsSync(saved.screenshot)) notes.push(`The baseline's screenshot ${basename(saved.screenshot)} is not in the baseline's folder: the page is written without it.`);
  }
  for (const path of pageFiles(report)) {
    if (!existsSync(path)) notes.push(`${basename(path)} is not in the folder: the page is written without it.`);
  }

  // A replay's status is words Tapdance stands behind: the page takes it from the report of the replay's run, never from the file.
  const shown: ShownFinding[] = await Promise.all(
    findings.map(async (f) => {
      if (!f.replay?.run) return f;
      const status = await reportIn(join(dir, f.replay.run)).then(
        (replay) => replayOutcome(report, f, replay),
        () => undefined,
      );
      return status ? { ...f, replay: { ...f.replay, status } } : { ...f, replayMissing: true };
    }),
  );

  // Everything is made before anything is written: a page that cannot be made leaves the folder as it was.
  let html: string;
  let message: string;
  try {
    html = renderProofHtml(await proofData(report, baseline, shown));
    message = renderProofMessage(report, shown);
  } catch (error) {
    throw unfit(join(dir, "report.json"), (error as Error).message);
  }
  // The findings file last: a page or message that cannot be written leaves the file as it was, so the call can be made again.
  await writeFile(report.proofPath, html);
  await writeFile(report.proofMessagePath, message);
  await saveFindings(dir, findings);
  return { findings, findingsPath: join(dir, FINDINGS_FILE), ...(notes.length ? { notes } : {}) };
}

/** The folder of the latest scenario run this session wrote, from its artifacts; nothing when it ran none. */
export async function latestRunDir(tapdance: Tapdance): Promise<string | undefined> {
  const reports = (await tapdance.listArtifacts()).filter((a) => basename(a.path) === "report.json" && existsSync(a.path));
  // The replay of a finding, in a folder of the finding's run folder, is passed over: the default stays the run the finding belongs to.
  const replay = async (path: string) =>
    existsSync(join(dirname(dirname(path)), "report.json")) &&
    (await readFile(path, "utf8").then(
      (text) => String((JSON.parse(text) as { scenario?: unknown }).scenario).startsWith(REPLAY_PREFIX),
      () => false,
    ));
  for (const report of reports.reverse()) if (!(await replay(report.path))) return dirname(report.path);
  return undefined;
}
