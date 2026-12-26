import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { TapdanceError, redactObject, toTapdanceError, type DeviceOperationResult, type ErrorCode, type ScreenInspection, type UiElement } from "@tapdance/core";
import { parents } from "./audit.js";
import type { VerdictStatus } from "./baseline.js";
import { decodePng, downscale, encodePng } from "./image.js";
import { rowsSheet } from "./image-sheet.js";
import { renderMatrixHtml } from "./matrix-page.js";
import { runScenario, slug, type RunScenarioOptions, type Scenario, type ScenarioReport } from "./scenario.js";
import type { Tapdance } from "./tapdance.js";

/**
 * A screen matrix: one scenario run once per variant (appearance by text size) on one kept device,
 * with the last screen of each run side by side in `matrix.png` and `matrix.html`, the result in
 * `matrix.json`, and a note for each text that may be clipped at the largest size.
 */

export type MatrixAppearance = "light" | "dark";

/** The default text size on both platforms, and the largest of the standard range. */
const DEFAULT_TEXT_SIZE = "large";
const LARGEST_TEXT_SIZE = "extra-extra-extra-large";

/** The variants, in the order they run: the rows of the sheet are light and dark, its columns the default and the largest text size. */
export const MATRIX_VARIANTS = [
  { name: "light-default", appearance: "light", textSize: DEFAULT_TEXT_SIZE },
  { name: "light-largest", appearance: "light", textSize: LARGEST_TEXT_SIZE },
  { name: "dark-default", appearance: "dark", textSize: DEFAULT_TEXT_SIZE },
  { name: "dark-largest", appearance: "dark", textSize: LARGEST_TEXT_SIZE },
] as const satisfies ReadonlyArray<{ name: string; appearance: MatrixAppearance; textSize: string }>;

export interface MatrixVariant {
  name: string;
  appearance: MatrixAppearance;
  textSize: string;
  /** The status and the verdict of this variant's scenario run. */
  status: ScenarioReport["status"];
  verdictStatus: VerdictStatus;
  /** A normal run folder: report.json, proof.html and the rest. */
  runDir: string;
  /** The last screen of the run, taken by the matrix: matrix-screen.png and the full UI tree, matrix-tree.json. Absent when it could not be taken. */
  screenshot?: string;
  tree?: string;
}

/** A text that may be clipped. A note for a person to look at, never a failure. */
export interface MatrixFlag {
  label: string;
  identifier?: string;
  reason: string;
  /** The variants it was seen in. */
  variants: string[];
}

/** A setting as it was put back: `read` from the device before the first change, or `assumed` when it could not be read; `done` is false when the device refused the change. */
export interface MatrixRestoredSetting<T extends string = string> {
  value: T;
  source: "read" | "assumed";
  done: boolean;
}

export interface MatrixReport {
  scenario: string;
  file?: string;
  /** fail when a variant's run failed or the matrix stopped early (`error`); unsure when none failed and one is unsure; else pass. Flags never change it. */
  status: VerdictStatus;
  /** Why the matrix stopped before its last variant: a run that threw before its first step, also because it held another lease than the first run's (the device was lost). `variants` holds the ones finished before it. */
  error?: { code: ErrorCode; message: string; hint?: string; variant: string };
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  device: ScenarioReport["device"];
  /** The first run leased the device, and whether the matrix released a device at the end: that one, or one a later run leased after the first was lost. */
  leased: boolean;
  released: boolean;
  variants: MatrixVariant[];
  flags: MatrixFlag[];
  restored: { textSize: MatrixRestoredSetting; appearance: MatrixRestoredSetting<MatrixAppearance> };
  matrixDir: string;
  /** matrix.json, matrix.png and matrix.html in the matrix folder. */
  reportPath: string;
  sheetPath: string;
  pagePath: string;
}

export interface RunMatrixOptions extends Pick<RunScenarioOptions, "file" | "resolvePath" | "machineWaitSeconds" | "leaseRetry"> {
  /** The matrix folder; default `<session artifacts>/runs/<time>-<scenario name>-matrix`. Each variant's run is a folder inside it. */
  artifactsDir?: string;
  /** Keep a device the first run leased instead of releasing it at the end. */
  keepLease?: boolean;
  /** Called after each variant's run. */
  onVariant?: (variant: MatrixVariant) => void;
}

/** The longer side of each picture on the sheet and the space between them, as on a run's proof-pairs.png. */
const SHEET_LONG_SIDE = 480;
const SHEET_GAP = 16;

type Rect = NonNullable<UiElement["rect"]>;

/** A text of the app: the system's own (the status bar clock) keep their size and are not judged, as in the audit. */
const isText = (e: UiElement): boolean => e.role === "text" && Boolean(e.label) && !(e.identifier ?? "").startsWith("com.android.systemui:");

/** The one text of `elements` that is `e`: by identifier when `e` has one, else by label. Nothing when none or several match. */
function sameText(e: UiElement, elements: UiElement[]): UiElement | undefined {
  const found = elements.filter((o) => isText(o) && (e.identifier ? o.identifier === e.identifier : o.label === e.label));
  return found.length === 1 ? found[0] : undefined;
}

/** How far `r` reaches outside `p` on its worst side. */
const outside = (r: Rect, p: Rect): number => Math.max(p.x - r.x, p.y - r.y, r.x + r.width - (p.x + p.width), r.y + r.height - (p.y + p.height));

const sized = (r: Rect | undefined): r is Rect => r !== undefined && r.width > 0 && r.height > 0;

/** At the top or bottom of the screen the tree reports only the visible part of a text, so its height says nothing. A text as wide as the screen is still judged. */
const atEdge = (r: Rect, vp: ScreenInspection["viewport"]): boolean => vp !== undefined && vp.width > 0 && vp.height > 0 && (r.y <= 0 || r.y + r.height >= vp.height);

const REASON = { grow: "Its height did not grow at the largest text size: it may be cut off, or it does not follow the text size.", outside: "reaches outside its parent." };

/**
 * Texts that may be clipped, from the full UI trees of the variants' last screens. Two rules:
 * a text whose rectangle is no higher at the larger text size of the same appearance (matched by
 * identifier, else by a label that is unique on both screens), which is a text that is cut off or
 * one that does not follow the text size; and a text whose rectangle reaches outside its parent's by
 * more than 1 unit. One flag per identifier, else per label. Not flagged: the system's own texts, a
 * text with no rectangle or not found on the other screen, and by the first rule a rectangle with
 * no size or one that touches the screen's top or bottom at the larger size. Known false flags: a text
 * whose box has room and keeps its height (a minimum height, a row that fills its parent, a tab or
 * toolbar label). Known misses: a one-line text that ends in an ellipsis grows in height with the
 * font; a tree whose roles are class names (the fallback reader) has no `text` role; a text inside
 * a scrolling area that moved.
 */
export function clipFlags(variants: ReadonlyArray<{ name: string; appearance: MatrixAppearance; screen?: ScreenInspection }>): MatrixFlag[] {
  const found = new Map<string, { element: UiElement; rules: Set<keyof typeof REASON>; variants: Set<string> }>();
  const flag = (e: UiElement, rule: keyof typeof REASON, variant: string): void => {
    const key = e.identifier ? `id ${e.identifier}` : `label ${e.label}`;
    const entry = found.get(key) ?? { element: e, rules: new Set(), variants: new Set() };
    entry.rules.add(rule);
    entry.variants.add(variant);
    found.set(key, entry);
  };
  for (const appearance of new Set(variants.map((v) => v.appearance))) {
    const [small, large] = variants.filter((v) => v.appearance === appearance);
    if (!small?.screen || !large?.screen) continue;
    for (const e of small.screen.elements) {
      if (!isText(e) || !sized(e.rect) || sameText(e, small.screen.elements) !== e) continue;
      const other = sameText(e, large.screen.elements);
      if (sized(other?.rect) && !atEdge(other.rect, large.screen.viewport) && other.rect.height <= e.rect.height) flag(e, "grow", large.name);
    }
  }
  for (const v of variants) {
    const elements = v.screen?.elements ?? [];
    const parent = parents(elements);
    elements.forEach((e, i) => {
      const p = elements[parent[i]!]?.rect;
      if (isText(e) && e.rect && p && outside(e.rect, p) > 1) flag(e, "outside", v.name);
    });
  }
  return [...found.values()].map(({ element, rules, variants: seen }) => ({
    label: element.label!,
    ...(element.identifier ? { identifier: element.identifier } : {}),
    reason: rules.size === 2 ? `${REASON.grow} It also ${REASON.outside}` : rules.has("grow") ? REASON.grow : `It ${REASON.outside}`,
    variants: variants.filter((v) => seen.has(v.name)).map((v) => v.name),
  }));
}

/** The text size a read answers: agent-device's `category`, else its sentence "Text size is <category>". */
function readTextSize(r: DeviceOperationResult): string | undefined {
  const category = (r.data?.["result"] as { category?: unknown } | undefined)?.category;
  const said = typeof category === "string" ? category : /^Text size is (\S+)$/.exec(r.message)?.[1];
  return said !== undefined && /^[a-z]+(-[a-z]+)*$/.test(said) ? said : undefined;
}

/** Android only, best effort: what `cmd uimode night` says. A refusal, or an answer that is neither yes nor no (auto, custom), is "not known". */
async function readAppearance(tapdance: Tapdance): Promise<MatrixAppearance | undefined> {
  try {
    const r = await tapdance.device({ kind: "shell", command: "cmd uimode night" });
    const said = /Night mode:\s*(yes|no)\b/i.exec(String(r.data?.["stdout"] ?? ""))?.[1]?.toLowerCase();
    return said === "yes" ? "dark" : said === "no" ? "light" : undefined;
  } catch {
    return undefined;
  }
}

const setSetting = (tapdance: Tapdance, name: "appearance" | "text-size", value: string) => tapdance.device({ kind: "setting", change: { name, value } });

/** The last screen of a variant's run, taken while the device is still held: the screenshot and the full UI tree. Each part is best effort. */
async function captureLast(tapdance: Tapdance, dir: string, name: string): Promise<{ screenshot?: string; tree?: string; screen?: ScreenInspection }> {
  const last: { screenshot?: string; tree?: string; screen?: ScreenInspection } = {};
  try {
    last.screenshot = (await tapdance.screenshot(join(dir, "matrix-screen.png"), `screen matrix: ${name}`)).path;
  } catch {
    // The device may be gone (LEASE_LOST); the variant's own report says so.
  }
  try {
    const screen = await tapdance.inspect({ interactiveOnly: false });
    const path = join(dir, "matrix-tree.json");
    await writeFile(path, `${JSON.stringify(redactObject(screen), null, 2)}\n`);
    const record = await tapdance.current();
    await tapdance.artifacts.record({ kind: "inspection", path, sessionId: tapdance.sessionId, ...(record ? { leaseId: record.handle.leaseId } : {}), note: `full UI tree, screen matrix: ${name}` });
    last.tree = path;
    last.screen = screen;
  } catch {
    // As above.
  }
  return last;
}

/**
 * Runs the scenario once per variant on one kept device and writes the matrix folder: a run folder
 * per variant, `matrix.png`, `matrix.html` and `matrix.json`. Appearance and text size are set before
 * each run's first step and put back at the end, also when a run throws; then a device the first run
 * leased is released unless `keepLease`. A failed variant is a result. The first run throwing before
 * its first step (no device, a setting the device refuses) throws here too, after the settings are
 * put back. A later run that throws stops the matrix: the files are written from the variants
 * finished before it, with status fail and `error`. A later run that holds another lease than the
 * first (the device was lost) is stopped that way before its first setting, and nothing is put back
 * on a device that is not the first one; a device a later run leased is released like the first.
 */
export async function runMatrix(tapdance: Tapdance, scenario: Scenario, options: RunMatrixOptions = {}): Promise<MatrixReport> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const dir = resolve(options.artifactsDir ?? join(tapdance.artifacts.sessionDir(tapdance.sessionId), "runs", `${startedAt.replace(/[:.]/g, "-")}-${slug(scenario.name)}-matrix`));
  /**
   * `leaseId`, `leased`: the first run's lease, and whether that run leased it. `release`: a run leased a device, the first
   * or a later one in place of a lost device. `before`: what the device had before the first change.
   */
  const state: { leaseId?: string; leased: boolean; release: boolean; before?: { textSize?: string; appearance?: MatrixAppearance } } = { leased: false, release: false };
  const held = async (): Promise<string | undefined> => (await tapdance.current())?.handle.leaseId;
  const variants: MatrixVariant[] = [];
  const screens: Array<{ name: string; appearance: MatrixAppearance; screen?: ScreenInspection }> = [];
  let device: ScenarioReport["device"] | undefined;
  let restored: MatrixReport["restored"] | undefined;
  let released = false;
  let error: MatrixReport["error"];
  try {
    for (const v of MATRIX_VARIANTS) {
      const runDir = join(dir, v.name);
      let report: ScenarioReport;
      try {
        report = await runScenario(tapdance, scenario, {
          ...(options.file !== undefined ? { file: options.file } : {}),
          ...(options.resolvePath ? { resolvePath: options.resolvePath } : {}),
          ...(options.machineWaitSeconds !== undefined ? { machineWaitSeconds: options.machineWaitSeconds } : {}),
          ...(options.leaseRetry ? { leaseRetry: options.leaseRetry } : {}),
          artifactsDir: runDir,
          keepLease: true,
          beforeSteps: async (info) => {
            state.release ||= info.leased;
            const leaseId = await held();
            if (state.leaseId === undefined) {
              state.leaseId = leaseId;
              state.leased = info.leased;
            } else if (leaseId !== state.leaseId) {
              throw new TapdanceError("LEASE_LOST", `This run holds another lease (${leaseId}) than the first variant's (${state.leaseId}): the device was lost on the way`, { hint: "Run the matrix again: its screens are only comparable on one device." });
            }
            if (!state.before) {
              const textSize = await tapdance.device({ kind: "setting", change: { name: "text-size" } }).then(readTextSize, () => undefined);
              const appearance = (await tapdance.current())?.handle.platform === "android" ? await readAppearance(tapdance) : undefined;
              state.before = { ...(textSize ? { textSize } : {}), ...(appearance ? { appearance } : {}) };
            }
            await setSetting(tapdance, "appearance", v.appearance);
            await setSetting(tapdance, "text-size", v.textSize);
          },
        });
      } catch (e) {
        // The first run throws as a scenario run does; a later one ends the matrix with what it has.
        if (!device) throw e;
        const t = toTapdanceError(e);
        error = { code: t.code, message: t.message, ...(t.hint ? { hint: t.hint } : {}), variant: v.name };
        break;
      }
      device ??= report.device;
      const last = await captureLast(tapdance, runDir, v.name);
      const variant: MatrixVariant = {
        ...v,
        status: report.status,
        verdictStatus: report.verdict.status,
        runDir: report.evidenceDir,
        ...(last.screenshot ? { screenshot: last.screenshot } : {}),
        ...(last.tree ? { tree: last.tree } : {}),
      };
      variants.push(variant);
      screens.push({ name: v.name, appearance: v.appearance, ...(last.screen ? { screen: last.screen } : {}) });
      options.onVariant?.(variant);
    }
  } finally {
    // Best effort: a device that is gone, or that refuses, leaves `done` false and fails nothing. A device that is not the first run's is left alone.
    if (state.before) {
      const same = (await held().catch(() => undefined)) === state.leaseId;
      const put = async (name: "appearance" | "text-size", value: string) => same && (await setSetting(tapdance, name, value).then(() => true, () => false));
      const textSize = state.before.textSize ?? DEFAULT_TEXT_SIZE;
      const appearance = state.before.appearance ?? "light";
      restored = {
        textSize: { value: textSize, source: state.before.textSize ? "read" : "assumed", done: await put("text-size", textSize) },
        appearance: { value: appearance, source: state.before.appearance ? "read" : "assumed", done: await put("appearance", appearance) },
      };
    }
    if (state.release && !options.keepLease) released = (await tapdance.release().catch(() => ({ released: false }))).released;
  }

  const status: VerdictStatus = error || variants.some((v) => v.status === "fail") ? "fail" : variants.some((v) => v.verdictStatus === "unsure") ? "unsure" : "pass";
  const report: MatrixReport = redactObject({
    scenario: scenario.name,
    ...(options.file ? { file: resolve(options.file) } : {}),
    status,
    ...(error ? { error } : {}),
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    // The first run got to its first step, or this was not reached: it set both.
    device: device!,
    leased: state.leased,
    released,
    variants,
    flags: clipFlags(screens),
    restored: restored!,
    matrixDir: dir,
    reportPath: join(dir, "matrix.json"),
    sheetPath: join(dir, "matrix.png"),
    pagePath: join(dir, "matrix.html"),
  } satisfies MatrixReport);

  // Rows light and dark, columns the default and the largest text size; a screenshot that cannot be read leaves its place empty.
  const cells = await Promise.all(
    report.variants.map(async (v) => {
      try {
        return v.screenshot ? downscale(decodePng(await readFile(v.screenshot)), SHEET_LONG_SIDE) : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  await writeFile(report.sheetPath, encodePng(rowsSheet([cells.slice(0, 2), cells.slice(2)], { gap: SHEET_GAP, background: [240, 240, 240] })));
  await writeFile(report.pagePath, await renderMatrixHtml(report));
  await writeFile(report.reportPath, `${JSON.stringify(report, null, 2)}\n`);
  const base = { kind: "other" as const, sessionId: tapdance.sessionId, leaseId: report.device.leaseId };
  for (const [path, file] of [[report.reportPath, "matrix.json"], [report.sheetPath, "matrix.png"], [report.pagePath, "matrix.html"]] as const) {
    await tapdance.artifacts.record({ ...base, path, note: `screen matrix "${scenario.name}" ${report.status.toUpperCase()}: ${file}` });
  }
  return report;
}
