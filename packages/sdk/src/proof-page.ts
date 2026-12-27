import { access, readFile } from "node:fs/promises";
import { basename } from "node:path";
import { redactSecrets } from "@tapdance/core";
import type { Baseline, Criterion, VerdictStatus } from "./baseline.js";
import { REPLAY_WORDS, type Finding, type ShownFinding } from "./findings.js";
import { downscalePng } from "./image.js";
import type { ScenarioReport, StepReport } from "./scenario.js";

/**
 * The proof of a scenario run, written beside its report: `proof.html`, one page a person opens from
 * disk, `proof.md`, the same verdict as Markdown for a pull request, and `proof-message.txt`, the
 * verdict in a few lines of plain text for a chat. The page holds the
 * checkpoints' screenshots inside it (scaled down) and plays the recording from the file beside it;
 * it loads nothing from a network and points at nothing outside its folder.
 */

/** The longer side, in pixels, of a screenshot inside the page; the file beside it keeps its size. */
export const PAGE_IMAGE_LONG_SIDE = 1000;

export interface ProofImage {
  /** A data URI, or the file's name in the run's folder when the PNG could not be scaled down. */
  src: string;
  width?: number;
  height?: number;
  /** The full-size file's name, when it is in the run's folder. */
  file?: string;
}

export interface ProofCheckpoint {
  name: string;
  /** The step that took it; absent for a checkpoint only the baseline has. */
  step?: StepReport;
  /** The comparison with the baseline run, when there was one. */
  comparison?: Criterion;
  after?: ProofImage;
  before?: ProofImage;
  difference?: ProofImage;
}

export interface ProofRecording {
  /** The video's name in the run's folder. */
  file: string;
  /** The steps that started while it ran, with how far into it. */
  steps: Array<{ step: StepReport; offsetMs: number }>;
}

export interface ProofData {
  report: ScenarioReport;
  checkpoints: ProofCheckpoint[];
  /** The screen at each failed step, by step index. */
  failures: Map<number, ProofImage>;
  recordings: ProofRecording[];
  /** The run's findings (findings.json); absent for a run with none. */
  findings?: Finding[];
}

/** The file's name when it is in the run's folder. */
function inFolder(report: ScenarioReport, path: string): string | undefined {
  const name = basename(path);
  return path === `${report.evidenceDir}/${name}` ? name : undefined;
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false,
  );
}

/** A screenshot for the page: scaled down and inlined; a PNG this code cannot read is linked instead. */
async function pageImage(report: ScenarioReport, path: string | undefined): Promise<ProofImage | undefined> {
  if (!path) return undefined;
  const file = inFolder(report, path);
  let bytes: Buffer;
  try {
    bytes = await readFile(path);
  } catch {
    return undefined;
  }
  try {
    const scaled = downscalePng(bytes, PAGE_IMAGE_LONG_SIDE);
    return { src: `data:image/png;base64,${scaled.png.toString("base64")}`, width: scaled.width, height: scaled.height, ...(file ? { file } : {}) };
  } catch {
    return file ? { src: file, file } : undefined;
  }
}

/** Reads what the page shows besides the report: the screenshots, and which steps each recording covers. */
export async function proofData(report: ScenarioReport, baseline?: Baseline, findings?: Finding[]): Promise<ProofData> {
  const compared = new Map(report.verdict.criteria.filter((c) => c.kind === "checkpoint").map((c) => [c.name, c]));
  const checkpoints: ProofCheckpoint[] = [];
  for (const step of report.steps) {
    if (!step.checkpoint) continue;
    const name = step.checkpoint.name;
    const comparison = compared.get(name);
    compared.delete(name);
    const diffFile = comparison?.files?.find((f) => f.endsWith("-diff.png"));
    const [after, before, difference] = await Promise.all([
      pageImage(report, step.evidence?.screenshot),
      pageImage(report, baseline?.checkpoints.get(name)?.screenshot),
      pageImage(report, diffFile),
    ]);
    checkpoints.push({ name, step, ...(comparison ? { comparison } : {}), ...(after ? { after } : {}), ...(before ? { before } : {}), ...(difference ? { difference } : {}) });
  }
  // What is left: checkpoints the baseline has and this run did not take.
  for (const [name, comparison] of compared) {
    const before = await pageImage(report, baseline?.checkpoints.get(name)?.screenshot);
    checkpoints.push({ name, comparison, ...(before ? { before } : {}) });
  }

  const failures = new Map<number, ProofImage>();
  for (const step of report.steps) {
    if (step.status !== "fail") continue;
    const image = await pageImage(report, step.evidence?.screenshot);
    if (image) failures.set(step.index, image);
  }

  const recordings: ProofRecording[] = [];
  let current: ProofRecording | undefined;
  for (const step of report.steps) {
    if (step.action === "start_recording" && step.status === "pass" && step.evidence?.recording) {
      const file = inFolder(report, step.evidence.recording);
      current = file && (await exists(step.evidence.recording)) ? { file, steps: [] } : undefined;
      if (current) recordings.push(current);
      continue;
    }
    if (current && step.recordingOffsetMs !== undefined) current.steps.push({ step, offsetMs: step.recordingOffsetMs });
    if (step.action === "stop_recording") current = undefined;
  }
  return { report, checkpoints, failures, recordings, ...(findings?.length ? { findings } : {}) };
}

export const WORD: Record<VerdictStatus | "info" | "skipped", string> = { pass: "PASS", fail: "FAIL", unsure: "UNSURE", info: "INFO", skipped: "SKIPPED" };

function counts(report: ScenarioReport): { failed: number; unsure: number; passed: number } {
  const c = report.verdict.criteria;
  return { failed: c.filter((x) => x.status === "fail").length, unsure: c.filter((x) => x.status === "unsure").length, passed: c.filter((x) => x.status === "pass").length };
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** Android's version in a report is its API level: "Android API 34", not "Android 34". */
const osName = (report: ScenarioReport) => (report.device.platform === "ios" ? "iOS" : "Android API");
const gitLine = (report: ScenarioReport) => {
  const git = report.environment.git;
  return git ? `git ${git.commit.slice(0, 12)}${git.branch ? ` (${git.branch})` : ""}` : undefined;
};
/** Who says so, in the words the page and the message use. */
const WHO: Record<Finding["source"], string> = { tapdance: "Decided by Tapdance", agent: "Claimed by the agent" };
/** The findings with evidence, then the ones without. */
const byEvidence = (findings: Finding[]) => ({ withEvidence: findings.filter((f) => f.evidence !== "none"), without: findings.filter((f) => f.evidence === "none") });
const criterionTitle = (c: Criterion) => (c.kind === "step" ? `Step ${c.name}` : c.kind === "check" ? `Check ${c.name}` : `Checkpoint "${c.name}"`);

/** proof.md: the verdict for a pull request. File links are relative, so they open where the run's folder is. */
export function renderProofMarkdown(report: ScenarioReport): string {
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  // A file of the baseline run is named by its folder, not by this machine's path to it.
  const link = (path: string) => {
    const name = inFolder(report, path);
    if (name) return `[${name}](${name})`;
    return report.baseline && path === `${report.baseline}/${basename(path)}` ? `\`${basename(report.baseline)}/${basename(path)}\` (baseline)` : `\`${path}\``;
  };
  const n = counts(report);
  const git = gitLine(report);
  const lines = [
    `## Proof: ${WORD[report.verdict.status]}`,
    "",
    `**${cell(report.scenario)}** on ${report.device.model} (${osName(report)} ${report.device.osVersion})${report.app ? `, app \`${report.app.id}\`` : ""} · ${seconds(report.durationMs)}${git ? ` · ${git}` : ""}`,
    "",
    `${n.failed} failed · ${n.unsure} unsure · ${n.passed} passed`,
  ];
  for (const [status, title] of [
    ["fail", "Failed"],
    ["unsure", "Not decided"],
  ] as const) {
    const list = report.verdict.criteria.filter((c) => c.status === status);
    if (!list.length) continue;
    lines.push("", `### ${title}`, "");
    for (const c of list) {
      lines.push(`- **${cell(criterionTitle(c))}**: ${cell(c.reason)}`);
      for (const d of c.details ?? []) lines.push(`  - ${cell(d)}`);
      if (c.files?.length) lines.push(`  - Files: ${c.files.map(link).join(", ")}`);
    }
  }
  const compared = new Map(report.verdict.criteria.filter((c) => c.kind === "checkpoint").map((c) => [c.name, c]));
  const taken = report.steps.filter((s) => s.checkpoint);
  if (taken.length) {
    lines.push("", "### Checkpoints", "", `| Checkpoint | ${report.baseline ? "Compared with the baseline" : "Taken"} | Screenshot | Difference |`, "| --- | --- | --- | --- |");
    for (const s of taken) {
      const c = compared.get(s.checkpoint!.name);
      const diff = c?.files?.find((f) => /-diff\.(png|json)$/.test(f));
      lines.push(`| ${cell(s.checkpoint!.name)} | ${c ? WORD[c.status] : "Step " + s.index} | ${s.evidence?.screenshot ? link(s.evidence.screenshot) : ""} | ${diff ? link(diff) : ""} |`);
    }
  }
  lines.push("", "### Checks", "", "| Check | Result | What |", "| --- | --- | --- |", ...report.checks.map((c) => `| ${c.id} | ${WORD[c.status]} | ${cell(c.summary)} |`));
  lines.push(
    "",
    "<details>",
    `<summary>Steps: ${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.skipped} skipped</summary>`,
    "",
    "| # | Step | Result | ms |",
    "| --- | --- | --- | --- |",
    ...report.steps.map((s) => `| ${s.index} | ${cell(s.name)} | ${WORD[s.status]} | ${s.durationMs} |`),
    "",
    "</details>",
  );
  const recordings = report.steps.flatMap((s) => (s.action === "start_recording" && s.evidence?.recording ? [link(s.evidence.recording)] : []));
  lines.push("", `The run's folder: [proof.html](proof.html) · [report.json](report.json) · [report.md](report.md)${report.pairs ? " · [proof-pairs.png](proof-pairs.png)" : ""}${recordings.length ? ` · ${recordings.join(" · ")}` : ""}`);
  lines.push("", "Replayed by Tapdance from a scenario file. A replay repeats the steps; it does not restore app data, accounts, network, location or time.", "");
  return lines.join("\n");
}

/** Texts as one line of a plain-text message, at most `max` characters. Each text is redacted by itself: a criterion's name that ends in "Password" must not make its reason look like that password. */
export const plain = (max: number, ...texts: string[]) => {
  const t = texts.map(redactSecrets).join("").replace(/[#*`|~]/g, "").replace(/\]\(/g, "] (").replace(/\s+/g, " ").trim();
  // A cut inside an emoji leaves no half of it.
  return t.length > max ? `${t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "")}…` : t;
};

/**
 * proof-message.txt: the verdict in a few lines of plain text, to paste or post into a chat on a
 * phone. A text from the report has its secrets taken out before it is cut and stays on one line.
 * The characters # * ` | ~ are removed from it and a link's `](` is split; underscores (step names
 * such as expect_visible), bare URLs and @names stay, so the file is to be sent as plain text, with
 * no Markdown parse mode. Every part has a largest length, and together they stay under 700
 * characters. A run with findings has up to five lines more, and stays under 1100: how many findings
 * have evidence and how many have none, the first two with evidence and the first one without, each
 * with who says so and its evidence label, and how many more there are.
 */
export function renderProofMessage(report: ScenarioReport, findings: Finding[] = []): string {
  const n = counts(report);
  const git = gitLine(report);
  const notPassed = report.verdict.criteria.filter((c) => c.status === "fail").concat(report.verdict.criteria.filter((c) => c.status === "unsure"));
  const shown = notPassed.slice(0, 3);
  // The security checks that read the run and found something: they are not criteria, so they have a line of their own.
  const security = report.checks.filter((c) => (c.id === "log_secrets" || c.id === "password_fields") && c.details?.length).map((c) => c.id);
  const { withEvidence, without } = byEvidence(findings);
  const told = [...withEvidence.slice(0, 2), ...without.slice(0, 1)];
  const lines = [
    WORD[report.verdict.status],
    plain(80, report.scenario),
    plain(60, `${report.device.model} (${osName(report)} ${report.device.osVersion})`),
    `${n.failed} failed, ${n.unsure} unsure, ${n.passed} passed`,
    ...shown.map((c) => plain(130, `${c.status === "fail" ? "Failed" : "Not decided"}: ${criterionTitle(c)}`, `: ${c.reason}`)),
    ...(notPassed.length > shown.length ? [`and ${notPassed.length - shown.length} more failed or not decided`] : []),
    ...(security.length ? [`Security, not judged: ${security.join(", ")}`] : []),
    ...(findings.length ? [`Findings: ${withEvidence.length} with evidence, ${without.length} without`] : []),
    ...told.map((f) => plain(100, `${WHO[f.source]} (${f.evidence === "none" ? "no evidence" : f.evidence}${f.replay ? `, ${replayWords(f)}` : ""})`, `: ${f.title}`)),
    ...(findings.length > told.length ? [`and ${findings.length - told.length} more finding${findings.length - told.length === 1 ? "" : "s"}`] : []),
    ...(git ? [plain(60, git)] : []),
  ];
  return `${lines.join("\n")}\n`;
}

// ------------------------------------------------------------------ the page

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

type Status = VerdictStatus | "info" | "skipped";
const LABEL: Record<Status, string> = { pass: "Pass", fail: "Fail", unsure: "Unsure", info: "Info", skipped: "Skipped" };

export const glyph = (status: Status | "play", cls = "g") => `<svg class="${cls}" aria-hidden="true"><use href="#g-${status}"/></svg>`;
export const chip = (status: Status) => `<span class="chip s-${status}">${glyph(status)}${LABEL[status]}</span>`;
const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;

/** A changed-element or detail line; its leading word ("changed:", "added:") is set apart. */
function detailLine(line: string): string {
  const verb = /^(changed|added|removed): /.exec(line);
  return verb ? `<b>${verb[1]}:</b> ${esc(line.slice(verb[0].length))}` : esc(line);
}

const MAX_CHANGES = 12;

export function figure(caption: string, alt: string, image: ProofImage | undefined, missing: string): string {
  if (!image) return `<figure><figcaption>${esc(caption)}</figcaption><div class="none">${esc(missing)}</div></figure>`;
  const size = image.width && image.height ? ` width="${image.width}" height="${image.height}"` : "";
  const img = `<img src="${esc(image.src)}" alt="${esc(alt)}"${size}>`;
  return `<figure><figcaption>${esc(caption)}</figcaption>${image.file ? `<a href="${esc(image.file)}">${img}</a>` : img}</figure>`;
}

function checkpointArticle(data: ProofData, c: ProofCheckpoint): string {
  const { report } = data;
  const name = `checkpoint "${c.name}"`;
  const figures: string[] = [];
  if (report.baseline) {
    figures.push(figure("Before (baseline)", `The baseline's screenshot at ${name}`, c.before, "No screenshot in the baseline"));
    figures.push(figure("After (this run)", `This run's screenshot at ${name}`, c.after, "Not taken in this run"));
    if (c.difference) figures.push(figure("Difference: red marks the pixels that differ", `This run's screenshot at ${name} in grey, with the pixels that differ from the baseline in red`, c.difference, ""));
  } else {
    figures.push(figure("This run", `This run's screenshot at ${name}`, c.after, "No screenshot"));
  }
  const details = c.comparison?.details ?? [];
  const diffJson = c.comparison?.files?.map((f) => inFolder(report, f)).find((f) => f?.endsWith("-diff.json"));
  const more = details.length > MAX_CHANGES ? `<li>and ${details.length - MAX_CHANGES} more${diffJson ? ` in <a href="${esc(diffJson)}">${esc(diffJson)}</a>` : ""}</li>` : "";
  const where = c.step ? `Taken at step ${c.step.index}${c.step.checkpoint?.recordingOffsetMs !== undefined ? `, ${clock(c.step.checkpoint.recordingOffsetMs)} into the recording` : ""}.` : "";
  const text = [
    c.comparison ? `<p>${esc(c.comparison.reason)}.</p>` : report.baseline ? "" : "<p>No baseline run to compare with.</p>",
    details.length ? `<ul class="lines">${details.slice(0, MAX_CHANGES).map((d) => `<li>${detailLine(d)}</li>`).join("")}${more}</ul>` : "",
    where ? `<p class="meta">${where}</p>` : "",
  ].join("");
  return `<article class="cp"><div class="cp-head"><h3>${esc(c.name)}</h3>${c.comparison ? chip(c.comparison.status) : ""}</div><div class="cp-grid n${figures.length}">${figures.join("")}<div class="cp-text">${text}</div></div></article>`;
}

function stepRow(data: ProofData, step: StepReport, seek: { video: number; offsetMs: number } | undefined): string {
  const status: Status = step.status;
  const cells = [
    `<span class="num">${step.index}</span>`,
    glyph(status, `g s-${status}`),
    `<span class="name">${glyph("play", "play")}${esc(step.name)}</span>`,
    `<span class="at">${seek ? clock(seek.offsetMs) : ""}</span>`,
    `<span class="word s-${status}">${LABEL[status]}</span>`,
    `<span class="ms">${step.status === "skipped" ? "" : `${step.durationMs} ms`}</span>`,
  ].join("");
  const row = seek
    ? `<button type="button" class="row" data-video="${seek.video}" data-seek="${seek.offsetMs}" data-label="${esc(`${step.index}. ${step.name}`)}">${cells}</button>`
    : `<div class="row">${cells}</div>`;
  const shot = data.failures.get(step.index);
  const failure = step.error
    ? `<div class="failure"><p class="error"><b>${esc(step.error.code)}</b> ${esc(step.error.message)}${step.error.hint ? `\nFix: ${esc(step.error.hint)}` : ""}</p>${
        shot ? `<a class="thumb" href="${esc(shot.file ?? shot.src)}"><img src="${esc(shot.src)}" alt="The screen when step ${step.index} failed"${shot.width && shot.height ? ` width="${shot.width}" height="${shot.height}"` : ""}></a>` : ""
      }</div>`
    : "";
  return `<li class="st-${status}">${row}${failure}</li>`;
}

/** A replay's status in words; a replay whose run the folder does not hold has none to show. */
const replayWords = (f: ShownFinding) => (f.replayMissing ? "replay not found" : REPLAY_WORDS[f.replay!.status]);

/** `number` is the finding's place in findings.json, 1 for the first: the name `tapdance finding replay` takes. */
function findingRow(f: ShownFinding, number: number): string {
  const lines = (f.detail ?? "").split("\n").filter((l) => l.trim());
  const detail =
    lines.length > 1
      ? `<ul class="lines box" tabindex="0" aria-label="Detail of the finding ${esc(f.title)}">${lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`
      : lines.length
        ? `<p>${esc(lines[0]!)}</p>`
        : "";
  // The name is one part of an address: encoded, "%2e%2e" or "a#b" stays a file of this folder.
  const link = (file: string, text = file) => `<a href="${esc(encodeURIComponent(file))}">${esc(text)}</a>`;
  const c = f.checkpoint;
  const pointed = c ? [...(c.screenshot ? [link(c.screenshot, "screenshot")] : []), ...(c.tree ? [link(c.tree, "UI tree")] : [])] : [];
  // The replay's own run is a folder of this folder, and its page is in it. Its scenario is not: it has typed text, so it is a name and no link.
  const replayed = f.replay && !f.replayMissing ? [...(f.replay.run ? [`<a href="${esc(encodeURIComponent(f.replay.run))}/proof.html">the replay&#39;s proof page</a>`] : []), ...(f.replay.scenario ? [`scenario <code>${esc(f.replay.scenario)}</code>`] : [])] : [];
  const where = [
    `Finding ${number}`,
    `Evidence: <code>${f.evidence}</code>`,
    ...(f.replay ? [`${replayWords(f)}${replayed.length ? ` (${replayed.join(", ")})` : ""}`] : []),
    ...(f.check ? [`check <code>${esc(f.check)}</code>`] : []),
    ...(c ? [`checkpoint &quot;${esc(c.name)}&quot;, step ${c.step}${pointed.length ? `: ${pointed.join(", ")}` : ""}`] : []),
    ...(f.files ?? []).map((file) => link(file)),
  ];
  return `<div class="fd"><span class="word">${WHO[f.source]}</span><div class="what"><p><b>${esc(f.title)}</b></p>${detail}<p class="meta">${where.join(" · ")}</p></div></div>`;
}

/** The findings of the run: the ones with evidence, then the ones without, each with who says so. */
function findingsSection(findings: Finding[]): string {
  const { withEvidence, without } = byEvidence(findings);
  const group = (title: string, list: Finding[]) => (list.length ? `<h3>${title}</h3>${list.map((f) => findingRow(f, findings.indexOf(f) + 1)).join("")}` : "");
  const replay = findings.some((f) => f.replay)
    ? " A replay ran the run&#39;s steps up to the finding&#39;s checkpoint and then one expectation written for the finding: reproduced means that expectation failed there. It shows the steps and the expectation, not the cause, and it does not change the verdict. The replay&#39;s steps are compared with the run&#39;s by type and name only, so other changes to its scenario file are not seen."
    : "";
  return `<section id="findings"><h2>Findings</h2>
<p class="meta">A finding decided by Tapdance comes from a check of this run. A finding claimed by the agent is a claim: it does not change the verdict.${replay}</p>
${group("With evidence", withEvidence)}${group("Without evidence", without)}</section>`;
}

/** The styles of the findings; in the page of a run that has findings only. */
const FINDINGS_STYLE = `
#findings h3 { margin:20px 0 4px; color:var(--muted); font-size:13px; line-height:18px; }
.fd { display:grid; gap:4px 16px; padding:12px 0; align-items:start; }
.fd + .fd { border-top:1px solid var(--line); }
.fd .what { display:grid; gap:8px; min-width:0; overflow-wrap:anywhere; }
@media (min-width:560px) { .fd { grid-template-columns:184px minmax(0,1fr); } }
@media print { .fd { break-inside:avoid; } }
`;

export const SPRITE = `<svg width="0" height="0" class="sprite" aria-hidden="true"><defs>
<symbol id="g-pass" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.25"/><path d="M5.2 8.3l2 2 3.6-4.2"/></symbol>
<symbol id="g-fail" viewBox="0 0 16 16"><rect x="1.9" y="1.9" width="12.2" height="12.2" rx="1.5"/><path d="M5.5 5.5l5 5M10.5 5.5l-5 5"/></symbol>
<symbol id="g-unsure" viewBox="0 0 16 16"><path d="M8 1.6L14.4 8 8 14.4 1.6 8z"/><path d="M6.7 6.7a1.4 1.4 0 1 1 2.1 1.2c-.5.3-.8.6-.8 1.1M8 11v.1"/></symbol>
<symbol id="g-info" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.25"/><path d="M8 7.4v3.4M8 5.1v.1"/></symbol>
<symbol id="g-skipped" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.25" stroke-dasharray="2.2 2.2"/><path d="M5.5 8h5"/></symbol>
<symbol id="g-play" viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z" fill="currentColor" stroke="none"/></symbol>
</defs></svg>`;

const LIGHT = "--bg:#f6f5f2; --panel:#fffefb; --sunken:#eceae4; --sel:#e6e3da; --fg:#1d1c1a; --muted:#625e57; --line:#d9d5cc; --line-strong:#857f75; --pass:#0b6e4f; --unsure:#8a5100; --fail:#a32020; --info:#57534b; --pass-bg:#e2f0e9; --fail-bg:#f8e3e0; --unsure-bg:#f7ebd0; --info-bg:#eceae4; --on-status:#fffefb;";
const DARK = "--bg:#141413; --panel:#1c1b19; --sunken:#0d0d0c; --sel:#2a2925; --fg:#ecebe7; --muted:#a29e94; --line:#34322e; --line-strong:#7a766d; --pass:#4fc39a; --unsure:#e3a443; --fail:#f07070; --info:#b5b1a7; --pass-bg:#14291f; --fail-bg:#341a19; --unsure-bg:#30250f; --info-bg:#262522; --on-status:#141413;";

export const STYLE = `
:root { ${LIGHT} color-scheme:light dark; accent-color:var(--fg); --sans:ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif; --mono:ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; }
@media (prefers-color-scheme: dark) { :root { ${DARK} } }
* { box-sizing:border-box; }
::selection { background:var(--sel); color:var(--fg); }
body { margin:0; background:var(--bg); color:var(--fg); font:15px/22px var(--sans); font-variant-numeric:tabular-nums; }
main { max-width:1100px; margin:0 auto; padding:24px 16px 48px; }
h1, h2, h3 { margin:0; font-weight:600; text-wrap:balance; overflow-wrap:anywhere; }
h1 { font-size:24px; line-height:32px; letter-spacing:-0.01em; }
h2 { font-size:18px; line-height:24px; margin:32px 0 12px; }
h3 { font-size:15px; line-height:22px; }
p { margin:0; max-width:70ch; text-wrap:pretty; }
a { color:var(--fg); text-decoration-thickness:1px; text-underline-offset:2px; }
a:hover { text-decoration-thickness:2px; }
:focus-visible { outline:2px solid var(--fg); outline-offset:2px; }
.mono, code { font:13px/19px var(--mono); }
.meta { color:var(--muted); font-size:13px; line-height:18px; }
.sprite { position:absolute; }
.skip { position:absolute; left:16px; top:-48px; display:flex; gap:16px; padding:8px 12px; background:var(--panel); border:1px solid var(--line-strong); border-radius:8px; }
.skip:focus-within { top:8px; }
.g { width:16px; height:16px; flex:none; fill:none; stroke:currentColor; stroke-width:1.75; stroke-linecap:round; stroke-linejoin:round; }
.s-pass { color:var(--pass); } .s-fail { color:var(--fail); } .s-unsure { color:var(--unsure); } .s-info, .s-skipped { color:var(--info); }
.chip { display:inline-flex; align-items:center; justify-self:start; gap:6px; padding:2px 8px 2px 6px; border:1px solid currentColor; border-radius:4px; font-size:12px; line-height:16px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; white-space:nowrap; }
.chip .g { width:12px; height:12px; }
.chip.s-pass { background:var(--pass-bg); } .chip.s-fail { background:var(--fail-bg); } .chip.s-unsure { background:var(--unsure-bg); } .chip.s-info, .chip.s-skipped { background:var(--info-bg); }

.verdict { background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:16px; }
.verdict-top { display:flex; flex-wrap:wrap; align-items:center; gap:12px 16px; }
.badge { display:inline-flex; align-items:center; gap:8px; padding:5px 14px 5px 10px; border-radius:8px; font-size:22px; line-height:30px; font-weight:700; letter-spacing:.02em; color:var(--on-status); border:2px solid transparent; }
.badge .g { width:20px; height:20px; stroke-width:2; }
.badge.b-pass { background:var(--pass); } .badge.b-fail { background:var(--fail); } .badge.b-unsure { background:var(--unsure); }
.verdict .why { margin-top:12px; }
.verdict ul { list-style:none; margin:12px 0 0; padding:0; }
.verdict li { display:grid; grid-template-columns:88px minmax(0,1fr); gap:4px 12px; align-items:start; padding:8px 0; }
.verdict li + li { border-top:1px solid var(--line); }
.verdict li p { overflow-wrap:anywhere; }
.verdict dl { display:grid; grid-template-columns:repeat(auto-fit, minmax(240px,1fr)); gap:4px 24px; margin:16px 0 0; font-size:13px; line-height:18px; }
.verdict dl div { display:grid; grid-template-columns:72px minmax(0,1fr); gap:8px; }
.verdict dt { color:var(--muted); }
.verdict dd { margin:0; overflow-wrap:anywhere; }

.cp { padding:24px 0; }
.cp + .cp { border-top:1px solid var(--line); }
.cp:first-of-type { padding-top:4px; }
.cp-head { display:flex; flex-wrap:wrap; align-items:center; gap:8px 12px; margin-bottom:12px; }
.cp-grid { display:grid; gap:8px; grid-template-columns:repeat(2, minmax(0,1fr)); align-items:end; }
.cp-grid.n2 .cp-text { grid-column:1 / -1; }
.cp-text { display:grid; gap:12px; min-width:0; align-self:start; }
figure { margin:0; min-width:0; }
figcaption { color:var(--muted); font-size:12px; line-height:16px; margin-bottom:6px; }
figure img, .thumb img { display:block; width:100%; height:auto; outline:1px solid var(--line-strong); outline-offset:-1px; }
figure a, .thumb { display:block; }
.none { display:grid; place-items:center; aspect-ratio:9 / 19.5; padding:12px; border:1px dashed var(--line-strong); border-radius:8px; background:var(--sunken); color:var(--muted); font-size:13px; line-height:18px; text-align:center; }
.lines { list-style:none; margin:0; padding:0; font:13px/19px var(--mono); overflow-wrap:anywhere; }
.lines li { padding:4px 0 4px 2ch; text-indent:-2ch; }
.lines b { font-weight:600; }

.rec { display:grid; gap:16px; }
.player { position:sticky; top:16px; display:grid; gap:12px; }
@media (max-width:759px) { .player { top:0; z-index:1; margin:0 -16px; padding:8px 16px; background:var(--bg); box-shadow:0 1px 0 var(--line); grid-template-columns:auto minmax(0,1fr); align-items:center; } }
.player video { display:block; max-height:40vh; max-width:100%; outline:1px solid var(--line-strong); outline-offset:-1px; background:var(--sunken); }
.player h3, .player .missing { grid-column:1 / -1; }
.missing { color:var(--muted); }
.steps { list-style:none; margin:0; padding:0; min-width:0; }
.steps li + li { border-top:1px solid var(--line); }
.row { display:grid; grid-template-columns:2ch 16px minmax(0,1fr) auto; gap:8px; align-items:center; width:100%; min-height:44px; padding:8px 12px; border:0; background:none; color:inherit; font:inherit; text-align:left; }
.row .at, .row .ms { display:none; }
button.row { cursor:pointer; }
button.row:hover { background:var(--sunken); }
button.row:focus-visible { outline-offset:-2px; }
button.row[aria-current] { background:var(--sel); }
button.row[aria-current] .name { font-weight:600; }
.num, .at, .ms { color:var(--muted); font-size:13px; line-height:18px; text-align:right; }
.name { overflow-wrap:anywhere; }
.play { display:none; width:10px; height:10px; margin-right:6px; }
button.row[aria-current] .play { display:inline-block; }
.word { font-size:12px; line-height:16px; font-weight:600; letter-spacing:.04em; text-transform:uppercase; }
.st-fail .name { font-weight:600; }
.st-skipped .name { color:var(--muted); }
.failure { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:12px; align-items:start; padding:0 12px 12px; }
.error { margin:0; max-width:none; padding:8px 12px; border-radius:4px; background:var(--fail-bg); color:var(--fail); font:13px/19px var(--mono); white-space:pre-wrap; overflow-wrap:anywhere; }
.thumb { width:96px; }

.check { display:grid; gap:8px 16px; padding:16px 0; grid-template-columns:auto minmax(0,1fr); align-items:start; }
.check + .check { border-top:1px solid var(--line); }
.check .what { grid-column:1 / -1; display:grid; gap:8px; min-width:0; }
.box { margin:0; padding:8px 12px; border-radius:4px; background:var(--sunken); max-height:228px; overflow:auto; }

footer { margin-top:48px; padding-top:16px; border-top:1px solid var(--line); display:grid; gap:8px; font-size:13px; line-height:18px; }
footer .links { display:flex; flex-wrap:wrap; gap:4px 16px; }

@media (min-width:560px) {
  .verdict { padding:24px; }
  h2 { margin-top:48px; }
  .cp-grid { gap:16px; }
  .cp-grid.n1 { grid-template-columns:minmax(0,200px) minmax(0,1fr); }
  .cp-grid.n2 { grid-template-columns:repeat(2, minmax(0,200px)); }
  .cp-grid.n3 { grid-template-columns:repeat(3, minmax(0,200px)); }
  .cp-grid.n3 .cp-text { grid-column:1 / -1; }
  .row { grid-template-columns:3ch 16px minmax(0,1fr) 5ch 8ch 9ch; gap:12px; }
  .row .at, .row .ms { display:block; }
  .failure { padding-left:calc(3ch + 52px); }
  .check { grid-template-columns:14ch 88px minmax(0,1fr); }
  .check .what { grid-column:auto; }
}
@media (min-width:760px) {
  main { padding:32px 24px 64px; }
  .rec.has-video { grid-template-columns:minmax(0,280px) minmax(0,1fr); gap:32px; align-items:start; }
  .player video { max-height:calc(100vh - 32px); }
  .player .now { display:none; }
}
@media (min-width:960px) {
  .cp-grid.n2 { grid-template-columns:repeat(2, minmax(0,200px)) minmax(0,1fr); }
  .cp-grid.n3 { grid-template-columns:repeat(3, minmax(0,200px)) minmax(0,1fr); }
  .cp-grid.n2 .cp-text, .cp-grid.n3 .cp-text { grid-column:auto; padding-left:16px; }
}
@media (prefers-reduced-motion: reduce) { * { transition:none !important; animation:none !important; scroll-behavior:auto !important; } }
@media print {
  :root { ${LIGHT} }
  @page { margin:14mm; }
  body { background:none; }
  main { max-width:none; padding:0; }
  .skip, .player video, .player .now { display:none; }
  .player { position:static; background:none; box-shadow:none; }
  .print-only { display:block !important; }
  .box { max-height:none; }
  .badge { background:none !important; border-color:currentColor; }
  .badge.b-pass { color:var(--pass); } .badge.b-fail { color:var(--fail); } .badge.b-unsure { color:var(--unsure); }
  .chip, .error, .box { print-color-adjust:exact; -webkit-print-color-adjust:exact; }
  .cp, .steps li, .check { break-inside:avoid; }
  h2, h3 { break-after:avoid; }
  .row .at, .row .ms { display:block; }
}
.print-only { display:none; }
`;

const SCRIPT = `(function () {
  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var videos = [].slice.call(document.querySelectorAll("video[data-video]"));
  document.addEventListener("click", function (e) {
    var row = e.target.closest ? e.target.closest("button[data-seek]") : null;
    var video = row ? videos[Number(row.getAttribute("data-video"))] : null;
    if (!video || !video.isConnected) return;
    video.currentTime = Number(row.getAttribute("data-seek")) / 1000;
    if (!reduce) { var playing = video.play(); if (playing && playing.catch) playing.catch(function () {}); }
  });
  videos.forEach(function (video, i) {
    var rows = [].slice.call(document.querySelectorAll('button[data-video="' + i + '"]'));
    var now = video.parentNode.querySelector(".now");
    video.addEventListener("timeupdate", function () {
      var current = null;
      rows.forEach(function (row) { if (Number(row.getAttribute("data-seek")) / 1000 <= video.currentTime + 0.05) current = row; });
      rows.forEach(function (row) { if (row === current) row.setAttribute("aria-current", "step"); else row.removeAttribute("aria-current"); });
      if (now) now.textContent = current ? current.getAttribute("data-label") : "";
    });
    video.addEventListener("error", function () {
      var note = document.createElement("p");
      note.className = "missing";
      note.textContent = video.getAttribute("data-file") + " is not beside this page. Put that file in the folder of this page to play it. The steps still list what ran.";
      video.parentNode.replaceChild(note, video);
    });
  });
})();`;

/** proof.html: the run as one page. Every string from the run is escaped; nothing is loaded from a network. */
export function renderProofHtml(data: ProofData): string {
  const { report } = data;
  const status = report.verdict.status;
  const n = counts(report);
  const git = gitLine(report);
  const open = report.verdict.criteria.filter((c) => c.status !== "pass");
  const why = status === "pass" ? "Every step, check and compared checkpoint passed." : status === "unsure" ? "Nothing failed, and something could not be decided, so this run is not proof." : "";
  const meta: Array<[string, string]> = [
    ["Device", `${esc(report.device.model)}, ${osName(report)} ${esc(report.device.osVersion)}`],
    ...(report.app ? [["App", `<code>${esc(report.app.id)}</code>`] as [string, string]] : []),
    ["Started", `${esc(report.startedAt.slice(0, 16).replace("T", " "))} UTC`],
    ["Took", seconds(report.durationMs)],
    ...(git ? [["Commit", `<code>${esc(git.slice(4))}</code>`] as [string, string]] : []),
    ...(report.baseline ? [["Baseline", `the run in folder <code>${esc(basename(report.baseline))}</code>`] as [string, string]] : []),
  ];

  // Which video a step seeks, and where.
  const seeks = new Map<number, { video: number; offsetMs: number }>();
  data.recordings.forEach((r, video) => r.steps.forEach((s) => seeks.set(s.step.index, { video, offsetMs: s.offsetMs })));
  const players = data.recordings
    .map(
      (r, i) =>
        `<div class="player">${data.recordings.length > 1 ? `<h3>${esc(r.file)}</h3>` : ""}<video controls playsinline preload="metadata" data-video="${i}" data-file="${esc(r.file)}" src="${esc(r.file)}"></video><p class="now meta"></p><p class="print-only meta">Recording: ${esc(r.file)} (not shown in print)</p></div>`,
    )
    .join("");
  const steps = `<ol class="steps">${report.steps.map((s) => stepRow(data, s, seeks.get(s.index))).join("")}</ol>`;

  const checks = report.checks
    .map(
      (c) =>
        `<div class="check"><code>${esc(c.id)}</code>${chip(c.status)}<div class="what"><p>${esc(c.summary)}</p>${
          c.details?.length ? `<ul class="lines box" tabindex="0" aria-label="Details of the ${esc(c.id)} check">${c.details.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""
        }</div></div>`,
    )
    .join("");

  const files = ["report.json", "report.md", "proof.md"];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${WORD[status]}: ${esc(report.scenario)}</title>
<style>${STYLE}${data.findings ? FINDINGS_STYLE : ""}</style>
</head>
<body>
${SPRITE}
<nav class="skip" aria-label="Sections">${data.findings ? '<a href="#findings">Findings</a>' : ""}${data.checkpoints.length ? '<a href="#checkpoints">Checkpoints</a>' : ""}<a href="#steps">Steps</a><a href="#checks">Checks</a></nav>
<main>
<header class="verdict">
<div class="verdict-top"><span class="badge b-${status}">${glyph(status)}${WORD[status]}</span><h1>${esc(report.scenario)}</h1></div>
<p class="why">${n.failed} failed, ${n.unsure} unsure, ${n.passed} passed.${why ? ` ${why}` : ""}</p>
${open.length ? `<ul>${open.map((c) => `<li>${chip(c.status)}<p><b>${esc(criterionTitle(c))}.</b> ${esc(c.reason)}</p></li>`).join("")}</ul>` : ""}
<dl>${meta.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl>
</header>
${data.findings ? `${findingsSection(data.findings)}\n` : ""}${data.checkpoints.length ? `<section id="checkpoints"><h2>Checkpoints</h2>${data.checkpoints.map((c) => checkpointArticle(data, c)).join("")}</section>` : ""}
<section id="steps"><h2>Steps</h2>
<div class="rec${players ? " has-video" : ""}">${players ? `<div>${players}</div>` : ""}${steps}</div>
${players ? "" : '<p class="meta">No recording in this run.</p>'}
</section>
<section id="checks"><h2>Checks</h2>${checks}</section>
<footer>
<p class="meta">Tapdance ${esc(report.environment.tapdance)}, Node ${esc(report.environment.node)}, ${esc(report.environment.host)}</p>
<p>Replayed by Tapdance from a scenario file. A replay repeats the steps; it does not restore app data, accounts, network, location or time.</p>
<p class="links">${files.map((f) => `<a href="${f}">${f}</a>`).join("")}</p>
</footer>
</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
