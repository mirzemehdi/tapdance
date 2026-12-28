import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { TapdanceError, redactObject, toTapdanceError, type CatalogEntry, type DeviceOperationResult, type ErrorCode, type Platform, type ScreenInspection, type UiElement } from "@tapdance/core";
import { minimumOsVersionOf, readApkManifest } from "@tapdance/provider-simlock";
import { parents } from "./audit.js";
import type { VerdictStatus } from "./baseline.js";
import { decodePng, downscale, encodePng } from "./image.js";
import { rowsSheet } from "./image-sheet.js";
import { renderMatrixHtml } from "./matrix-page.js";
import { runScenario, slug, type RunScenarioOptions, type Scenario, type ScenarioReport } from "./scenario.js";
import type { Tapdance } from "./tapdance.js";

/**
 * A screen matrix: one scenario run once per variant (appearance by text size, or a variant asked
 * for by name) on one kept device, with the last screen of each run side by side in `matrix.png` and
 * `matrix.html`, the result in `matrix.json`, and a note for each text that may be clipped at the
 * largest size.
 */

export type MatrixAppearance = "light" | "dark";

/** The default text size on both platforms, and the largest of the standard range. */
const DEFAULT_TEXT_SIZE = "large";
const LARGEST_TEXT_SIZE = "extra-extra-extra-large";

/** What a variant sets on the device. `orientation`, `animations`, `highContrast` and `language` are set by the variants named for them only. */
interface VariantSettings {
  name: string;
  appearance: MatrixAppearance;
  textSize: string;
  orientation?: "landscape";
  /** The device's `animations` setting: the animation scales on Android, Reduce Motion on the iOS simulator. */
  animations?: "off";
  /** The device's `high-contrast` setting: high contrast text on Android, Increase Contrast on the iOS simulator. */
  highContrast?: "on";
  /** The language the app runs in: Arabic for a right-to-left layout, German for long words. */
  language?: "ar" | "de";
  /** The variant runs on a device of its own, chosen by this rule from what the host offers. */
  ownDevice?: "small-screen" | "tablet" | "oldest-os";
}

/** The variants run when none are named, in the order they run: the rows of the sheet are light and dark, its columns the default and the largest text size. */
export const MATRIX_VARIANTS = [
  { name: "light-default", appearance: "light", textSize: DEFAULT_TEXT_SIZE },
  { name: "light-largest", appearance: "light", textSize: LARGEST_TEXT_SIZE },
  { name: "dark-default", appearance: "dark", textSize: DEFAULT_TEXT_SIZE },
  { name: "dark-largest", appearance: "dark", textSize: LARGEST_TEXT_SIZE },
] as const satisfies ReadonlyArray<VariantSettings>;

/** The variants run only when named: light at the default text size, with one more setting. */
const NAMED_VARIANTS = [
  { name: "landscape", appearance: "light", textSize: DEFAULT_TEXT_SIZE, orientation: "landscape" },
  { name: "reduced-motion", appearance: "light", textSize: DEFAULT_TEXT_SIZE, animations: "off" },
  { name: "right-to-left", appearance: "light", textSize: DEFAULT_TEXT_SIZE, language: "ar" },
  { name: "long-words", appearance: "light", textSize: DEFAULT_TEXT_SIZE, language: "de" },
  { name: "high-contrast", appearance: "light", textSize: DEFAULT_TEXT_SIZE, highContrast: "on" },
] as const satisfies ReadonlyArray<VariantSettings>;

/** The variants run only when named, each on a device of its own: light at the default text size, on a model or an OS version chosen from what the host offers. */
const DEVICE_VARIANTS = [
  { name: "small-screen", appearance: "light", textSize: DEFAULT_TEXT_SIZE, ownDevice: "small-screen" },
  { name: "tablet", appearance: "light", textSize: DEFAULT_TEXT_SIZE, ownDevice: "tablet" },
  { name: "oldest-os", appearance: "light", textSize: DEFAULT_TEXT_SIZE, ownDevice: "oldest-os" },
] as const satisfies ReadonlyArray<VariantSettings>;

export const ALL_VARIANTS: ReadonlyArray<VariantSettings> = [...MATRIX_VARIANTS, ...NAMED_VARIANTS, ...DEVICE_VARIANTS];

/** Every name `variants` takes. */
export const MATRIX_VARIANT_NAMES: readonly string[] = ALL_VARIANTS.map((v) => v.name);

/** The settings only some variants change, with the value assumed when the device's own cannot be read. The other variants of a matrix run with the device's own. */
export const EXTRA = { orientation: "portrait", animations: "on", highContrast: "off" } as const;
type Extra = keyof typeof EXTRA;

/** The language assumed on iOS when the device's own cannot be read. */
const ASSUMED_LANGUAGE = "en";
/** What `restored.language` holds on Android: the app's own language is cleared, so the app follows the system's again. What the app had before is not read. */
const SYSTEM_LANGUAGE = "system";
/** Android 13, the first with a language per app. */
const APP_LANGUAGE_API = 33;

/**
 * The model `small-screen` and `tablet` run on, by name: the first rule that a model of the host fits,
 * a name as it is or a pattern; when several models fit one rule, the one whose name sorts last.
 * The Android names are device definitions of the Android SDK, the iOS ones simulator device types.
 */
const MODEL_RULES: Record<"small-screen" | "tablet", Record<Platform, ReadonlyArray<string | RegExp>>> = {
  "small-screen": { android: ["Small Phone", "Nexus S", "Nexus One"], ios: [/^iPhone SE\b/, /^iPhone .*\bmini\b/] },
  tablet: { android: ["Pixel Tablet", "Medium Tablet", /tablet/i, "Nexus 10", "Nexus 9", "Pixel C"], ios: [/^iPad(?! mini)/, /^iPad/] },
};

/** What the lease of a variant with `ownDevice` asks for; a part that is absent is left to the host. */
export interface OwnDevice {
  model?: string;
  osVersion?: string;
}

const isVersion = (v: string): boolean => /^\d+(\.\d+)*$/.test(v);
/** Two OS versions as numbers, part by part: 9 is below 10, 18.5 below 18.10, and 17 is 17.0. */
function byVersion(a: string, b: string): number {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number)) as [number[], number[]];
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/**
 * The device a variant with `ownDevice` runs on, from the catalog a host answers (`tapdance devices`).
 * `small-screen` and `tablet`: a model by `MODEL_RULES`, with the OS version the scenario names; a
 * model the host says cannot start that version is passed over.
 * `oldest-os`: the scenario's model on the lowest OS version the host offers for it that is not below
 * `minOsVersion`, the lowest the app runs on when that is known. Device profiles of this machine are
 * not the host's. The scenario's model is found whatever its letter case. Refused: no model or
 * version fits (the error names what the host offers, or `notes`, what a host that lists nothing
 * says of itself), and a choice that is the scenario's own device.
 */
export function chooseOwnDevice(rule: NonNullable<VariantSettings["ownDevice"]>, device: { platform: Platform; device?: string; os_version?: string }, catalog: ReadonlyArray<CatalogEntry>, minOsVersion?: string, notes: ReadonlyArray<string> = []): OwnDevice {
  const entries = catalog.filter((e) => e.platform === device.platform && !(e.models.length > 0 && e.models.every((m) => m.startsWith("profile:"))));
  const told = !entries.some((e) => e.models.length > 0 || e.osVersions.length > 0) && notes.length ? `. ${notes.join(" ")}` : "";
  const same = (m: string) => device.device !== undefined && m.toLowerCase() === device.device.toLowerCase();
  const offered = (list: string[]) => (list.length ? `${list.slice(0, 25).join(", ")}${list.length > 25 ? ` and ${list.length - 25} more` : ""}` : "none");
  const [os, version] = device.platform === "ios" ? ["iOS", "iOS"] : ["Android", "Android API"];
  const hint = `Leave ${rule} out of the variants. \`tapdance devices\` lists what a host offers.`;
  // A major version alone fits its minor versions.
  const fits = (v: string, asked: string) => v === asked || v.startsWith(`${asked}.`);
  if (rule === "oldest-os") {
    const model = entries.flatMap((e) => e.models).find(same) ?? device.device;
    const listing = entries.filter((e) => model !== undefined && e.models.includes(model));
    const from = listing.length ? listing : entries;
    const versions = [...new Set(from.flatMap((e) => (model !== undefined ? e.modelOsVersions?.[model] : undefined) ?? e.osVersions))].filter(isVersion).sort(byVersion);
    const lowest = versions.find((v) => minOsVersion === undefined || byVersion(v, minOsVersion) >= 0);
    if (lowest === undefined) {
      const needs = `The variant ${rule} needs ${version === "iOS" ? "an iOS version" : "an Android API level"}`;
      const forModel = model ? ` for ${model}` : "";
      throw new TapdanceError("NOT_SUPPORTED", versions.length ? `${needs} the app runs on (${minOsVersion} or later)${forModel}, and the host offers only ${offered(versions)}` : `${needs} of the host${forModel}, and the host lists none${told}`, { hint });
    }
    // What the scenario's device gets: the version it names (the one version a major alone fits), else the only one its model starts, else the host's default when the model starts it.
    const usual = from.find((e) => e.defaultOsVersion)?.defaultOsVersion;
    const named = device.os_version;
    const got = named !== undefined ? versions.filter((v) => fits(v, named)) : [];
    const own = (got.length === 1 ? got[0] : named) ?? (versions.length === 1 ? versions[0] : usual !== undefined && isVersion(usual) && versions.some((v) => byVersion(v, usual) === 0) ? usual : undefined);
    if (own !== undefined && isVersion(own) && byVersion(own, lowest) === 0) {
      throw new TapdanceError("USAGE", `The variant ${rule} would run on the scenario's own device: ${version} ${lowest} is the oldest the host offers${model ? ` for ${model}` : ""}${minOsVersion !== undefined ? `, and the app runs on ${minOsVersion} or later` : ""}`, { hint: `Leave ${rule} out of the variants.` });
    }
    return { ...(model ? { model } : {}), osVersion: lowest };
  }
  const models = [...new Set(entries.flatMap((e) => e.models))];
  const pick = (among: string[]) => MODEL_RULES[rule][device.platform].map((r) => among.filter((m) => (typeof r === "string" ? m === r : r.test(m))).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1)).find((m) => m !== undefined);
  // A model the host says cannot start the version the scenario names is passed over. With no version named, a model that starts the host's default goes first.
  const pinned = device.os_version !== undefined && isVersion(device.os_version) ? device.os_version : undefined;
  const usual = device.os_version === undefined ? entries.find((e) => e.defaultOsVersion)?.defaultOsVersion : undefined;
  const starts = (asked: string) => (m: string) => entries.some((e) => e.models.includes(m) && (e.modelOsVersions?.[m]?.some((v) => fits(v, asked)) ?? true));
  const fit = pinned !== undefined ? pick(models.filter(starts(pinned))) : ((usual !== undefined ? pick(models.filter(starts(usual))) : undefined) ?? pick(models));
  if (fit === undefined) {
    const needs = `The variant ${rule} needs ${rule === "tablet" ? "a tablet" : "a small phone"}${pinned !== undefined && pick(models) !== undefined ? ` that starts ${version} ${pinned}` : ""}`;
    throw new TapdanceError("NOT_SUPPORTED", models.length ? `${needs}, and the host offers none: its ${os} models are ${offered(models)}` : `${needs}, and the host lists no ${os} model${told}`, { hint });
  }
  if (same(fit)) throw new TapdanceError("USAGE", `The variant ${rule} would run on the scenario's own device, ${fit}`, { hint: `Leave ${rule} out of the variants.` });
  return { model: fit, ...(device.os_version ? { osVersion: device.os_version } : {}) };
}

/** The lowest OS version the app the scenario installs runs on, read from its build file: an .apk's minSdkVersion, a simulator .app's MinimumOSVersion. Not known with no such file, or with one that cannot be read. */
async function lowestSupported(scenario: Scenario, resolvePath: (path: string) => string): Promise<string | undefined> {
  const path = scenario.app?.path ?? scenario.steps.flatMap((step) => (step.action === "install_app" ? [step.args.path] : []))[0];
  if (path === undefined) return undefined;
  try {
    const file = resolvePath(path);
    return scenario.device?.platform === "ios" ? await minimumOsVersionOf(file) : (await readApkManifest(file))?.minSdkVersion?.toString();
  } catch {
    return undefined;
  }
}

export interface MatrixVariant extends VariantSettings {
  /** The status and the verdict of this variant's scenario run. */
  status: ScenarioReport["status"];
  verdictStatus: VerdictStatus;
  /** A normal run folder: report.json, proof.html and the rest. */
  runDir: string;
  /** The last screen of the run, taken by the matrix: matrix-screen.png and the full UI tree, matrix-tree.json. Absent when it could not be taken. */
  screenshot?: string;
  tree?: string;
  /** What a person should know about this variant's screen, such as a landscape variant whose last screen stayed portrait. Never a failure. */
  note?: string;
  /**
   * A variant with `ownDevice`: the device it ran on, as its lease said it, and whether that lease was released after the run.
   * When it could not be leased (`leased` is false, `error` says why), what was asked for.
   */
  device?: OwnDevice & { leased: boolean; released: boolean };
  /** A variant with `ownDevice`: its device's text size and appearance as they were put back before it was released. Absent when they were not read. */
  restored?: Pick<MatrixReport["restored"], "textSize" | "appearance">;
  /** A variant with `ownDevice` that has no run: its device could not be leased, or the run threw before its first step. `status` and `verdictStatus` are then fail, and `runDir` may hold nothing. */
  error?: { code: ErrorCode; message: string; hint?: string };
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
  /** Why the matrix stopped before its last variant: a run on the scenario's device that threw before its first step, also because it held another lease than the first run's (the device was lost). `variants` holds the ones finished before it; no variant with `ownDevice` was run. */
  error?: { code: ErrorCode; message: string; hint?: string; variant: string };
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  /** A matrix that stopped early: the variants after `error.variant`, which were not run and are not in `variants`. */
  notRun?: string[];
  /** The scenario's device. A variant with `ownDevice` names its own. */
  device: ScenarioReport["device"];
  /** The first run leased the device, and whether the matrix released a device at the end: that one, or one a later run leased after the first was lost. */
  leased: boolean;
  released: boolean;
  /** In the order they ran: the variants on the scenario's device, then the ones with `ownDevice`. */
  variants: MatrixVariant[];
  flags: MatrixFlag[];
  /** Of the scenario's device. `orientation`, `animations`, `highContrast` and `language` are there when a variant changed them. `language` is the device's on iOS; on Android it is `system`, the app's own language cleared. */
  restored: { textSize: MatrixRestoredSetting; appearance: MatrixRestoredSetting<MatrixAppearance> } & Partial<Record<Extra | "language", MatrixRestoredSetting>>;
  matrixDir: string;
  /** matrix.json, matrix.png and matrix.html in the matrix folder. */
  reportPath: string;
  sheetPath: string;
  pagePath: string;
}

export interface RunMatrixOptions extends Pick<RunScenarioOptions, "file" | "resolvePath" | "machineWaitSeconds" | "leaseRetry"> {
  /** The matrix folder; default `<session artifacts>/runs/<time>-<scenario name>-matrix`. Each variant's run is a folder inside it. */
  artifactsDir?: string;
  /** Keep a device the first run leased instead of releasing it at the end. Refused with a variant that runs on a device of its own. */
  keepLease?: boolean;
  /** The variants to run, by name (`MATRIX_VARIANT_NAMES`), in this order; default `MATRIX_VARIANTS`. The ones that run on a device of their own (`small-screen`, `tablet`, `oldest-os`) run after the others. */
  variants?: string[];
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
 * a text whose rectangle is no higher at the largest text size than at the default one of the same
 * appearance, among the variants that set nothing else and ran on the scenario's device (matched by identifier, else by a label that
 * is unique on both screens), which is a text that is cut off or one that does not follow the text
 * size; and a text whose rectangle reaches outside its parent's by more than 1 unit. One flag per identifier, else per label. Not flagged: the system's own texts, a
 * text with no rectangle or not found on the other screen, and by the first rule a rectangle with
 * no size or one that touches the screen's top or bottom at the larger size. Known false flags: a text
 * whose box has room and keeps its height (a minimum height, a row that fills its parent, a tab or
 * toolbar label). Known misses: a one-line text that ends in an ellipsis grows in height with the
 * font; a tree whose roles are class names (the fallback reader) has no `text` role; a text inside
 * a scrolling area that moved.
 */
export function clipFlags(variants: ReadonlyArray<Pick<VariantSettings, "name" | "appearance" | "textSize" | Extra | "language" | "ownDevice"> & { screen?: ScreenInspection }>): MatrixFlag[] {
  const found = new Map<string, { element: UiElement; rules: Set<keyof typeof REASON>; variants: Set<string> }>();
  const flag = (e: UiElement, rule: keyof typeof REASON, variant: string): void => {
    const key = e.identifier ? `id ${e.identifier}` : `label ${e.label}`;
    const entry = found.get(key) ?? { element: e, rules: new Set(), variants: new Set() };
    entry.rules.add(rule);
    entry.variants.add(variant);
    found.set(key, entry);
  };
  for (const appearance of new Set(variants.map((v) => v.appearance))) {
    const plain = variants.filter((v) => v.appearance === appearance && !v.orientation && !v.animations && !v.highContrast && !v.language && !v.ownDevice);
    const small = plain.find((v) => v.textSize === DEFAULT_TEXT_SIZE);
    const large = plain.find((v) => v.textSize === LARGEST_TEXT_SIZE);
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

/** Best effort: the screen's shape, whether high contrast is on, and the animations: on Android the animator scale the emulator's shell prints (0 is off), on an iOS simulator what the setting reads (Reduce Motion on is off). A refusal or another answer is "not known"; a device that has no high-contrast setting refuses the variant. */
async function readExtra(tapdance: Tapdance, name: Extra): Promise<string | undefined> {
  try {
    if (name === "orientation") {
      const said = (await tapdance.device({ kind: "setting", change: { name } })).data?.["orientation"];
      return said === "portrait" || said === "landscape" ? said : undefined;
    }
    if (name === "highContrast") {
      const said = (await tapdance.device({ kind: "setting", change: { name: "high-contrast" } })).data?.["highContrast"];
      return said === "on" || said === "off" ? said : undefined;
    }
    if ((await tapdance.current())?.handle.platform === "ios") {
      const said = (await tapdance.device({ kind: "setting", change: { name } })).data?.["animations"];
      return said === "on" || said === "off" ? said : undefined;
    }
    const scale = Number.parseFloat(String((await tapdance.device({ kind: "shell", command: "settings get global animator_duration_scale" })).data?.["stdout"] ?? ""));
    return Number.isNaN(scale) ? undefined : scale === 0 ? "off" : "on";
  } catch (e) {
    if (name === "highContrast" && e instanceof TapdanceError && e.code === "NOT_SUPPORTED") {
      throw new TapdanceError("NOT_SUPPORTED", `The variant high-contrast needs a device with a high-contrast setting: ${e.message}`, { hint: "Leave high-contrast out of the variants on this device." });
    }
    return undefined;
  }
}

const setSetting = (tapdance: Tapdance, name: "appearance" | "text-size" | Extra | "language", value: string) => tapdance.device({ kind: "setting", change: { name: name === "highContrast" ? "high-contrast" : name, value } });

/** Turns the screen. An app that keeps its own orientation refuses the turn: the run goes on, and the variant's note says its last screen did not turn. */
const turn = (tapdance: Tapdance, value: string) =>
  setSetting(tapdance, "orientation", value).catch((e: unknown) => {
    if (!(e instanceof TapdanceError) || e.details?.["reason"] !== "app-keeps-orientation") throw e;
  });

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
 * per variant, `matrix.png`, `matrix.html` and `matrix.json`. `variants` names the variants; a name
 * that is none, a name given twice and an empty list are refused before a
 * device is leased. Appearance and text size are set before each run's first step and put back at
 * the end, also when a run throws; so are orientation, animations and high contrast when a variant changes them
 * (landscape after each `launch_app` step that passed, when the scenario has one),
 * and the other variants then run with what the device had before the first change. `high-contrast`
 * on a device that has no such setting is refused before a setting is changed. A variant that
 * sets a language (`right-to-left`, `long-words`) is refused before a device is leased when the
 * scenario has no `launch_app` step with `relaunch`, or on Android no `app.id` or no such step that
 * starts `app.id`, and on an Android below 13 before a setting is read or changed. On iOS the language is the device's: read first, set
 * before each run's first step, put back at the end. On Android it is the app's own: set before each
 * run's first step, or after each `install_app` step when the scenario installs its app, cleared for
 * the variants that name none and at the end. Then a device
 * the first run leased is released unless `keepLease`. A failed variant is a result. The first run throwing before
 * its first step (no device, a setting the device refuses) throws here too, after the settings are
 * put back. A later run that throws stops the matrix: the files are written from the variants
 * finished before it, with status fail and `error`. A later run that holds another lease than the
 * first (the device was lost) is stopped that way before its first setting, and nothing is put back
 * on a device that is not the first one; a device a later run leased is released like the first.
 *
 * A variant with a device of its own (`small-screen`, `tablet`, `oldest-os`) is its own lease. Its
 * device is chosen before anything is leased (`chooseOwnDevice`, from `tapdance.devices`), and the
 * matrix is refused there when the host offers none, with `keepLease`, with a device the session
 * already holds (it would have to be released), with a scenario that has no `device` block, and when
 * no variant runs on the scenario's device. These variants run after the others, once the scenario's
 * device is put back and released, in the order given: each leases its device, reads its text size
 * and appearance, sets light and the default text size, runs, puts both back and releases the
 * device. One that cannot be leased, or whose run throws before its first step, is a failed variant
 * with `error`, and the next one still runs. A matrix that stopped early runs none of them.
 */
export async function runMatrix(tapdance: Tapdance, scenario: Scenario, options: RunMatrixOptions = {}): Promise<MatrixReport> {
  const chosen: Array<VariantSettings | undefined> = options.variants ? options.variants.map((name) => ALL_VARIANTS.find((v) => v.name === name)) : [...MATRIX_VARIANTS];
  if (chosen.length === 0 || chosen.includes(undefined) || new Set(chosen).size !== chosen.length) {
    throw new TapdanceError("USAGE", `variants takes one or more of these names, each once: ${MATRIX_VARIANT_NAMES.join(", ")}`);
  }
  const variantsToRun = chosen as VariantSettings[];
  const own = variantsToRun.filter((v) => v.ownDevice);
  const extras = (Object.keys(EXTRA) as Extra[]).filter((name) => variantsToRun.some((v) => v[name]));
  // Android drops a landscape lock when the Home Screen shows, as it does while an app is installed or started again:
  // a scenario that starts its app is turned to landscape after each launch_app, another one before its first step.
  const launches = scenario.steps.some((step) => step.action === "launch_app");
  // A variant that sets a language: `platform` is the device's, known before a lease from the device the session holds or the one the scenario names.
  const language = variantsToRun.find((v) => v.language)?.name;
  const platform = language ? ((await tapdance.current())?.handle.platform ?? scenario.device?.platform) : undefined;
  const appId = scenario.app?.id;
  if (language && !scenario.steps.some((step) => step.action === "launch_app" && step.args.relaunch)) {
    throw new TapdanceError("USAGE", `The variant ${language} needs a scenario that starts its app again: an app takes a new language when it starts`, { hint: "Give the scenario's launch_app step relaunch: true." });
  }
  if (language && platform === "android" && !appId) {
    throw new TapdanceError("USAGE", `The variant ${language} needs app.id in the scenario on Android: the language is set for that one app`, { hint: "Add app: { id: <the app's package name> } to the scenario." });
  }
  if (language && platform === "android" && !scenario.steps.some((step) => step.action === "launch_app" && step.args.relaunch && step.args.app_id === appId)) {
    throw new TapdanceError("USAGE", `The variant ${language} needs the scenario to start ${appId} again, its app.id: on Android the language is set for that one app`, { hint: "Give the launch_app step with relaunch: true the same app_id as app.id." });
  }
  // Android keeps a language per app, and only for an installed one: a scenario that installs its app gets the language after each install.
  const installs = Boolean(scenario.app?.path) || scenario.steps.some((step) => step.action === "install_app");
  /** iOS: the device's language, which an app takes when it starts. Android: the app's own, cleared when there is no `value`. */
  const setLanguage = (value: string | undefined) =>
    platform === "ios" ? setSetting(tapdance, "language", value ?? ASSUMED_LANGUAGE) : tapdance.device({ kind: "app-locale", appId: appId!, ...(value ? { locale: value } : {}) });
  // A variant on a device of its own: which device is settled here, from what the host offers, before anything is leased.
  const ownDevices = new Map<string, OwnDevice>();
  if (own.length) {
    const names = own.map((v) => v.name).join(", ");
    const alone = `The variant ${own[0]!.name} runs on a device of its own, leased after the scenario's device is released`;
    if (options.keepLease) throw new TapdanceError("USAGE", `${alone}: the matrix cannot keep the scenario's device`, { hint: `Run it without keeping the lease, or leave ${names} out of the variants.` });
    const held = await tapdance.current();
    if (held) {
      throw new TapdanceError("LEASE_ALREADY_HELD", `${alone}, and this session already holds ${held.handle.model}: the matrix would have to release it`, { hint: `Release it first with \`tapdance device release\`, or leave ${names} out of the variants.` });
    }
    if (!scenario.device) throw new TapdanceError("USAGE", `${alone}: the scenario needs a device: block that says what to lease`, { hint: "Add a device: block (platform, device) to the scenario." });
    if (own.length === variantsToRun.length) {
      throw new TapdanceError("USAGE", `The variant ${own[0]!.name} is shown beside the scenario's device: name at least one variant that runs there`, { hint: "Add light-default to the variants." });
    }
    const { catalog, notes } = await tapdance.devices(scenario.device.platform);
    const baseDir = options.file ? dirname(resolve(options.file)) : process.cwd();
    const minOsVersion = own.some((v) => v.ownDevice === "oldest-os") ? await lowestSupported(scenario, options.resolvePath ?? ((p) => resolve(baseDir, p))) : undefined;
    for (const v of own) ownDevices.set(v.name, chooseOwnDevice(v.ownDevice!, scenario.device, catalog, minOsVersion, notes));
  }
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const dir = resolve(options.artifactsDir ?? join(tapdance.artifacts.sessionDir(tapdance.sessionId), "runs", `${startedAt.replace(/[:.]/g, "-")}-${slug(scenario.name)}-matrix`));
  /**
   * `leaseId`, `leased`: the first run's lease, and whether that run leased it. `release`: a run leased a device, the first
   * or a later one in place of a lost device. `before`: what the device had before the first change.
   */
  const state: { leaseId?: string; leased: boolean; release: boolean; before?: { textSize?: string; appearance?: MatrixAppearance; language?: string } & Partial<Record<Extra, string>> } = { leased: false, release: false };
  const held = async (): Promise<string | undefined> => (await tapdance.current())?.handle.leaseId;
  const variants: MatrixVariant[] = [];
  const screens: Array<VariantSettings & { screen?: ScreenInspection }> = [];
  let device: ScenarioReport["device"] | undefined;
  let restored: MatrixReport["restored"] | undefined;
  let released = false;
  let error: MatrixReport["error"];
  try {
    for (const v of variantsToRun.filter((each) => !each.ownDevice)) {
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
              const api = platform === "android" ? Number.parseInt((await tapdance.current())?.handle.osVersion ?? "", 10) : Number.NaN;
              if (api < APP_LANGUAGE_API) {
                throw new TapdanceError("NOT_SUPPORTED", `The variant ${language} needs Android 13 (API ${APP_LANGUAGE_API}) or later: this device runs API ${api}, which has no language per app`, { hint: `Run it on an emulator with API ${APP_LANGUAGE_API} or later, or leave the variant out.` });
              }
              const textSize = await tapdance.device({ kind: "setting", change: { name: "text-size" } }).then(readTextSize, () => undefined);
              const appearance = (await tapdance.current())?.handle.platform === "android" ? await readAppearance(tapdance) : undefined;
              // Kept from `state` until every read is done: a device that refuses high-contrast has had nothing changed, and nothing is put back on it.
              const before: NonNullable<(typeof state)["before"]> = { ...(textSize ? { textSize } : {}), ...(appearance ? { appearance } : {}) };
              for (const name of extras) {
                const value = await readExtra(tapdance, name);
                if (value) before[name] = value;
              }
              if (platform === "ios") {
                const said = await tapdance.device({ kind: "setting", change: { name: "language" } }).then((r) => r.data?.["language"], () => undefined);
                if (typeof said === "string") before.language = said;
              }
              state.before = before;
            }
            await setSetting(tapdance, "appearance", v.appearance);
            await setSetting(tapdance, "text-size", v.textSize);
            for (const name of extras) {
              const value = v[name] ?? state.before[name] ?? EXTRA[name];
              if (name === "orientation") {
                if (value !== "landscape" || !launches) await turn(tapdance, value);
              } else await setSetting(tapdance, name, value);
            }
            if (platform === "ios" || (platform && !installs)) await setLanguage(v.language ?? state.before.language);
          },
          afterStep: async (step) => {
            if (step.action === "launch_app" && extras.includes("orientation") && (v.orientation ?? state.before?.orientation ?? EXTRA.orientation) === "landscape") await turn(tapdance, "landscape");
            if (step.action === "install_app" && platform === "android") await setLanguage(v.language);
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
      const viewport = last.screen?.viewport;
      const wanted = extras.includes("orientation") ? (v.orientation ?? state.before?.orientation ?? EXTRA.orientation) : undefined;
      const shape = !viewport || !viewport.width || !viewport.height || viewport.width === viewport.height ? undefined : viewport.width > viewport.height ? "landscape" : "portrait";
      const variant: MatrixVariant = {
        ...v,
        status: report.status,
        verdictStatus: report.verdict.status,
        runDir: report.evidenceDir,
        ...(last.screenshot ? { screenshot: last.screenshot } : {}),
        ...(last.tree ? { tree: last.tree } : {}),
        ...(wanted && shape && shape !== wanted ? { note: `The last screen is ${shape}: the app did not turn.` } : {}),
      };
      variants.push(variant);
      screens.push({ ...v, ...(last.screen ? { screen: last.screen } : {}) });
      options.onVariant?.(variant);
    }
  } finally {
    // Best effort: a device that is gone, or that refuses, leaves `done` false and fails nothing. A device that is not the first run's is left alone.
    if (state.before) {
      const same = (await held().catch(() => undefined)) === state.leaseId;
      const put = async (name: "appearance" | "text-size" | Extra, value: string) => same && (await setSetting(tapdance, name, value).then(() => true, () => false));
      const textSize = state.before.textSize ?? DEFAULT_TEXT_SIZE;
      const appearance = state.before.appearance ?? "light";
      restored = {
        textSize: { value: textSize, source: state.before.textSize ? "read" : "assumed", done: await put("text-size", textSize) },
        appearance: { value: appearance, source: state.before.appearance ? "read" : "assumed", done: await put("appearance", appearance) },
      };
      for (const name of extras) {
        const value = state.before[name] ?? EXTRA[name];
        restored[name] = { value, source: state.before[name] ? "read" : "assumed", done: await put(name, value) };
      }
      if (platform) {
        const had = state.before.language;
        restored.language = { value: platform === "ios" ? (had ?? ASSUMED_LANGUAGE) : SYSTEM_LANGUAGE, source: had ? "read" : "assumed", done: same && (await setLanguage(had).then(() => true, () => false)) };
      }
    }
    if (state.release && !options.keepLease) released = (await tapdance.release().catch(() => ({ released: false }))).released;
  }

  // The variants on a device of their own, one lease each. A matrix that stopped early runs none.
  for (const v of error ? [] : own) {
    const asked = ownDevices.get(v.name)!;
    const runDir = join(dir, v.name);
    const mine: { leased: boolean; device?: OwnDevice; before?: { textSize?: string; appearance?: MatrixAppearance } } = { leased: false };
    const heldBefore = await held().catch(() => undefined);
    let variant: MatrixVariant;
    let screen: ScreenInspection | undefined;
    try {
      const report = await runScenario(tapdance, { ...scenario, device: { ...scenario.device!, ...(asked.model ? { device: asked.model } : {}), ...(asked.osVersion ? { os_version: asked.osVersion } : {}) } }, {
        ...(options.file !== undefined ? { file: options.file } : {}),
        ...(options.resolvePath ? { resolvePath: options.resolvePath } : {}),
        ...(options.machineWaitSeconds !== undefined ? { machineWaitSeconds: options.machineWaitSeconds } : {}),
        ...(options.leaseRetry ? { leaseRetry: options.leaseRetry } : {}),
        artifactsDir: runDir,
        keepLease: true,
        beforeSteps: async (info) => {
          // Said first: whatever throws from here on, a device this run leased is released below.
          mine.leased = info.leased;
          const handle = (await tapdance.current())?.handle;
          // An earlier device could not be released: nothing is changed on it.
          if (!info.leased) throw new TapdanceError("LEASE_ALREADY_HELD", `This session still holds ${handle?.model ?? "a device"}, so the device of the variant ${v.name} was not leased`, { hint: "Release it with `tapdance device release` and run the matrix again." });
          if (handle) mine.device = { model: handle.model, osVersion: handle.osVersion };
          const textSize = await tapdance.device({ kind: "setting", change: { name: "text-size" } }).then(readTextSize, () => undefined);
          const appearance = handle?.platform === "android" ? await readAppearance(tapdance) : undefined;
          mine.before = { ...(textSize ? { textSize } : {}), ...(appearance ? { appearance } : {}) };
          await setSetting(tapdance, "appearance", v.appearance);
          await setSetting(tapdance, "text-size", v.textSize);
        },
      });
      const last = await captureLast(tapdance, runDir, v.name);
      screen = last.screen;
      variant = { ...v, status: report.status, verdictStatus: report.verdict.status, runDir: report.evidenceDir, ...(last.screenshot ? { screenshot: last.screenshot } : {}), ...(last.tree ? { tree: last.tree } : {}) };
    } catch (e) {
      const t = toTapdanceError(e);
      variant = { ...v, status: "fail", verdictStatus: "fail", runDir, error: { code: t.code, message: t.message, ...(t.hint ? { hint: t.hint } : {}) } };
    }
    // A run that threw between its lease and its first step never said it leased: a lease the session did not hold before is this run's.
    if (!mine.leased) mine.leased = ![undefined, heldBefore].includes(await held().catch(() => undefined));
    // Best effort, as for the scenario's device: a device that is gone, or that refuses, leaves `done` false.
    if (mine.before) {
      const put = (name: "appearance" | "text-size", value: string) => setSetting(tapdance, name, value).then(() => true, () => false);
      const textSize = mine.before.textSize ?? DEFAULT_TEXT_SIZE;
      const appearance = mine.before.appearance ?? "light";
      variant.restored = {
        textSize: { value: textSize, source: mine.before.textSize ? "read" : "assumed", done: await put("text-size", textSize) },
        appearance: { value: appearance, source: mine.before.appearance ? "read" : "assumed", done: await put("appearance", appearance) },
      };
    }
    variant.device = { ...(mine.device ?? asked), leased: mine.leased, released: mine.leased && (await tapdance.release().catch(() => ({ released: false }))).released };
    variants.push(variant);
    screens.push({ ...v, ...(screen ? { screen } : {}) });
    options.onVariant?.(variant);
  }

  // A matrix that stopped early names what it did not run: the variants after that one on the scenario's device, then the ones on a device of their own.
  const onScenarioDevice = variantsToRun.filter((v) => !v.ownDevice);
  const stoppedAt = error?.variant;
  const notRun = stoppedAt !== undefined ? [...onScenarioDevice.slice(onScenarioDevice.findIndex((v) => v.name === stoppedAt) + 1), ...own].map((v) => v.name) : [];
  const status: VerdictStatus = error || variants.some((v) => v.status === "fail") ? "fail" : variants.some((v) => v.verdictStatus === "unsure") ? "unsure" : "pass";
  const report: MatrixReport = redactObject({
    scenario: scenario.name,
    ...(options.file ? { file: resolve(options.file) } : {}),
    status,
    ...(error ? { error } : {}),
    ...(notRun.length ? { notRun } : {}),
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

  // Two to a row, in the order they ran: with the default variants, rows light and dark, columns the default and the largest text size. A screenshot that cannot be read leaves its place empty.
  const cells = await Promise.all(
    report.variants.map(async (v) => {
      try {
        return v.screenshot ? downscale(decodePng(await readFile(v.screenshot)), SHEET_LONG_SIDE) : undefined;
      } catch {
        return undefined;
      }
    }),
  );
  // Then a row for each variant that ran on a device of its own.
  const shared = report.variants.filter((v) => !v.ownDevice).length;
  const rows = [...Array.from({ length: Math.ceil(shared / 2) }, (_, r) => cells.slice(2 * r, Math.min(2 * r + 2, shared))), ...cells.slice(shared).map((cell) => [cell])];
  await writeFile(report.sheetPath, encodePng(rowsSheet(rows, { gap: SHEET_GAP, background: [240, 240, 240] })));
  await writeFile(report.pagePath, await renderMatrixHtml(report));
  await writeFile(report.reportPath, `${JSON.stringify(report, null, 2)}\n`);
  const base = { kind: "other" as const, sessionId: tapdance.sessionId, leaseId: report.device.leaseId };
  for (const [path, file] of [[report.reportPath, "matrix.json"], [report.sheetPath, "matrix.png"], [report.pagePath, "matrix.html"]] as const) {
    await tapdance.artifacts.record({ ...base, path, note: `screen matrix "${scenario.name}" ${report.status.toUpperCase()}: ${file}` });
  }
  return report;
}
