import { copyFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { redactObject, toTapdanceError, type Platform, type UiElement } from "@tapdance/core";
import type { AuditReport } from "./audit.js";
import { buildDeclarations, logSecrets, maskSecrets, passwordFields, type ReadLog, type SecretFinding, type SecurityResult } from "./security.js";
import type { Tapdance } from "./tapdance.js";

/**
 * Checks a scenario run always makes, after its last step: did the app crash, did it log faults, do
 * the screens it stopped at pass the accessibility audit, and what the frame data says. A scenario
 * cannot switch them off, and a failed check fails the run even when every step passed. What the
 * device already held before the first step is read then and left out: only what the run added counts.
 */

export type CheckId = "crashes" | "fault_logs" | "accessibility" | "frames" | "log_secrets" | "password_fields" | "build_declarations";
/** `unsure`: the check could not decide (no app named, a read that failed). `info`: reported, not judged. */
export type CheckStatus = "pass" | "fail" | "unsure" | "info";

export interface CheckResult {
  id: CheckId;
  status: CheckStatus;
  summary: string;
  /** The lines or findings behind a failure, at most 30. */
  details?: string[];
  /** Files with the full data: a log, a crash report, the audits, the frame data. */
  files?: string[];
  /** How long the check took. Absent in reports written before the report had it. */
  durationMs?: number;
}

/** Crash and fault lines (or crash report names) the device held before the first step. */
export interface ChecksBefore {
  crashes?: Set<string>;
  faults?: Set<string>;
}

export interface CheckpointAudit {
  checkpoint: string;
  report: AuditReport;
  file: string;
  /** The checkpoint's UI tree, for the password_fields check. */
  elements?: UiElement[];
}

interface CrashReport {
  name: string;
  exception?: string;
  time?: string;
}

const MAX_DETAILS = 30;
const LOG_LINES = 500;
/** How long the crashes check waits for an iOS crash report: a simulator writes it some seconds after the crash. */
const REPORT_WAIT_MS = 15_000;
/** A provider's own remark at the end of a log, not a line of the log. */
const NOTE = /^Note: /;
/** Fault lines Apple's UIKit writes in the app's process, not the app: the keyboard's time-out, seen on an iOS simulator that had just booted (2026-12-27). */
const SYSTEM_LINES: RegExp[] = [/\] \[com\.apple\.UIKit:KeyboardTaskQueue\] .*Keyboard queue task timeout/];

async function crashReports(t: Tapdance, appId?: string): Promise<CrashReport[]> {
  const r = await t.device({ kind: "crash-list", ...(appId ? { appId } : {}) });
  return (r.data?.["reports"] as CrashReport[] | undefined) ?? [];
}

async function crashLines(t: Tapdance): Promise<{ lines: string[]; file?: string }> {
  const r = await t.logs({ crash: true, lines: LOG_LINES });
  return { lines: r.lines.filter((l) => !NOTE.test(l)), ...(r.artifact ? { file: r.artifact.path } : {}) };
}

/** Reads what is there before the first step. Each part is best effort: a part that fails leaves its check unsure. */
export async function checksBefore(t: Tapdance, platform: Platform, appId: string | undefined): Promise<ChecksBefore> {
  const before: ChecksBefore = {};
  try {
    before.crashes = new Set(platform === "ios" ? (await crashReports(t)).map((r) => r.name) : (await crashLines(t)).lines);
  } catch {
    // The crashes check says so.
  }
  if (appId) {
    try {
      before.faults = new Set((await t.logs({ level: "fault", appId, lines: LOG_LINES })).lines);
    } catch {
      // The fault_logs check says so.
    }
  }
  return before;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A log the session saved among its artifacts, copied into the run's folder so the folder is complete on its own. */
async function keep(file: string | undefined, dir: string, name: string): Promise<{ files?: string[] }> {
  if (!file) return {};
  const kept = join(dir, name);
  return { files: [await copyFile(file, kept).then(() => kept, () => file)] };
}

/** `read` gets the log lines that are the app's own and new in the run, with their place in the kept file (its first line names the source). */
async function crashes(t: Tapdance, platform: Platform, appId: string, before: ChecksBefore, dir: string, read: ReadLog[], waitMs = 0): Promise<Omit<CheckResult, "id">> {
  if (!before.crashes) return { status: "unsure", summary: "The crashes on the device could not be read before the first step, so the run's own cannot be told apart" };
  if (platform === "ios") {
    const list = async () => (await crashReports(t, appId)).filter((r) => !before.crashes!.has(r.name));
    const until = Date.now() + waitMs;
    let fresh = await list();
    while (fresh.length === 0 && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 1000));
      fresh = await list();
    }
    if (fresh.length === 0) return { status: "pass", summary: `No crash report of ${appId} during the run` };
    // The newest report, saved beside the run's other evidence; the list is newest first.
    const saved = await t.device({ kind: "crash-pull", name: fresh[0]!.name, outPath: join(dir, fresh[0]!.name), appId }).catch(() => undefined);
    return {
      status: "fail",
      summary: `${plural(fresh.length, "crash report")} of ${appId} during the run`,
      details: fresh.slice(0, MAX_DETAILS).map((r) => [r.name, r.exception, r.time].filter(Boolean).join(" ")),
      ...(saved?.path ? { files: [saved.path] } : {}),
    };
  }
  const now = await crashLines(t);
  const fresh = now.lines.filter((l) => !before.crashes!.has(l));
  // The crash buffer holds every process: a crash is this app's when its lines name the package.
  if (!fresh.some((l) => l.includes(appId))) return { status: "pass", summary: `No crash of ${appId} during the run` };
  const kept = await keep(now.file, dir, "checks-crashes.txt");
  const pids = crashedPids(fresh, appId);
  read.push({ ...(kept.files ? { file: kept.files[0]! } : {}), lines: now.lines.flatMap((text, i) => (fresh.includes(text) && pids.includes(logcatPid(text) ?? "") ? [{ at: i + 2, text }] : [])) });
  return { status: "fail", summary: `${appId} crashed during the run`, details: fresh.slice(0, MAX_DETAILS), ...kept };
}

/** The process ids in Android's crash lines of the app ("Process: <app>, PID: 4242"). */
const crashedPids = (lines: string[], appId: string) => lines.flatMap((l) => (l.includes(`Process: ${appId},`) ? (/, PID: (\d+)/.exec(l)?.[1] ?? []) : []));
/** The process id of a logcat line ("12-13 22:29:54.035  8637  8637 E Tag: text"). */
const logcatPid = (line: string) => /^\d\d-\d\d [\d:.]+\s+(\d+)\s/.exec(line)?.[1];

async function faultLogs(t: Tapdance, appId: string, before: ChecksBefore, dir: string, crashed: string[], read: ReadLog[]): Promise<Omit<CheckResult, "id">> {
  if (!before.faults) {
    return { status: "unsure", summary: `The log of ${appId} was not read before the first step, so the run's own lines cannot be told apart; name the app in the scenario (app: { id: ${appId} })` };
  }
  const r = await t.logs({ level: "fault", appId, lines: LOG_LINES });
  const added = r.lines.filter((l) => !NOTE.test(l) && !before.faults!.has(l));
  const fresh = added.filter((l) => !SYSTEM_LINES.some((s) => s.test(l)));
  const leftOut = added.length > fresh.length ? ` (${plural(added.length - fresh.length, "line")} of the system's keyboard left out)` : "";
  const numbered = (own: string[], files: { files?: string[] }): ReadLog => ({ ...(files.files ? { file: files.files[0]! } : {}), lines: r.lines.flatMap((text, i) => (own.includes(text) ? [{ at: i + 2, text }] : [])) });
  // Android filters by the running app's process; with the app gone the lines are every process's.
  if (/all processes/.test(r.source)) {
    // After a crash the crash lines name the app's process, so its lines can still be told apart.
    const pids = crashedPids(crashed, appId);
    const own = fresh.filter((l) => pids.includes(logcatPid(l) ?? ""));
    if (own.length === 0) return { status: "unsure", summary: `${appId} was not running after the last step, so its log lines could not be told apart` };
    const kept = await keep(r.artifact?.path, dir, "checks-fault-logs.txt");
    read.push(numbered(own, kept));
    return {
      status: "fail",
      summary: `${plural(own.length, "fault-level log line")} of ${appId} during the run (of the process that crashed)`,
      details: own.slice(0, MAX_DETAILS),
      ...kept,
    };
  }
  const files = await keep(r.artifact?.path, dir, "checks-fault-logs.txt");
  read.push(numbered(added, files));
  if (fresh.length === 0) return { status: "pass", summary: `No fault-level log line of ${appId} during the run${leftOut}`, ...files };
  return { status: "fail", summary: `${plural(fresh.length, "fault-level log line")} of ${appId} during the run${leftOut}`, details: fresh.slice(0, MAX_DETAILS), ...files };
}

function accessibility(audits: CheckpointAudit[]): Omit<CheckResult, "id"> {
  if (audits.length === 0) return { status: "unsure", summary: "No checkpoint passed in this run, so no screen was audited; add a checkpoint step" };
  const of = (severity: "error" | "warning") => audits.flatMap((a) => a.report.findings.filter((f) => f.severity === severity).map((f) => `${a.checkpoint}: ${f.detail} (${f.ref})`));
  const errors = of("error");
  const warnings = of("warning").length;
  const files = audits.map((a) => a.file);
  const also = warnings ? `, ${plural(warnings, "warning")}` : "";
  if (errors.length === 0) return { status: "pass", summary: `${plural(audits.length, "checkpoint")} audited, no errors${also}`, files };
  return { status: "fail", summary: `${plural(errors.length, "accessibility error")} at the checkpoints${also}`, details: errors.slice(0, MAX_DETAILS), files };
}

async function frames(t: Tapdance, platform: Platform, appId: string, dir: string): Promise<Omit<CheckResult, "id">> {
  if (platform === "ios") return { status: "info", summary: "Frame health is not available on iOS simulators" };
  const r = await t.device({ kind: "perf", metric: "frames", appId });
  const file = join(dir, "checks-frames.json");
  await writeFile(file, `${JSON.stringify(redactObject(r.data ?? {}), null, 2)}\n`);
  return { status: "info", summary: "Frame data of the app collected; reported, not judged (an emulator's numbers are not a phone's)", files: [file] };
}

/**
 * Runs the four checks, in a fixed order, and after them the security checks, which read what the run
 * already has (the log lines read here, the checkpoints' UI trees, `build`: the file the scenario
 * installed) and report as `info`, so they are never part of the verdict. A check that cannot run is
 * unsure, with the reason; it never throws.
 */
export async function runChecks(
  t: Tapdance,
  input: { platform: Platform; appId?: string; before: ChecksBefore; audits: CheckpointAudit[]; dir: string; notInstalled?: boolean; build?: string },
): Promise<CheckResult[]> {
  const { platform, appId, before, audits, dir } = input;
  const noApp = { status: "unsure" as const, summary: "The scenario names no app, so this cannot be matched to it; add app: { id } to the scenario" };
  const notRun = { status: "unsure" as const, summary: "The scenario's app could not be installed, so it did not run and this cannot be judged" };
  const run = async (id: CheckId, check: () => Promise<Omit<CheckResult, "id">> | Omit<CheckResult, "id">): Promise<CheckResult> => {
    const started = Date.now();
    try {
      return { id, ...(await check()), durationMs: Date.now() - started };
    } catch (error) {
      return { id, status: "unsure", summary: `The check could not run: ${toTapdanceError(error).message}`, durationMs: Date.now() - started };
    }
  };
  const read: ReadLog[] = [];
  let crashed = await run("crashes", () => (!appId ? noApp : input.notInstalled ? notRun : crashes(t, platform, appId, before, dir, read)));
  const faults = await run("fault_logs", () => (!appId ? noApp : input.notInstalled ? notRun : faultLogs(t, appId, before, dir, crashed.status === "fail" ? (crashed.details ?? []) : [], read)));
  // An iOS simulator writes a crash report some seconds after the crash: fault lines with no report yet may be one.
  if (platform === "ios" && appId && crashed.status === "pass" && faults.status === "fail") {
    const first = crashed.durationMs ?? 0;
    crashed = await run("crashes", () => crashes(t, platform, appId, before, dir, read, REPORT_WAIT_MS));
    // The time of the check is that of both reads.
    crashed.durationMs = first + (crashed.durationMs ?? 0);
  }
  // A security check that cannot run says so and is still `info`: it must not change a verdict.
  const report = async (id: CheckId, check: () => Promise<SecurityResult> | SecurityResult): Promise<CheckResult> => {
    const started = Date.now();
    const result = await Promise.resolve()
      .then(check)
      .catch((error): SecurityResult => ({ summary: `The check could not run: ${toTapdanceError(error).message}` }));
    return { id, ...result, status: "info", durationMs: Date.now() - started };
  };
  let found: SecretFinding[] = [];
  const secrets = await report("log_secrets", async () => {
    const { found: values, ...result } = await logSecrets(read, appId, dir);
    found = values;
    return result;
  });
  // A line with a secret in it is also among the lines of the check that read it.
  const hide = (c: CheckResult): CheckResult => (found.length && c.details ? { ...c, details: c.details.map((d) => maskSecrets(d, found)) } : c);
  return [
    hide(crashed),
    hide(faults),
    await run("accessibility", () => accessibility(audits)),
    await run("frames", () => (appId ? frames(t, platform, appId, dir) : noApp)),
    secrets,
    await report("password_fields", () => passwordFields(audits.flatMap((a) => (a.elements ? [{ checkpoint: a.checkpoint, elements: a.elements }] : [])))),
    await report("build_declarations", () => buildDeclarations(input.build)),
  ];
}
