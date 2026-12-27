import { TapdanceError } from "@tapdance/core";
import type { VerdictStatus } from "./baseline.js";
import { NO_RESULT, oneLine, proofEnded, proofRow, proofVerdict, type ProofMatrix, type ProofReport, type ProofRow } from "./proof-comment.js";
import { SPRITE, STYLE, WORD, chip, esc, glyph, plain } from "./proof-page.js";

/**
 * One result for several runs: a row per run folder and per screen matrix folder, the worst verdict
 * first, and one verdict for all of them by the rule of the pull request comment. It is written as
 * `summary.html`, a page a person opens from disk, `summary.json`, the same data, and
 * `summary-message.txt`, a few lines of plain text for a chat. The reports are read as data, as the
 * comment reads them: a text from one is on one line, without its secrets, and escaped on the page.
 */

/** The longest text from a report in a row. */
const MAX_TEXT = 300;
/** How many runs that did not pass the message names one by one. */
const MAX_MESSAGE_RUNS = 4;

/** A row of the summary: the run as the comment's table has it, and its folder by the name the caller shows it by. `tapdance proof summary` gives as much of each folder's path as tells it from the others. */
export interface ProofSummaryRun extends ProofRow {
  folder: string;
}

export interface ProofSummary {
  /** The worst of the runs, as the page and the message show it: `fail`, then `no-result` (a run left no report and none failed), then `unsure`, then `pass`. */
  verdict: VerdictStatus | "no-result";
  /** Worst first: failed, no report, unsure, passed; within one of them in the order the folders were named. */
  runs: ProofSummaryRun[];
}

const text = (s: string): string => {
  const t = oneLine(s);
  // A cut inside an emoji leaves no half of it.
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : t;
};

/** A run with no report comes after the failed ones: nothing is known about it. */
const rank = (r: ProofRow): number => (r.verdict === "fail" ? 0 : r.verdict === undefined ? 1 : r.verdict === "unsure" ? 2 : 3);

/** The summary of these folders, each by the name to show for it. A folder with no `run` left no report: it is a row that says so. */
export function proofSummary(folders: Array<{ folder: string; run?: ProofReport | ProofMatrix }>): ProofSummary {
  if (!folders.length) throw new TapdanceError("USAGE", "No run to report", { hint: "Name at least one folder a `tapdance run` or a `tapdance matrix` wrote." });
  const runs = folders
    .map(({ folder, run }): ProofSummaryRun => {
      const row: ProofRow = run ? proofRow(run) : { name: folder, ended: "no-report" };
      return {
        folder: text(folder),
        ...row,
        name: text(row.name),
        ...(row.device !== undefined ? { device: text(row.device) } : {}),
        ...(row.variants ? { variants: row.variants.map(text) } : {}),
        ...(row.variant !== undefined ? { variant: text(row.variant) } : {}),
      };
    })
    // A sort keeps the order of rows that rank the same.
    .sort((a, b) => rank(a) - rank(b));
  const { verdict, word } = proofVerdict(runs);
  return { verdict: word === NO_RESULT ? "no-result" : verdict, runs };
}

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
        `<td><b>${esc(r.name)}</b>${r.variants ? " (screen matrix)" : ""}<span class="folder">Folder <code>${esc(r.folder)}</code></span></td>`,
        `<td>${r.verdict ? chip(r.verdict) : `<span class="chip s-unsure">${glyph("unsure")}No result</span>`}</td>`,
        r.device !== undefined ? `<td data-label="Device">${esc(r.device)}</td>` : "<td></td>",
        r.verdict ? `<td data-label="Settings">${r.variants ? r.variants.map((v) => `<code>${esc(v)}</code>`).join(", ") : '<span class="meta">not recorded</span>'}</td>` : "<td></td>",
        `<td data-label="How it ended">${proofEnded(r, (name) => `<code>${esc(name)}</code>`)}</td>`,
      ];
      return `<tr>${cells.join("")}</tr>`;
    })
    .join("\n");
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
<p class="meta">The worst verdict first. Each run's own page is in its folder: proof.html, or matrix.html for a screen matrix.</p>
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
 * first runs that did not pass, worst first. It stays under 700 characters.
 */
export function renderSummaryMessage(summary: ProofSummary): string {
  const notPassed = summary.runs.filter((r) => r.verdict !== "pass");
  const shown = notPassed.slice(0, MAX_MESSAGE_RUNS);
  const lines = [
    verdictShown(summary).word,
    counts(summary),
    // Each part has a largest length, so a long name leaves the device and the end of the run in the line.
    ...shown.map((r) => [`${r.verdict ? WORD[r.verdict] : "NO RESULT"}: ${plain(48, r.name)}`, ...(r.device !== undefined ? [plain(32, r.device)] : []), plain(40, proofEnded(r))].join(", ")),
    ...(notPassed.length > shown.length ? [`and ${notPassed.length - shown.length} more that did not pass`] : []),
  ];
  return `${lines.join("\n")}\n`;
}
