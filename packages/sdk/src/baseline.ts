import { readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { TapdanceError, toTapdanceError, type Platform } from "@tapdance/core";
import type { CheckResult } from "./checks.js";
import { decodePng, diffPixels, downscale, encodePng, type RgbaImage } from "./image.js";
import { rowsSheet } from "./image-sheet.js";
import type { StepReport } from "./scenario.js";
import { elementFingerprint, isStatusBar, type FingerprintElement } from "./tapdance.js";

/**
 * The verdict of a scenario run, and the comparison with an earlier run (the baseline). The verdict is
 * one line per criterion: each step, each check, and with a baseline each checkpoint. A checkpoint is
 * compared by the UI tree both runs saved under the same checkpoint name: what the elements are and
 * say, not where they sit and not in which order. Where the trees are the same, the two screenshots
 * are compared pixel by pixel, without the status bar.
 */

export type VerdictStatus = "pass" | "fail" | "unsure";

export interface Criterion {
  kind: "step" | "check" | "checkpoint";
  name: string;
  status: VerdictStatus;
  /** One short sentence: why this result. */
  reason: string;
  /** The differences behind a failed checkpoint, at most 30. */
  details?: string[];
  /** Paths of the evidence, never the images themselves. */
  files?: string[];
}

export interface Verdict {
  /** fail if any criterion fails, else unsure if any is unsure, else pass. */
  status: VerdictStatus;
  criteria: Criterion[];
}

export interface TreeDiff {
  added: string[];
  removed: string[];
  changed: string[];
}

/** An earlier run's folder, read once before the run starts: its checkpoints by name. */
export interface Baseline {
  dir: string;
  /** `screen` is undefined when the tree file could not be read. */
  checkpoints: Map<string, { tree: string; screen?: SavedScreen; screenshot?: string }>;
}

/** What a checkpoint's tree file holds that the comparison reads. */
interface SavedScreen {
  elements: Array<FingerprintElement & { rect?: { y: number; height: number } }>;
  /** The screen's size in the unit of the elements' rects. */
  viewport?: { width: number; height: number };
}

const MAX_DETAILS = 30;
/** A pixel has changed when a channel differs by more than this, of 255. */
const PIXEL_TOLERANCE = 32;
/** The share of changed pixels a checkpoint may have and still pass: a text cursor is far below it, a line of text far above. */
const CHANGED_SHARE_LIMIT = 0.0002;
/** iOS: the status bar is not in the UI tree and the simulator's clock is the real time, so the tallest status bar is left out. */
const IOS_STATUS_BAR_POINTS = 62;

async function savedScreen(path: string): Promise<SavedScreen | undefined> {
  try {
    const saved = JSON.parse(await readFile(path, "utf8")) as { elements?: unknown; viewport?: SavedScreen["viewport"] };
    return Array.isArray(saved.elements) ? { elements: saved.elements as SavedScreen["elements"], ...(saved.viewport?.width ? { viewport: saved.viewport } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

/** Reads an earlier run's report and the trees of its checkpoints. A folder that holds no run fails with USAGE. */
export async function loadBaseline(folder: string): Promise<Baseline> {
  const dir = resolve(folder);
  let steps: StepReport[];
  try {
    steps = (JSON.parse(await readFile(join(dir, "report.json"), "utf8")) as { steps: StepReport[] }).steps;
    if (!Array.isArray(steps)) throw new Error("no steps");
  } catch {
    throw new TapdanceError("USAGE", `The baseline folder ${dir} has no report.json of a scenario run`, {
      hint: "Give the folder of an earlier run; `tapdance run <file> --out <folder>` writes a run to a folder you name.",
    });
  }
  const checkpoints: Baseline["checkpoints"] = new Map();
  for (const s of steps) {
    if (!s.checkpoint || !s.evidence?.tree) continue;
    // The report holds the paths of the machine that made it; the files are looked up in this folder.
    const tree = join(dir, basename(s.evidence.tree));
    const screen = await savedScreen(tree);
    checkpoints.set(s.checkpoint.name, { tree, ...(screen ? { screen } : {}), ...(s.evidence.screenshot ? { screenshot: join(dir, basename(s.evidence.screenshot)) } : {}) });
  }
  return { dir, checkpoints };
}

const quote = (s: string) => `"${s.length > 80 ? `${s.slice(0, 77)}...` : s}"`;

function describe(e: FingerprintElement): string {
  return `${e.role}${e.label ? ` ${quote(e.label)}` : e.value ? ` value ${quote(e.value)}` : ""}${e.identifier ? ` (id ${e.identifier})` : ""}`;
}

function describeChange(from: FingerprintElement, to: FingerprintElement): string {
  const parts: string[] = [];
  if ((from.label ?? "") !== (to.label ?? "")) parts.push(`label ${quote(from.label ?? "")} → ${quote(to.label ?? "")}`);
  if ((from.value ?? "") !== (to.value ?? "")) parts.push(`value ${quote(from.value ?? "")} → ${quote(to.value ?? "")}`);
  if ((from.identifier ?? "") !== (to.identifier ?? "")) parts.push(`id ${quote(from.identifier ?? "")} → ${quote(to.identifier ?? "")}`);
  if ((from.states ?? []).join(",") !== (to.states ?? []).join(",")) parts.push(`states [${(from.states ?? []).join(", ")}] → [${(to.states ?? []).join(", ")}]`);
  const who = from.identifier ? `${from.role} (id ${from.identifier})` : `${from.role}${from.label ? ` ${quote(from.label)}` : ""}`;
  return `${who}: ${parts.join(", ")}`;
}

/**
 * What differs between two saved trees, by the same fingerprint the "did the screen change" check
 * uses (role, label, value, id, states; the status bar left out). An element that is gone and one
 * that is new are one changed element when they share role and id, or role and label.
 */
export function diffTrees(baseline: FingerprintElement[], current: FingerprintElement[]): TreeDiff {
  const base = baseline.filter((e) => !isStatusBar(e));
  const now = current.filter((e) => !isStatusBar(e));
  const left = new Map<string, number>();
  for (const e of base) left.set(elementFingerprint(e), (left.get(elementFingerprint(e)) ?? 0) + 1);
  const added: FingerprintElement[] = [];
  for (const e of now) {
    const n = left.get(elementFingerprint(e)) ?? 0;
    if (n > 0) left.set(elementFingerprint(e), n - 1);
    else added.push(e);
  }
  const removed: FingerprintElement[] = [];
  for (const e of base) {
    const n = left.get(elementFingerprint(e)) ?? 0;
    if (n === 0) continue;
    left.set(elementFingerprint(e), n - 1);
    removed.push(e);
  }
  const changed: string[] = [];
  const pair = (same: (a: FingerprintElement, b: FingerprintElement) => boolean) => {
    for (let i = 0; i < removed.length; i += 1) {
      const j = added.findIndex((a) => same(removed[i]!, a));
      if (j < 0) continue;
      changed.push(describeChange(removed[i]!, added[j]!));
      removed.splice(i, 1);
      added.splice(j, 1);
      i -= 1;
    }
  };
  pair((a, b) => a.role === b.role && !!a.identifier && a.identifier === b.identifier);
  pair((a, b) => a.role === b.role && !!a.label && a.label === b.label);
  return { added: added.map(describe), removed: removed.map(describe), changed };
}

const plural = (n: number, word: string) => (n ? [`${n} ${word}`] : []);

/** How many rows of the screenshot the status bar takes: from the status-bar elements of the tree on Android, a fixed height on iOS. */
function statusBarRows(platform: Platform, screens: SavedScreen[], imageWidth: number): number {
  let rows = 0;
  for (const screen of screens) {
    // Rects and the viewport share a unit (points on iOS, pixels on Android); the picture is in pixels.
    const scale = screen.viewport ? imageWidth / screen.viewport.width : 1;
    const bottoms = screen.elements.filter((e) => isStatusBar(e) && e.rect).map((e) => e.rect!.y + e.rect!.height);
    const points = bottoms.length ? Math.max(...bottoms) : platform === "ios" ? IOS_STATUS_BAR_POINTS : 0;
    rows = Math.max(rows, Math.ceil(points * scale));
  }
  return rows;
}

const percent = (share: number) => `${(share * 100).toFixed(3)} %`;

/** The second half of a checkpoint's comparison, for trees that are the same: the two screenshots. */
async function comparePixels(
  name: string,
  platform: Platform,
  mine: { screen: SavedScreen; screenshot?: string; tree: string },
  theirs: { screen: SavedScreen; screenshot?: string },
  diffFile: string,
  changed: "fail" | "unsure",
): Promise<Criterion> {
  const unsure = (why: string, files: string[]): Criterion => ({ kind: "checkpoint", name, status: "unsure", reason: `The same UI tree as the baseline; ${why}, so the pixels were not compared`, files });
  if (!mine.screenshot || !theirs.screenshot) return unsure(`${theirs.screenshot ? "this run" : "the baseline"} has no screenshot of this checkpoint`, [mine.tree]);
  const files = [mine.screenshot, theirs.screenshot];
  let now;
  let before;
  try {
    before = decodePng(await readFile(theirs.screenshot));
    now = decodePng(await readFile(mine.screenshot));
  } catch (error) {
    return unsure(`a screenshot could not be read (${toTapdanceError(error).message})`, files);
  }
  if (now.width !== before.width || now.height !== before.height) {
    return unsure(`the screenshots have different sizes (${before.width} × ${before.height} and ${now.width} × ${now.height})`, files);
  }
  const skipTop = statusBarRows(platform, [mine.screen, theirs.screen], now.width);
  // Android's gesture bar at the bottom edge is not in the UI tree, and its handle changes shade with
  // what is behind it, from one run to the next. It is as tall as the plain status bar (24 dp), so
  // that many rows are left out at the bottom too.
  const skipBottom = platform === "android" ? skipTop : 0;
  const diff = diffPixels(before, now, { skipTop, skipBottom, tolerance: PIXEL_TOLERANCE });
  const share = diff.compared ? diff.changed / diff.compared : 0;
  const counted = `${diff.changed} of ${diff.compared}`;
  const left = skipTop ? `; the top ${skipTop} rows (the status bar)${skipBottom ? ` and the bottom ${skipBottom} rows (the gesture bar)` : ""} were not compared` : "";
  if (share <= CHANGED_SHARE_LIMIT) {
    const reason = `The same UI tree as the baseline, and the same screenshot: ${percent(share)} of the pixels differ (${counted}), limit ${percent(CHANGED_SHARE_LIMIT)}${left}`;
    return { kind: "checkpoint", name, status: "pass", reason, files: [mine.tree, mine.screenshot] };
  }
  await writeFile(diffFile, encodePng(diff.picture));
  return {
    kind: "checkpoint",
    name,
    status: changed,
    reason: `The UI tree is the same as the baseline but the screenshot differs: ${percent(share)} of the pixels (${counted}, limit ${percent(CHANGED_SHARE_LIMIT)}); the changed pixels are red in the last file${left}`,
    files: [...files, diffFile],
  };
}

/**
 * One criterion per checkpoint: this run's passed checkpoints against the baseline's of the same
 * name, then the baseline's checkpoints this run did not take. Different trees are written to
 * `step-NN-diff.json` in the run's folder; the same trees with different screenshots to
 * `step-NN-diff.png`. `changed` is what a checkpoint that differs is: a failure, or, for a baseline
 * that is an earlier state and not the expected result, undecided.
 */
export async function compareCheckpoints(baseline: Baseline, steps: StepReport[], dir: string, platform: Platform, changed: "fail" | "unsure" = "fail"): Promise<Criterion[]> {
  const criteria: Criterion[] = [];
  const taken = new Set<string>();
  for (const s of steps) {
    if (s.status !== "pass" || !s.checkpoint || !s.evidence?.tree) continue;
    const name = s.checkpoint.name;
    taken.add(name);
    const tree = s.evidence.tree;
    const theirs = baseline.checkpoints.get(name);
    if (!theirs) {
      criteria.push({ kind: "checkpoint", name, status: "unsure", reason: "The baseline has no checkpoint with this name, so there is nothing to compare with", files: [tree] });
      continue;
    }
    const mine = await savedScreen(tree);
    if (!theirs.screen || !mine) {
      criteria.push({ kind: "checkpoint", name, status: "unsure", reason: `The UI tree of ${theirs.screen ? "this run" : "the baseline"} could not be read`, files: [tree, theirs.tree] });
      continue;
    }
    const diff = diffTrees(theirs.screen.elements, mine.elements);
    const count = diff.changed.length + diff.added.length + diff.removed.length;
    const stem = join(dir, `step-${String(s.index).padStart(2, "0")}-diff`);
    if (count === 0) {
      criteria.push(
        await comparePixels(
          name,
          platform,
          { screen: mine, tree, ...(s.evidence.screenshot ? { screenshot: s.evidence.screenshot } : {}) },
          { screen: theirs.screen, ...(theirs.screenshot ? { screenshot: theirs.screenshot } : {}) },
          `${stem}.png`,
          changed,
        ),
      );
      continue;
    }
    const file = `${stem}.json`;
    await writeFile(file, `${JSON.stringify({ checkpoint: name, baseline: theirs.tree, ...diff }, null, 2)}\n`);
    criteria.push({
      kind: "checkpoint",
      name,
      status: changed,
      reason: `The UI tree differs from the baseline: ${[...plural(diff.changed.length, "changed"), ...plural(diff.added.length, "added"), ...plural(diff.removed.length, "removed")].join(", ")}`,
      details: [...diff.changed.map((d) => `changed: ${d}`), ...diff.added.map((d) => `added: ${d}`), ...diff.removed.map((d) => `removed: ${d}`)].slice(0, MAX_DETAILS),
      files: [tree, theirs.tree, file],
    });
  }
  for (const [name, theirs] of baseline.checkpoints) {
    if (!taken.has(name)) criteria.push({ kind: "checkpoint", name, status: "unsure", reason: "The baseline has this checkpoint and this run did not take it", files: [theirs.tree] });
  }
  return criteria;
}

/** The longer side of each picture on the pairs sheet, the space between them, and the most rows it holds. */
const PAIR_LONG_SIDE = 480;
const PAIR_GAP = 16;
const PAIR_ROWS = 12;
const PAIR_ORDER: Record<VerdictStatus, number> = { fail: 0, unsure: 1, pass: 2 };

/**
 * `proof-pairs.png` in the run's folder: one row per checkpoint both runs have a screenshot of, with
 * the baseline's screenshot (before), this run's (after) and, where the comparison wrote one, the
 * picture of the changed pixels. Failed checkpoints first, then undecided, then passed; at most 12
 * rows. Returns the file and the checkpoint names in the order of the rows, or nothing when no
 * checkpoint has both screenshots.
 */
export async function writePairsSheet(baseline: Baseline, steps: StepReport[], compared: Criterion[], dir: string): Promise<{ path: string; rows: string[] } | undefined> {
  const byName = new Map(compared.map((c) => [c.name, c]));
  const pairs = steps
    .flatMap((s) => {
      const criterion = s.checkpoint ? byName.get(s.checkpoint.name) : undefined;
      const before = s.checkpoint ? baseline.checkpoints.get(s.checkpoint.name)?.screenshot : undefined;
      const after = s.evidence?.screenshot;
      if (s.status !== "pass" || !criterion || !before || !after) return [];
      return [{ name: criterion.name, status: criterion.status, files: [before, after, criterion.files?.find((f) => f.endsWith("-diff.png"))] }];
    })
    .sort((a, b) => PAIR_ORDER[a.status] - PAIR_ORDER[b.status]);
  const rows: Array<Array<RgbaImage | undefined>> = [];
  const names: string[] = [];
  for (const pair of pairs) {
    if (rows.length === PAIR_ROWS) break;
    try {
      rows.push(await Promise.all(pair.files.map(async (f) => (f ? downscale(decodePng(await readFile(f)), PAIR_LONG_SIDE) : undefined))));
      names.push(pair.name);
    } catch {
      // A screenshot that cannot be read has no row; the checkpoint's line in the verdict says why.
    }
  }
  if (rows.length === 0) return undefined;
  const path = join(dir, "proof-pairs.png");
  await writeFile(path, encodePng(rowsSheet(rows, { gap: PAIR_GAP, background: [240, 240, 240] })));
  return { path, rows: names };
}

/** The run in one list. A check that is only reported (`info`) is not a criterion. */
export function buildVerdict(steps: StepReport[], checks: CheckResult[], checkpoints: Criterion[]): Verdict {
  const criteria: Criterion[] = [
    ...steps.map((s): Criterion => {
      const files = Object.values(s.evidence ?? {});
      return {
        kind: "step",
        name: `${s.index}. ${s.name}`,
        status: s.status === "skipped" ? "unsure" : s.status,
        reason: s.status === "pass" ? "Passed" : s.status === "skipped" ? "Not run: an earlier step failed" : `${s.error?.code}: ${s.error?.message}`,
        ...(files.length ? { files } : {}),
      };
    }),
    ...checks.flatMap((c): Criterion[] => (c.status === "info" ? [] : [{ kind: "check", name: c.id, status: c.status, reason: c.summary, ...(c.files?.length ? { files: c.files } : {}) }])),
    ...checkpoints,
  ];
  const status = criteria.some((c) => c.status === "fail") ? "fail" : criteria.some((c) => c.status === "unsure") ? "unsure" : "pass";
  return { status, criteria };
}
