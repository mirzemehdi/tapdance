import { readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { TapdanceError } from "@tapdance/core";
import type { CheckResult } from "./checks.js";
import type { StepReport } from "./scenario.js";
import { elementFingerprint, isStatusBar, type FingerprintElement } from "./tapdance.js";

/**
 * The verdict of a scenario run, and the comparison with an earlier run (the baseline). The verdict is
 * one line per criterion: each step, each check, and with a baseline each checkpoint. A checkpoint is
 * compared by the UI tree both runs saved under the same checkpoint name: what the elements are and
 * say, not where they sit and not in which order. Pixels are not compared here.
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
  /** `elements` is undefined when the tree file could not be read. */
  checkpoints: Map<string, { tree: string; elements?: FingerprintElement[] }>;
}

const MAX_DETAILS = 30;

async function treeElements(path: string): Promise<FingerprintElement[] | undefined> {
  try {
    const elements = (JSON.parse(await readFile(path, "utf8")) as { elements?: unknown }).elements;
    return Array.isArray(elements) ? (elements as FingerprintElement[]) : undefined;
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
    const elements = await treeElements(tree);
    checkpoints.set(s.checkpoint.name, { tree, ...(elements ? { elements } : {}) });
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

/**
 * One criterion per checkpoint: this run's passed checkpoints against the baseline's of the same
 * name, then the baseline's checkpoints this run did not take. A difference is written to
 * `step-NN-diff.json` in the run's folder.
 */
export async function compareCheckpoints(baseline: Baseline, steps: StepReport[], dir: string): Promise<Criterion[]> {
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
    const mine = await treeElements(tree);
    if (!theirs.elements || !mine) {
      criteria.push({ kind: "checkpoint", name, status: "unsure", reason: `The UI tree of ${theirs.elements ? "this run" : "the baseline"} could not be read`, files: [tree, theirs.tree] });
      continue;
    }
    const diff = diffTrees(theirs.elements, mine);
    const count = diff.changed.length + diff.added.length + diff.removed.length;
    if (count === 0) {
      criteria.push({ kind: "checkpoint", name, status: "pass", reason: "The same UI tree as the baseline", files: [tree] });
      continue;
    }
    const file = join(dir, `step-${String(s.index).padStart(2, "0")}-diff.json`);
    await writeFile(file, `${JSON.stringify({ checkpoint: name, baseline: theirs.tree, ...diff }, null, 2)}\n`);
    criteria.push({
      kind: "checkpoint",
      name,
      status: "fail",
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
