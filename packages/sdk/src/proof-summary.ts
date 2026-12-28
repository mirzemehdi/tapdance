import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { TapdanceError } from "@tapdance/core";
import { reportIn } from "./add-finding.js";
import type { VerdictStatus } from "./baseline.js";
import { FINDINGS_FILE, readFindings, replayOutcome, type Finding } from "./findings.js";
import { NO_RESULT, oneLine, proofEnded, proofRow, proofVerdict, type ProofMatrix, type ProofReport, type ProofRow } from "./proof-comment.js";
import { SPRITE, STYLE, WORD, chip, esc, glyph, plain } from "./proof-page.js";
import type { ScenarioReport } from "./scenario.js";

/**
 * One result for several runs: a row per run folder and per screen matrix folder, the worst verdict
 * first, and one verdict for all of them by the rule of the pull request comment. It is written as
 * `summary.html`, a page a person opens from disk, `summary.json`, the same data, and
 * `summary-message.txt`, a few lines of plain text for a chat. The reports are read as data, as the
 * comment reads them: a text from one is on one line, without its secrets, and escaped on the page.
 * A run's findings.json is counted into its row; a finding changes no verdict.
 */

/** The longest text from a report in a row. */
const MAX_TEXT = 300;
/** How many runs that did not pass the message names one by one. */
const MAX_MESSAGE_RUNS = 4;
/** A findings file of a run is some kilobytes, and so is a replay's report; a larger file is not read. */
const MAX_FINDINGS_BYTES = 2_000_000;

/** A run's findings.json, counted. */
export interface ProofFindings {
  /** Findings one of the run's checks decided. */
  tapdance: number;
  /** Findings the agent claims, with the screenshot of a checkpoint as evidence. */
  agentWithEvidence: number;
  /** Findings the agent claims with no evidence. */
  agentWithoutEvidence: number;
  /** Of all of them, the findings a replay reproduced, by the report of the replay's own run. */
  reproduced: number;
}

/** Whether `folder` is a folder, no link, with a report.json that is a file of at most 2 MB, no link. */
async function plainReport(folder: string): Promise<boolean> {
  const [dir, file] = await Promise.all([lstat(folder), lstat(join(folder, "report.json"))]).catch(() => []);
  return Boolean(dir?.isDirectory() && file?.isFile() && file.size <= MAX_FINDINGS_BYTES);
}

/**
 * The findings.json of the run in `dir`, counted; nothing for a run with no such file. A file that
 * is not counted gives the reason instead, with the file by its name: one the parser refuses, one
 * over 2 MB, and one with a finding marked as decided by Tapdance whose check did not fail in the
 * run's report. A replay's outcome is read from the report of the replay's run, as the proof page
 * reads it, never from the file. The folder may be one that was downloaded: the findings file and
 * a report are read only when they are a file, in a folder that is a folder, so no link at the
 * run's folder, at a replay's folder or at one of these files is followed; and a report over 2 MB
 * is not read.
 */
export async function proofFindings(dir: string): Promise<ProofFindings | { refused: string } | undefined> {
  const file = join(dir, FINDINGS_FILE);
  let findings: Finding[] | undefined;
  let report: ScenarioReport;
  try {
    const info = await lstat(file).catch(() => undefined);
    if (info && !info.isFile()) return { refused: `${FINDINGS_FILE} is not a file, so it is not read` };
    if (info && info.size > MAX_FINDINGS_BYTES) return { refused: `${FINDINGS_FILE} is over 2 MB, so it is not read` };
    if (info && !(await plainReport(dir))) return { refused: `report.json of the run is not a file in a folder, or is over 2 MB, so ${FINDINGS_FILE} is not counted` };
    findings = await readFindings(dir);
    if (!findings) return undefined;
    report = await reportIn(dir);
  } catch (error) {
    // The files by their names: the folder's path is the reading machine's.
    return { refused: (error as Error).message.split(file.slice(0, -FINDINGS_FILE.length)).join("") };
  }
  const unbacked = findings.find((f) => f.source === "tapdance" && !report.checks.some((c) => c.id === f.check && c.status === "fail"));
  if (unbacked) return { refused: `${FINDINGS_FILE} holds a finding decided by Tapdance for the check ${unbacked.check}, and that check did not fail in this run's report.json` };
  // Each replay's folder is read once, however many findings name it.
  const replays = new Map<string, Promise<ScenarioReport | undefined>>();
  const replayIn = (run: string) => {
    if (!replays.has(run)) {
      const folder = join(dir, run);
      replays.set(
        run,
        plainReport(folder)
          .then((plain) => (plain ? reportIn(folder) : undefined))
          .catch(() => undefined),
      );
    }
    return replays.get(run)!;
  };
  let reproduced = 0;
  for (const f of findings) {
    if (!f.replay?.run) continue;
    const replay = await replayIn(f.replay.run);
    if (replay && replayOutcome(report, f, replay) === "reproduced") reproduced += 1;
  }
  const count = (source: Finding["source"], evidence: boolean) => findings.filter((f) => f.source === source && (f.evidence !== "none") === evidence).length;
  return { tapdance: findings.filter((f) => f.source === "tapdance").length, agentWithEvidence: count("agent", true), agentWithoutEvidence: count("agent", false), reproduced };
}

/** A row of the summary: the run as the comment's table has it, and its folder by the name the caller shows it by. `tapdance proof summary` gives as much of each folder's path as tells it from the others. */
export interface ProofSummaryRun extends ProofRow {
  folder: string;
  /** The run's findings.json, counted; absent for a run with no such file: no numbers, not zeros. */
  findings?: ProofFindings;
  /** Why the run's findings.json was not counted. */
  findingsRefused?: string;
}

export interface ProofSummary {
  /** The worst of the runs, as the page and the message show it: `fail`, then `no-result` (a run left no report and none failed), then `unsure`, then `pass`. */
  verdict: VerdictStatus | "no-result";
  /** Worst first: failed, no report, unsure, passed; within one of them in the order the folders were named. */
  runs: ProofSummaryRun[];
  /** The counted findings of all the runs, added up; absent when no run's findings.json was counted. */
  findings?: ProofFindings;
}

const text = (s: string): string => {
  const t = oneLine(s);
  // A cut inside an emoji leaves no half of it.
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : t;
};

/** A run with no report comes after the failed ones: nothing is known about it. */
const rank = (r: ProofRow): number => (r.verdict === "fail" ? 0 : r.verdict === undefined ? 1 : r.verdict === "unsure" ? 2 : 3);

/**
 * The summary of these folders, each by the name to show for it. A folder with no `run` left no report: it is a row that says so.
 * `findings` is what `proofFindings` gave for the run's folder; it changes no verdict.
 */
export function proofSummary(folders: Array<{ folder: string; run?: ProofReport | ProofMatrix; findings?: ProofFindings | { refused: string } }>): ProofSummary {
  if (!folders.length) throw new TapdanceError("USAGE", "No run to report", { hint: "Name at least one folder a `tapdance run` or a `tapdance matrix` wrote." });
  const runs = folders
    .map(({ folder, run, findings }): ProofSummaryRun => {
      const row: ProofRow = run ? proofRow(run) : { name: folder, ended: "no-report" };
      return {
        folder: text(folder),
        ...row,
        name: text(row.name),
        ...(row.device !== undefined ? { device: text(row.device) } : {}),
        ...(row.variants ? { variants: row.variants.map(text) } : {}),
        ...(row.variant !== undefined ? { variant: text(row.variant) } : {}),
        ...(findings === undefined ? {} : "refused" in findings ? { findingsRefused: text(findings.refused) } : { findings }),
      };
    })
    // A sort keeps the order of rows that rank the same.
    .sort((a, b) => rank(a) - rank(b));
  const { verdict, word } = proofVerdict(runs);
  const counted = runs.flatMap((r) => (r.findings ? [r.findings] : []));
  const sum = (key: keyof ProofFindings) => counted.reduce((n, f) => n + f[key], 0);
  return {
    verdict: word === NO_RESULT ? "no-result" : verdict,
    runs,
    ...(counted.length ? { findings: { tapdance: sum("tapdance"), agentWithEvidence: sum("agentWithEvidence"), agentWithoutEvidence: sum("agentWithoutEvidence"), reproduced: sum("reproduced") } } : {}),
  };
}

/** "1 decided by Tapdance, 3 claimed by the agent (2 with evidence, 1 without), 1 reproduced by replay"; the replays are named only when one reproduced a finding. */
function findingsWords(f: ProofFindings): string {
  const agent = f.agentWithEvidence + f.agentWithoutEvidence;
  return `${f.tapdance} decided by Tapdance, ${agent} claimed by the agent (${f.agentWithEvidence} with evidence, ${f.agentWithoutEvidence} without)${f.reproduced ? `, ${f.reproduced} reproduced by replay` : ""}`;
}

/** How many runs had a findings.json that was not counted. */
const refusedFiles = (summary: ProofSummary) => summary.runs.filter((r) => r.findingsRefused !== undefined).length;

/** The verdict as a word, and as the proof page's style of it: a missing result looks like an unsure one. */
const verdictShown = (summary: ProofSummary) => (summary.verdict === "no-result" ? { word: NO_RESULT, style: "unsure" as const } : { word: WORD[summary.verdict], style: summary.verdict });

/** "5 runs: 1 failed, 1 no report, 1 unsure, 2 passed"; the runs with no report are named only when there are some. */
function counts(summary: ProofSummary): string {
  const count = (verdict: VerdictStatus | undefined) => summary.runs.filter((r) => r.verdict === verdict).length;
  const n = summary.runs.length;
  return `${n} run${n === 1 ? "" : "s"}: ${count("fail")} failed, ${count(undefined) ? `${count(undefined)} no report, ` : ""}${count("unsure")} unsure, ${count("pass")} passed`;
}

/** The table's rules, added to the proof page's style; on a narrow screen a row is a block with its cells under each other. */
const TABLE_STYLE = `
.runs { width:100%; margin-top:12px; border-collapse:collapse; }
.runs th:nth-child(1) { width:26%; } .runs th:nth-child(3) { width:22%; } .runs th:nth-child(5) { width:20%; }
.runs th { padding:0 16px 8px 0; color:var(--muted); font-size:12px; line-height:16px; font-weight:600; text-align:left; }
.runs td { padding:12px 16px 12px 0; border-top:1px solid var(--line); vertical-align:top; overflow-wrap:anywhere; }
.runs th:last-child, .runs td:last-child { padding-right:0; }
.runs .folder { display:block; color:var(--muted); }
@media (max-width:559px) {
  .runs thead { display:none; }
  .runs tr { display:grid; gap:4px; padding:12px 0; border-top:1px solid var(--line); }
  .runs td { padding:0; border:0; }
  .runs td:empty { display:none; }
  .runs td[data-label]::before { content:attr(data-label) ": "; color:var(--muted); }
}
`;

/** summary.html: the runs as one page. Every string from a report is escaped; nothing is loaded from a network. */
export function renderSummaryHtml(summary: ProofSummary): string {
  const { word, style } = verdictShown(summary);
  const n = summary.runs.length;
  const rows = summary.runs
    .map((r) => {
      const cells = [
        `<td><b>${esc(r.name)}</b>${r.variants ? " (screen matrix)" : ""}<span class="folder">Folder <code>${esc(r.folder)}</code></span>${r.findings ? `<span class="folder">Findings: ${findingsWords(r.findings)}</span>` : ""}${r.findingsRefused !== undefined ? `<span class="folder">Findings not counted: <code>${esc(r.findingsRefused)}</code></span>` : ""}</td>`,
        `<td>${r.verdict ? chip(r.verdict) : `<span class="chip s-unsure">${glyph("unsure")}No result</span>`}</td>`,
        r.device !== undefined ? `<td data-label="Device">${esc(r.device)}</td>` : "<td></td>",
        r.verdict ? `<td data-label="Settings">${r.variants ? r.variants.map((v) => `<code>${esc(v)}</code>`).join(", ") : '<span class="meta">not recorded</span>'}</td>` : "<td></td>",
        `<td data-label="How it ended">${proofEnded(r, (name) => `<code>${esc(name)}</code>`)}</td>`,
      ];
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("\n");
  const refused = refusedFiles(summary);
  const found = summary.runs.filter((r) => r.findings).length;
  const findings =
    summary.findings || refused
      ? `\n<p class="meta">Findings, counted from each run's findings.json. ${summary.findings ? `In ${found} of the ${n} runs: ${findingsWords(summary.findings)}.` : "No run's findings were counted."}${refused ? ` ${refused} findings.json ${refused === 1 ? "was" : "were"} not counted.` : ""} A finding claimed by the agent is a claim: it changes no verdict. A run with no findings.json has no count.</p>`
      : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${word}: ${n} run${n === 1 ? "" : "s"}</title>
<style>${STYLE}${TABLE_STYLE}</style>
</head>
<body>
${SPRITE}
<nav class="skip" aria-label="Sections"><a href="#runs">Runs</a></nav>
<main>
<header class="verdict">
<div class="verdict-top"><span class="badge b-${style}">${glyph(style)}${word}</span><h1>${n} run${n === 1 ? "" : "s"}, one result</h1></div>
<p class="why">${counts(summary)}. The verdict is the worst of them: a failed run leads, and a run that left no report is never a pass.</p>
</header>
<section id="runs"><h2>Runs</h2>
<p class="meta">The worst verdict first. Each run's own page is in its folder: proof.html, or matrix.html for a screen matrix.</p>${findings}
<table class="runs">
<thead><tr><th scope="col">Run</th><th scope="col">Verdict</th><th scope="col">Device</th><th scope="col">Settings</th><th scope="col">How it ended</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</section>
<footer>
<p>Settings: a screen matrix names the variants it finished; a run's folder does not record the device's settings. How it ended is read from each report: a run that skipped steps stopped at the step before them, and a folder with no report says nothing more.</p>
<p>Read by Tapdance from the runs' folders. A replay repeats the steps; it does not restore app data, accounts, network, location or time.</p>
<p class="links"><a href="summary.json">summary.json</a><a href="summary-message.txt">summary-message.txt</a></p>
</footer>
</main>
</body>
</html>
`;
}

/**
 * summary-message.txt: the result in a few lines of plain text, to paste or post into a chat, by the
 * rules of a run's proof-message.txt. Its first line is the verdict word; then the counts and the
 * first runs that did not pass, worst first. It stays under 700 characters. With a findings.json in
 * a run's folder it has one line more, the findings of all the runs, and stays under 900.
 */
export function renderSummaryMessage(summary: ProofSummary): string {
  const notPassed = summary.runs.filter((r) => r.verdict !== "pass");
  const shown = notPassed.slice(0, MAX_MESSAGE_RUNS);
  const refused = refusedFiles(summary);
  const lines = [
    verdictShown(summary).word,
    counts(summary),
    ...(summary.findings || refused ? [`Findings: ${[...(summary.findings ? [findingsWords(summary.findings)] : []), ...(refused ? [`${refused} findings.json not counted`] : [])].join("; ")}`] : []),
    // Each part has a largest length, so a long name leaves the device and the end of the run in the line.
    ...shown.map((r) => [`${r.verdict ? WORD[r.verdict] : "NO RESULT"}: ${plain(48, r.name)}`, ...(r.device !== undefined ? [plain(32, r.device)] : []), plain(40, proofEnded(r))].join(", ")),
    ...(notPassed.length > shown.length ? [`and ${notPassed.length - shown.length} more that did not pass`] : []),
  ];
  return `${lines.join("\n")}\n`;
}
