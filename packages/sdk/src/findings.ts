import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { TapdanceError, redactObject } from "@tapdance/core";
import type { CheckResult, CheckpointAudit } from "./checks.js";
import type { ScenarioReport, StepReport } from "./scenario.js";
import { fingerprintOf, type FingerprintElement } from "./tapdance.js";

/**
 * `findings.json` in a run's folder: what the run found, each finding with who says so and with the
 * evidence the run captured for it. A finding one of the run's checks decided is marked `tapdance`;
 * every other finding is a claim and is marked `agent`. The two are never mixed: a check belongs to
 * a finding of the first kind only, and the evidence labels of a check are not a claim's to carry.
 * A finding does not enter the verdict: a check's finding has the effect its check has, a claim none.
 */

export const FINDINGS_FILE = "findings.json";
const FINDINGS_VERSION = 1;

/** Who says so: `tapdance` for a finding one of the run's checks decided, `agent` for a claim. */
const FINDING_SOURCES = ["tapdance", "agent"] as const;
/**
 * What the run captured for a finding, never what its writer says: `crash` (the crashes check: a crash
 * report or crash lines), `log` (the fault_logs check: log lines), `audit` (the accessibility audit of
 * a checkpoint's UI tree), `screenshot` (the screenshot of the checkpoint a claim points at), `none`.
 */
const FINDING_EVIDENCE = ["crash", "log", "audit", "screenshot", "none"] as const;
/** The checks a run writes findings for, each with the evidence it captures. */
const CHECK_EVIDENCE = { crashes: "crash", fault_logs: "log", accessibility: "audit" } as const;
/**
 * What a replay of a finding showed: `reproduced` (every step before the expectation passed and the
 * expectation failed), `not-reproduced` (every step passed, the expectation too), `not-replayed` (a
 * step before the expectation failed, or the replay could not start: the screen was never judged).
 */
const REPLAY_STATUSES = ["reproduced", "not-reproduced", "not-replayed"] as const;
/** A replay's status in the words the page and the message use. */
export const REPLAY_WORDS: Record<(typeof REPLAY_STATUSES)[number], string> = { reproduced: "reproduced by replay", "not-reproduced": "not reproduced", "not-replayed": "not replayed" };

const TITLE_MAX = 200;
const DETAIL_MAX = 2000;
const NAME_MAX = 100;

/** A file by its name in the run's folder: no path, no address, so a page can link it and stay in its folder. */
const fileName = z.string().min(1).max(255).regex(/^(?!\.{1,2}$)[^/\\:]+$/, "a file's name in the run's folder, with no path");

const CheckpointRefSchema = z
  .object({
    /** The checkpoint's name in the scenario. */
    name: z.string().min(1).max(NAME_MAX),
    /** The index of the step that took it, as in report.json. */
    step: z.number().int().min(1),
    screenshot: fileName.optional(),
    tree: fileName.optional(),
    /** The screen's content without positions (role, label, value, id and states of each element, the status bar left out), as SHA-256. */
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/, "64 hex characters").optional(),
  })
  .strict();

const ReplaySchema = z
  .object({
    status: z.enum(REPLAY_STATUSES),
    /** The name of the replay's scenario file, as text: the file is beside the scenario it was made from, not in the run's folder. */
    scenario: fileName.optional(),
    /** The folder of the replay's own run, inside the run's folder; absent when the replay could not start. */
    run: fileName.optional(),
    /** When the replay ended. */
    at: z.iso.datetime(),
  })
  .strict()
  .superRefine((r, ctx) => {
    if (r.status !== "not-replayed" && r.run === undefined) ctx.addIssue({ code: "custom", path: ["run"], message: `The status ${r.status} needs the folder of the replay's run` });
  });

const FindingSchema = z
  .object({
    title: z.string().min(1).max(TITLE_MAX),
    detail: z.string().min(1).max(DETAIL_MAX).optional(),
    source: z.enum(FINDING_SOURCES),
    /** The check that decided it; on a `tapdance` finding only. */
    check: z.enum(["crashes", "fault_logs", "accessibility"]).optional(),
    evidence: z.enum(FINDING_EVIDENCE),
    checkpoint: CheckpointRefSchema.optional(),
    /** Files of the run's folder with the data behind it: the crash lines, the log, the audit. */
    files: z.array(fileName).min(1).max(20).optional(),
    /** The outcome of the latest replay of the finding; it changes neither the evidence label nor the run's verdict. */
    replay: ReplaySchema.optional(),
  })
  .strict()
  .superRefine((f, ctx) => {
    if (f.source === "tapdance" && f.check === undefined) ctx.addIssue({ code: "custom", path: ["check"], message: "A finding Tapdance decided names the check that decided it" });
    if (f.source === "agent" && f.check !== undefined) ctx.addIssue({ code: "custom", path: ["check"], message: "A claimed finding has no check" });
    if (f.source === "tapdance" && f.check !== undefined && f.evidence !== CHECK_EVIDENCE[f.check]) ctx.addIssue({ code: "custom", path: ["evidence"], message: `The evidence of the check ${f.check} is ${CHECK_EVIDENCE[f.check]}` });
    if (f.source === "agent" && f.evidence !== "screenshot" && f.evidence !== "none") ctx.addIssue({ code: "custom", path: ["evidence"], message: `${f.evidence} is the evidence of a check; a claimed finding has screenshot or none` });
    if (f.evidence === "screenshot" && !f.checkpoint?.screenshot) ctx.addIssue({ code: "custom", path: ["checkpoint"], message: "The evidence screenshot needs the checkpoint and its screenshot file" });
  });

const FindingsFileSchema = z.object({ version: z.literal(FINDINGS_VERSION, { error: `version must be ${FINDINGS_VERSION}` }), findings: z.array(FindingSchema).max(1000) }).strict();

export type Finding = z.output<typeof FindingSchema>;
export type FindingCheckpoint = z.output<typeof CheckpointRefSchema>;
export type FindingsFile = z.output<typeof FindingsFileSchema>;
export type FindingSource = (typeof FINDING_SOURCES)[number];
export type FindingEvidence = (typeof FINDING_EVIDENCE)[number];
export type FindingReplay = z.output<typeof ReplaySchema>;
export type ReplayStatus = (typeof REPLAY_STATUSES)[number];

/** The step types that state an expectation: what a replay ends with. */
export const REPLAY_EXPECTATIONS: readonly string[] = ["expect_visible", "expect_not_visible", "expect_app"];
/** What the name of a scenario that replays a finding starts with. */
export const REPLAY_PREFIX = "Replay: ";
/** The name of the scenario that replays a finding. */
export const replayName = (finding: Pick<Finding, "title">) => cut(`${REPLAY_PREFIX}${finding.title}`, 200);

/**
 * What the report of a replay's run says about `finding` of the run `run`; nothing when that run is
 * not a replay of the finding: its steps have to be the run's steps up to the finding's checkpoint,
 * by action and by name, and then one expectation.
 */
export function replayOutcome(run: Pick<ScenarioReport, "steps">, finding: Finding, replay: Pick<ScenarioReport, "scenario" | "steps">): ReplayStatus | undefined {
  const upTo = finding.checkpoint?.step;
  const last = replay.steps.at(-1);
  if (upTo === undefined || !last || replay.scenario !== replayName(finding) || replay.steps.length !== upTo + 1 || !REPLAY_EXPECTATIONS.includes(last.action)) return undefined;
  const before = replay.steps.slice(0, -1);
  if (before.some((s, i) => s.action !== run.steps[i]?.action || s.name !== run.steps[i]?.name)) return undefined;
  // A step before the expectation failed or was skipped: the screen was not reached as the run reached it.
  if (before.some((s) => s.status !== "pass")) return "not-replayed";
  if (last.status === "pass") return "not-reproduced";
  // Only what the screen shows reproduces a finding: a lost device or a backend that cannot answer says nothing.
  return last.status === "fail" && last.error?.code === "ASSERTION_FAILED" ? "reproduced" : "not-replayed";
}

/** A finding as a page shows it: a replay whose run is not in the folder, or is not this finding's, is marked. */
export type ShownFinding = Finding & { replayMissing?: boolean };

const DOCS = "See https://github.com/mirzemehdi/tapdance/blob/main/docs/findings.md for the format.";

function invalid(source: string, issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): TapdanceError {
  const path = (p: ReadonlyArray<PropertyKey>) => p.map((k, i) => (typeof k === "number" ? `[${k}]` : `${i === 0 ? "" : "."}${String(k)}`)).join("");
  const lines = issues.map((i) => (i.path.length ? `${path(i.path)}: ${i.message}` : i.message));
  return new TapdanceError("USAGE", `Invalid findings file ${source}: ${lines.slice(0, 5).join("; ")}${lines.length > 5 ? ` (+${lines.length - 5} more)` : ""}`, { hint: DOCS, details: { issues: lines } });
}

/** Checks one finding; a bad one fails with USAGE and what is wrong with it. */
export function validateFinding(value: unknown, source = "finding"): Finding {
  const parsed = FindingSchema.safeParse(value);
  if (!parsed.success) throw invalid(source, parsed.error.issues);
  return parsed.data;
}

/** Reads the text of a findings file. A file that is not JSON, has another version or a key it does not know fails with USAGE. */
export function parseFindings(text: string, source = FINDINGS_FILE): FindingsFile {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new TapdanceError("USAGE", `Cannot read the findings file ${source}: ${(error as Error).message.split("\n")[0]}`, { hint: DOCS });
  }
  const parsed = FindingsFileSchema.safeParse(value);
  if (!parsed.success) throw invalid(source, parsed.error.issues);
  return parsed.data;
}

/** The findings of the run in `dir`, or nothing when the folder has no findings file. */
export async function readFindings(dir: string): Promise<Finding[] | undefined> {
  const path = join(dir, FINDINGS_FILE);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new TapdanceError("USAGE", `Cannot read the findings file ${path}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
  }
  return parseFindings(text, path).findings;
}

// A cut inside an emoji leaves no half of it.
export const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : text);

/**
 * The findings as the file holds them: secrets taken out first, then each text cut to its limit
 * (taking a secret out can make a text longer), then checked. What this returns is what the parser reads.
 */
export function fitFindings(findings: Finding[]): Finding[] {
  const fitted = redactObject(findings).map((f) => ({
    ...f,
    title: cut(f.title, TITLE_MAX),
    ...(f.detail !== undefined ? { detail: cut(f.detail, DETAIL_MAX) } : {}),
    ...(f.checkpoint ? { checkpoint: { ...f.checkpoint, name: cut(f.checkpoint.name, NAME_MAX) } } : {}),
  }));
  const parsed = FindingsFileSchema.safeParse({ version: FINDINGS_VERSION, findings: fitted });
  if (!parsed.success) throw invalid("to write", parsed.error.issues);
  return parsed.data.findings;
}

/** Writes findings that went through `fitFindings`: to a file beside it, then renamed, so a reader never sees half a file. */
export async function saveFindings(dir: string, fitted: Finding[]): Promise<void> {
  const path = join(dir, FINDINGS_FILE);
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, `${JSON.stringify({ version: FINDINGS_VERSION, findings: fitted }, null, 2)}\n`);
  try {
    await rename(tmp, path);
  } catch (error) {
    await rm(tmp, { force: true });
    throw error;
  }
}

/** Writes the run's findings file, with secrets taken out, and returns the findings as written. */
export async function writeFindings(dir: string, findings: Finding[]): Promise<Finding[]> {
  const fitted = fitFindings(findings);
  await saveFindings(dir, fitted);
  return fitted;
}
/** The file's name when it is in the run's folder under a name a finding may carry. */
const named = (dir: string, path: string | undefined) => (path && fileName.safeParse(basename(path)).success && existsSync(join(dir, basename(path))) ? basename(path) : undefined);

/** A passed checkpoint as a finding points at it: its name, its step and its files in the run's folder, with the fingerprint of its saved UI tree. */
export async function checkpointRef(dir: string, step: StepReport): Promise<FindingCheckpoint | undefined> {
  if (!step.checkpoint) return undefined;
  const screenshot = named(dir, step.evidence?.screenshot);
  const tree = named(dir, step.evidence?.tree);
  let fingerprint: string | undefined;
  if (tree) {
    try {
      const saved = JSON.parse(await readFile(join(dir, tree), "utf8")) as { elements?: FingerprintElement[] };
      if (Array.isArray(saved.elements)) fingerprint = createHash("sha256").update(fingerprintOf(saved.elements)).digest("hex");
    } catch {
      // A tree that cannot be read gives no fingerprint; the finding still points at the checkpoint.
    }
  }
  // The report's name has its secrets taken out, which can leave it over the limit.
  return { name: cut(step.checkpoint.name, NAME_MAX), step: step.index, ...(screenshot ? { screenshot } : {}), ...(tree ? { tree } : {}), ...(fingerprint ? { fingerprint } : {}) };
}

/**
 * The findings Tapdance decides itself: one for a failed crashes check, one for a failed fault_logs
 * check, and for a failed accessibility check one per checkpoint whose audit has errors. A check that
 * passed, is unsure or is only reported gives none.
 */
export async function findingsOfChecks(dir: string, steps: StepReport[], checks: CheckResult[], audits: CheckpointAudit[]): Promise<Finding[]> {
  const findings: Finding[] = [];
  // No text is cut here: writeFindings takes the secrets out first and cuts after.
  const text = (lines: string[] | undefined) => (lines?.some((l) => l.trim()) ? { detail: lines.join("\n") } : {});
  // A check that failed and says nothing still gives a finding the file can hold.
  const title = (c: CheckResult) => c.summary.trim() || `The check ${c.id} failed`;
  const files = (paths: string[] | undefined) => {
    const names = (paths ?? []).flatMap((p) => named(dir, p) ?? []);
    return names.length ? { files: names } : {};
  };
  for (const c of checks) {
    if (c.status !== "fail") continue;
    if (c.id === "crashes" || c.id === "fault_logs") {
      findings.push({ title: title(c), ...text(c.details), source: "tapdance", check: c.id, evidence: CHECK_EVIDENCE[c.id], ...files(c.files) });
    }
    if (c.id === "accessibility") {
      for (const a of audits) {
        const errors = a.report.findings.filter((f) => f.severity === "error");
        if (errors.length === 0) continue;
        const step = steps.find((s) => s.checkpoint?.name === a.checkpoint);
        const checkpoint = step ? await checkpointRef(dir, step) : undefined;
        findings.push({
          title: `${errors.length} accessibility error${errors.length === 1 ? "" : "s"} at checkpoint "${a.checkpoint}"`,
          ...text(errors.map((f) => `${f.detail} (${f.ref})`)),
          source: "tapdance",
          check: c.id,
          evidence: CHECK_EVIDENCE[c.id],
          ...(checkpoint ? { checkpoint } : {}),
          ...files([a.file]),
        });
      }
    }
  }
  return findings;
}

/** A finding of a merge, with the run it came from. */
export type MergedFinding = Finding & { run: string };

export interface MergedFindings {
  /** One entry per screen, in the order the screens were first seen; each holds every finding at that screen, of every run. */
  screens: Array<{ fingerprint: string; findings: MergedFinding[] }>;
  /** Findings with no checkpoint, or a checkpoint with no fingerprint: there is no screen to merge them by. */
  unplaced: MergedFinding[];
}

/**
 * Puts the findings of several runs together by screen: two findings are in one entry when the
 * checkpoints they point at have the same fingerprint, whatever their titles say. Nothing is merged
 * by title and no finding is dropped or rewritten; each keeps who says so.
 */
export function mergeFindings(runs: Array<{ run: string; findings: Finding[] }>): MergedFindings {
  const screens = new Map<string, MergedFinding[]>();
  const unplaced: MergedFinding[] = [];
  for (const { run, findings } of runs) {
    for (const finding of findings) {
      const fingerprint = finding.checkpoint?.fingerprint;
      const merged = { run, ...finding };
      if (!fingerprint) unplaced.push(merged);
      else screens.set(fingerprint, [...(screens.get(fingerprint) ?? []), merged]);
    }
  }
  return { screens: [...screens].map(([fingerprint, findings]) => ({ fingerprint, findings })), unplaced };
}
