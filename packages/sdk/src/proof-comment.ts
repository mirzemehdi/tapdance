import { basename } from "node:path";
import { z } from "zod";
import { redactSecrets, TapdanceError } from "@tapdance/core";
import type { VerdictStatus } from "./baseline.js";

/**
 * The verdict of one or more scenario runs as one pull request comment. The reports are read as
 * data that the code under test may have written: every text from them goes into the comment as a
 * code span, where it is no Markdown, no HTML and no mention, and the only links are the URLs the
 * caller gives.
 */

/** The comment's first line: how a later run finds its own comment to update it. */
export const PROOF_COMMENT_MARKER = "<!-- tapdance-proof -->";

/** The first line of the comment that holds the pictures and recordings: another comment, by another author. */
export const PROOF_MEDIA_MARKER = "<!-- tapdance-proof-media -->";

/** GitHub refuses a comment over 65,536 characters; this leaves room. */
const MAX_BODY = 60_000;
/** The longest text from a report shown in one place. */
const MAX_TEXT = 300;
/** How much of a text is read for secrets: some of their patterns take the square of its length in time. */
const MAX_READ = 2000;

const verdictStatus = z.enum(["pass", "fail", "unsure"]);
// Numbers are printed as they are: whole and short, so none reads as a commit hash, which GitHub links.
const count = z.number().int().min(0).max(99_999);
const ms = z.number().min(0).max(86_400_000);

/** What the comment reads of a report.json; fields it does not read are left alone. */
const proofReport = z.object({
  scenario: z.string(),
  durationMs: ms,
  device: z.object({ platform: z.enum(["android", "ios"]), model: z.string(), osVersion: z.string() }),
  app: z.object({ id: z.string() }).optional(),
  summary: z.object({ passed: count, failed: count, skipped: count }),
  steps: z.array(
    z.object({
      index: count,
      name: z.string(),
      status: z.enum(["pass", "fail", "skipped"]),
      durationMs: ms,
      evidence: z.object({ screenshot: z.string().optional() }).optional(),
      checkpoint: z.object({ name: z.string() }).optional(),
    }),
  ),
  checks: z.array(z.object({ id: z.string(), status: z.enum(["pass", "fail", "unsure", "info"]), summary: z.string() })),
  baseline: z.string().optional(),
  verdict: z.object({
    status: verdictStatus,
    criteria: z.array(
      z.object({
        kind: z.enum(["step", "check", "checkpoint"]),
        name: z.string(),
        status: verdictStatus,
        reason: z.string(),
        details: z.array(z.string()).optional(),
        files: z.array(z.string()).optional(),
      }),
    ),
  }),
});

export type ProofReport = z.infer<typeof proofReport>;

/** Reads a report.json's text. `file` names it in the error; a report that does not fit is refused, never repaired. */
export function parseProofReport(json: string, file: string): ProofReport {
  const hint = "Name the folder a `tapdance run` wrote (its --out); the report in it is read as it is.";
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new TapdanceError("USAGE", `${file} is not JSON`, { hint });
  }
  const parsed = proofReport.safeParse(data);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".") || "(the file)"}: ${i.message}`);
    throw new TapdanceError("USAGE", `${file} is not a report of \`tapdance run\`: ${issues.join("; ")}`, { hint });
  }
  return parsed.data;
}

export interface ProofCommentOptions {
  /** Where a person downloads the runs' files, an https URL; the comment's only link to them. */
  filesUrl?: string;
  /** The workflow run that made the reports, an https URL. */
  runUrl?: string;
  /** The commit the scenarios ran on, 7 to 40 hex characters. */
  commit?: string;
  /** Runs that left no report, each by a name to show (its folder's). The comment is then never a pass. */
  noResult?: string[];
}

export interface ProofComment {
  /** The worst verdict of the runs: fail, then unsure, then pass. With a run that left no report it is unsure at best. */
  verdict: VerdictStatus;
  body: string;
  /** All the runs, those with no result too. */
  scenarios: number;
  /** How many of them left no report. */
  noResult: number;
  /** Parts were left out to fit GitHub's limit; the body says so. */
  cut: boolean;
}

const WORD = { pass: "PASS", fail: "FAIL", unsure: "UNSURE", info: "INFO", skipped: "SKIPPED" } as const;
const WORST: VerdictStatus[] = ["fail", "unsure", "pass"];
const KIND = { step: "Step", check: "Check", checkpoint: "Checkpoint" } as const;
const CUT_NOTE = "This comment was shortened to fit GitHub's limit on a comment; the runs' files hold the full result.";
const NO_RESULT = "NO RESULT";
const NO_RESULT_NOTE = "This run left no report, so nothing is known about it. The log of the workflow run says why.";
const REPLAY_NOTE = "Replayed by Tapdance from a scenario file. A replay repeats the steps; it does not restore app data, accounts, network, location or time.";

/**
 * A text from a report as a code span, on one line and with its secrets taken out first: taking them
 * out of the finished comment could take a span's closing mark with them. A backtick would end the
 * span, `<!--` would repeat the marker and `##[` is a command to a GitHub Actions runner that prints
 * the comment, so none is kept; nor are the characters that reorder or hide text on a line.
 */
function code(text: string): string {
  let t = redactSecrets(text.slice(0, MAX_READ))
    .replace(/[\s\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, " ")
    .trim()
    .replace(/`/g, "'")
    .replace(/<!--/g, "<! --")
    .replace(/##\[/g, "## [");
  if (t.length > MAX_TEXT) t = `${t.slice(0, MAX_TEXT - 1)}…`;
  return t ? `\`${t}\`` : "";
}

/** The same inside a table: a pipe is escaped, and a backslash before it dropped so it cannot undo the escape. */
const cell = (text: string) => code(text).replace(/\\*\|/g, "\\|");

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** Android's version in a report is its API level: "Android API 34", not "Android 34". */
const device = (r: ProofReport) => `${r.device.model} (${r.device.platform === "ios" ? "iOS" : "Android API"} ${r.device.osVersion})`;
const row = (r: ProofReport) => `| ${cell(r.scenario)} | ${WORD[r.verdict.status]} | ${cell(device(r))} | ${seconds(r.durationMs)} |`;

function httpsUrl(value: string, flag: string): string {
  let url: URL | undefined;
  try {
    url = new URL(value);
  } catch {
    // refused below
  }
  if (url?.protocol !== "https:") throw new TapdanceError("USAGE", `${flag} must be an https:// URL`);
  return url.href.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

/** One run. `full` adds each failure's details and the table of steps. */
function section(r: ProofReport, full: boolean): string[] {
  const criteria = r.verdict.criteria;
  const count = (s: VerdictStatus) => criteria.filter((c) => c.status === s).length;
  const lines = [
    "",
    `### ${code(r.scenario)}: ${WORD[r.verdict.status]}`,
    "",
    `${code(device(r))}${r.app ? `, app ${code(r.app.id)}` : ""} · ${seconds(r.durationMs)} · ${count("fail")} failed · ${count("unsure")} unsure · ${count("pass")} passed`,
  ];
  for (const [status, title] of [
    ["fail", "Failed"],
    ["unsure", "Not decided"],
  ] as const) {
    const list = criteria.filter((c) => c.status === status);
    if (!list.length) continue;
    lines.push("", `**${title}**`, "");
    for (const c of list) {
      lines.push(`- ${KIND[c.kind]} ${code(c.name)}: ${code(c.reason)}`);
      if (full) for (const d of c.details ?? []) lines.push(`  - ${code(d)}`);
      if (c.files?.length) lines.push(`  - Files: ${c.files.map((f) => code(basename(f))).join(", ")}`);
    }
  }
  const compared = new Map(criteria.filter((c) => c.kind === "checkpoint").map((c) => [c.name, c]));
  const taken = r.steps.filter((s) => s.checkpoint);
  if (taken.length) {
    lines.push("", `| Checkpoint | ${r.baseline ? "Compared with the baseline" : "Taken"} | Screenshot |`, "| --- | --- | --- |");
    for (const s of taken) {
      const c = compared.get(s.checkpoint!.name);
      lines.push(`| ${cell(s.checkpoint!.name)} | ${c ? WORD[c.status] : `Step ${s.index}`} | ${s.evidence?.screenshot ? cell(basename(s.evidence.screenshot)) : ""} |`);
    }
  }
  if (r.checks.length) lines.push("", "| Check | Result | What |", "| --- | --- | --- |", ...r.checks.map((c) => `| ${cell(c.id)} | ${WORD[c.status]} | ${cell(c.summary)} |`));
  if (full) {
    lines.push(
      "",
      "<details>",
      `<summary>Steps: ${r.summary.passed} passed, ${r.summary.failed} failed, ${r.summary.skipped} skipped</summary>`,
      "",
      "| # | Step | Result | ms |",
      "| --- | --- | --- | --- |",
      ...r.steps.map((s) => `| ${s.index} | ${cell(s.name)} | ${WORD[s.status]} | ${Math.round(s.durationMs).toLocaleString("en-US")} |`),
      "",
      "</details>",
    );
  }
  return lines;
}

/** The comment for these runs. Too long for GitHub, it loses the steps and details first, then all but a table of the runs. */
export function renderProofComment(reports: ProofReport[], options: ProofCommentOptions = {}): ProofComment {
  const missing = options.noResult ?? [];
  if (!reports.length && !missing.length) throw new TapdanceError("USAGE", "No run to report", { hint: "Name at least one folder a `tapdance run` wrote." });
  const filesUrl = options.filesUrl === undefined ? undefined : httpsUrl(options.filesUrl, "--files-url");
  const runUrl = options.runUrl === undefined ? undefined : httpsUrl(options.runUrl, "--run-url");
  if (options.commit !== undefined && !/^[0-9a-f]{7,40}$/.test(options.commit)) {
    throw new TapdanceError("USAGE", "--commit must be a commit hash: 7 to 40 characters of 0-9 and a-f");
  }

  const worst = WORST.find((s) => reports.some((r) => r.verdict.status === s));
  // A run with no result is not a pass: a failure that is known leads, otherwise the comment says that a result is missing.
  const verdict: VerdictStatus = missing.length && worst !== "fail" ? "unsure" : worst!;
  const total = reports.length + missing.length;
  const count = (s: VerdictStatus) => reports.filter((r) => r.verdict.status === s).length;
  const top = [
    ...(total > 1
      ? [`${total} scenarios: ${missing.length ? `${missing.length} no result · ` : ""}${count("fail")} failed · ${count("unsure")} unsure · ${count("pass")} passed`]
      : []),
    ...(options.commit ? [`commit ${options.commit.slice(0, 12)}`] : []),
  ].join(" · ");
  const head = [PROOF_COMMENT_MARKER, `## Tapdance proof: ${missing.length && verdict !== "fail" ? NO_RESULT : WORD[verdict]}`, ...(top ? ["", top] : [])];
  const table = ["", "| Scenario | Verdict | Device | Time |", "| --- | --- | --- | --- |", ...missing.map((name) => `| ${cell(name)} | ${NO_RESULT} | | |`)];
  const gone = missing.flatMap((name) => ["", `### ${code(name)}: ${NO_RESULT}`, "", NO_RESULT_NOTE]);
  const links = [...(filesUrl ? [`[The runs' files](${filesUrl})`] : []), ...(runUrl ? [`[The workflow run](${runUrl})`] : [])];
  const foot = (cut: boolean) => [...(cut ? ["", CUT_NOTE] : []), ...(links.length ? ["", links.join(" · ")] : []), "", REPLAY_NOTE, ""];
  const done = (lines: string[], cut: boolean): ProofComment => ({ verdict, body: lines.join("\n"), scenarios: total, noResult: missing.length, cut });

  for (const full of [true, false]) {
    const comment = done([...head, ...(total > 1 ? [...table, ...reports.map(row)] : []), ...gone, ...reports.flatMap((r) => section(r, full)), ...foot(!full)], !full);
    if (comment.body.length <= MAX_BODY) return comment;
  }
  // Still too long: the table alone, the worst verdicts first, with the rows that fit.
  const rows = WORST.flatMap((s) => reports.filter((r) => r.verdict.status === s)).map(row);
  let room = MAX_BODY - done([...head, ...table, "", `and ${rows.length} more`, ...foot(true)], true).body.length;
  const fit = rows.filter((line) => (room -= line.length + 1) >= 0);
  return done([...head, ...table, ...fit, ...(fit.length < rows.length ? ["", `and ${rows.length - fit.length} more`] : []), ...foot(true)], true);
}

/** One file shown under the media comment's text: a run's proof-pairs.png or one of its recordings. */
export interface ProofMediaFile {
  scenario: string;
  kind: "pairs" | "recording";
}

export interface ProofMediaOptions {
  /** The commit the scenarios ran on, 7 to 40 hex characters. */
  commit?: string;
  /** Files of the runs that are not shown, each with why. */
  leftOut?: Array<{ scenario: string; file: string; reason: string }>;
}

const MEDIA_KIND = { pairs: "before and after of each compared checkpoint, and its changed pixels where only the screenshot differs", recording: "screen recording" } as const;
/** How many files that were left out are named one by one. */
const MAX_LEFT_OUT = 10;

/**
 * The text of the comment that holds the runs' pictures and recordings. It names the files in the
 * order they are attached in: whoever posts it puts them under this text, in that order.
 */
export function renderProofMedia(files: ProofMediaFile[], options: ProofMediaOptions = {}): string {
  if (options.commit !== undefined && !/^[0-9a-f]{7,40}$/.test(options.commit)) {
    throw new TapdanceError("USAGE", "--commit must be a commit hash: 7 to 40 characters of 0-9 and a-f");
  }
  const leftOut = options.leftOut ?? [];
  return [
    PROOF_MEDIA_MARKER,
    "### Tapdance proof: pictures and recordings",
    "",
    `${options.commit ? `commit ${options.commit.slice(0, 12)} · ` : ""}The files under this text, in this order:`,
    "",
    ...files.map((f, i) => `${i + 1}. ${code(f.scenario)}: ${MEDIA_KIND[f.kind]}`),
    ...(leftOut.length
      ? [
          "",
          "Left out (they are in the runs' files):",
          "",
          ...leftOut.slice(0, MAX_LEFT_OUT).map((f) => `- ${code(f.scenario)} ${code(f.file)}: ${f.reason}`),
          ...(leftOut.length > MAX_LEFT_OUT ? [`- and ${leftOut.length - MAX_LEFT_OUT} more`] : []),
        ]
      : []),
    "",
  ].join("\n");
}
