import { existsSync, lstatSync, readlinkSync, realpathSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { TapdanceError, redactSecrets, toTapdanceError, type ErrorCode } from "@tapdance/core";
import { queued, reportIn, writeAgain, type AddFindingOptions } from "./add-finding.js";
import { FINDINGS_FILE, REPLAY_EXPECTATIONS, readFindings, replayName, replayOutcome, type Finding, type FindingReplay, type ReplayStatus } from "./findings.js";
import { StepSchema, describeStep, loadScenario, parseScenario, runScenario, stringifyScenario, type RunScenarioOptions, type Scenario, type ScenarioReport, type ScenarioStep } from "./scenario.js";
import type { Tapdance } from "./tapdance.js";

/**
 * A finding that proves itself by replay: the steps of the finding's run up to its checkpoint, then
 * one expectation that holds once the finding is fixed, as a scenario of its own. Replayed, it fails
 * at its last step while the bug is there and passes after the fix. The expectation is the caller's:
 * nothing here judges a screen. The steps come from the scenario file the run came from, and the
 * replay's scenario is written beside it: it has that file's typed text, which a run's folder never has.
 */

/** What a replay cannot say, in the words the command prints and the scenario file carries. */
export const REPLAY_LIMITS = [
  "A replay shows the steps and the expectation, not the cause.",
  "reproduced depends on the expectation that was written for the finding: a wrong expectation gives a false reproduced.",
  "Device settings and calls that are not scenario steps are not replayed: a finding seen only under such a setting may come out not-reproduced.",
  "The replay's steps are compared with the run's by type and name only: other changes to the scenario file (a device, an app, a typed text of the same length, a timeout) are not seen.",
];

export interface FindingReplayInput {
  /** The finding: its number in findings.json (1 is the first, as the proof page shows it), or its exact title. */
  finding: string;
  /** What the screen shows once the finding is fixed: one expect_visible, expect_not_visible or expect_app step, in a scenario file's shape. */
  expect: unknown;
  /** The scenario file the run came from; default: the one the run's report names. */
  scenario?: string;
  /** Where to write the scenario file, never inside the run's folder; default: <run folder>-finding-<number>-replay.scenario.yaml beside the run's scenario file. */
  out?: string;
}

export interface WriteFindingReplayOptions {
  /** Turns the scenario file the run's report names into the file to read, or refuses it; default: as named. */
  resolveScenario?: (file: string) => string;
}

export interface WrittenFindingReplay {
  finding: Finding;
  /** The finding's number in findings.json. */
  number: number;
  scenarioPath: string;
  /** How many of the run's steps the file has before the expectation. The file's content is not repeated here: it has typed text. */
  steps: number;
  /** The expectation the scenario ends with, as a step's name. */
  expectation: string;
  limits: string[];
  /** Where the file belongs, and what stands in the way of a replay that says something. */
  notes: string[];
}

export interface RecordFindingReplayInput {
  finding: string;
  /** The folder the replay's run wrote, inside the finding's run folder; absent when the replay could not start. */
  replay?: string;
  /** The scenario file the replay ran; default: the one the replay's report names. */
  scenario?: string;
  /** Why the replay could not start. */
  error?: TapdanceError;
}

export interface FindingReplayResult {
  /** The finding as the file holds it now, with its `replay`. */
  finding: Finding;
  number: number;
  status: ReplayStatus;
  scenarioPath?: string;
  /** The folder of the replay's own run; absent when it could not start. */
  replayDir?: string;
  replayProofPath?: string;
  /** Why the replay could not start. */
  error?: { code: ErrorCode; message: string; hint?: string };
  findingsPath: string;
  proofPath: string;
  proofMessagePath: string;
  limits: string[];
  /** What was said when the scenario file was written, and, as for a finding that is added, what the page written again is without. */
  notes?: string[];
}

export interface ReplayFindingOptions extends AddFindingOptions, WriteFindingReplayOptions {
  /** Passed to the replay's run. resolvePath gets an app path already resolved against the folder of the replay's scenario file. */
  run?: Pick<RunScenarioOptions, "onStep" | "resolvePath" | "machineWaitSeconds" | "leaseRetry">;
}

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/**
 * A path as the file system names it, so one file or folder reached by two spellings (another letter
 * case, a link) is one; a file that is not there yet, by the folder it would be in, and a link to a
 * file that is not there yet, by the file it would make.
 */
const real = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    try {
      if (lstatSync(path).isSymbolicLink()) return real(resolve(dirname(path), readlinkSync(path)));
    } catch {
      // Not there at all.
    }
    const parent = dirname(path);
    return parent === path ? path : join(real(parent), basename(path));
  }
};

/** The run in `dir`, its findings, and the one `selector` names: a number in the file, or an exact title. */
async function findingOf(dir: string, selector: string): Promise<{ report: ScenarioReport; findings: Finding[]; finding: Finding; number: number }> {
  const report = await reportIn(dir);
  const findings = await readFindings(dir);
  if (findings === undefined) {
    throw new TapdanceError("USAGE", `The run in ${dir} has no ${FINDINGS_FILE}, so it has no finding to replay`, { hint: "Add one with `tapdance finding add <title> --run <folder>`, at the checkpoint that shows it." });
  }
  const listed = findings.map((f, i) => `${i + 1}. ${oneLine(f.title)}`);
  const refuse = (what: string) =>
    new TapdanceError("USAGE", `${what}; the findings of ${join(dir, FINDINGS_FILE)}: ${listed.slice(0, 20).join("; ") || "none"}${listed.length > 20 ? ` (+${listed.length - 20} more)` : ""}`, {
      hint: "Name a finding by its number in the file (1 is the first; the proof page shows it), or by its exact title.",
    });
  const matches = /^\d+$/.test(selector) ? (findings[Number(selector) - 1] ? [Number(selector) - 1] : []) : findings.flatMap((f, i) => (f.title === selector ? [i] : []));
  if (matches.length > 1) throw refuse(`${matches.length} findings have the title "${selector}" (${matches.map((i) => i + 1).join(", ")}), so name one by its number`);
  const at = matches[0];
  if (at === undefined) throw refuse(/^\d+$/.test(selector) ? `The run has no finding ${selector}` : `The run has no finding with the title "${selector}"`);
  const finding = findings[at]!;
  if (!finding.checkpoint) {
    throw new TapdanceError("USAGE", `Finding ${at + 1} (${oneLine(finding.title)}) has no checkpoint, so there is no screen to replay the run up to`, {
      hint: "A finding is replayed up to the checkpoint it points at. A crash or fault lines have none; a claim has one when the run passed a checkpoint.",
    });
  }
  return { report, findings, finding, number: at + 1 };
}

/** The scenario the run in `dir` came from: the file its report names, or the one named, which has to fit the report step for step. */
async function ranScenario(dir: string, report: ScenarioReport, input: FindingReplayInput, options: WriteFindingReplayOptions): Promise<{ file: string; scenario: Scenario }> {
  const elsewhere = "Name the scenario file the run came from: `tapdance finding replay --scenario <file>`, or scenario for the MCP tool.";
  if (input.scenario === undefined && report.file === undefined) {
    throw new TapdanceError("USAGE", `The report of the run in ${dir} names no scenario file (the run got its scenario inline), so the run's steps cannot be written out`, { hint: elsewhere });
  }
  const file = input.scenario !== undefined ? resolve(input.scenario) : (options.resolveScenario ?? ((f) => f))(report.file!);
  if (!existsSync(file)) {
    throw new TapdanceError("USAGE", `The scenario file ${file} is not there${input.scenario === undefined ? ` (the file the run's report names)` : ""}, so the run's steps cannot be written out`, { hint: elsewhere });
  }
  const scenario = await loadScenario(file);
  // The scenario's own install is the report's first step. A report has its steps' names with secrets taken out.
  const own = scenario.app?.path ? 1 : 0;
  const names = scenario.steps.map((s) => redactSecrets(s.name ?? describeStep(s)));
  const differs = names.findIndex((name, i) => name !== report.steps[i + own]?.name || scenario.steps[i]!.action !== report.steps[i + own]?.action);
  const unfit =
    names.length + own !== report.steps.length
      ? `it has ${names.length + own} steps and the run had ${report.steps.length}`
      : differs >= 0
        ? `its step ${differs + 1 + own} is "${names[differs]}" and the run's step ${differs + 1 + own} was "${report.steps[differs + own]!.name}"`
        : undefined;
  if (unfit) {
    throw new TapdanceError("USAGE", `${file} is not the scenario of the run in ${dir} any more: ${unfit}`, {
      hint: "A replay takes the run's steps from the scenario file as the run ran it. Name a copy of the file as it was then with --scenario (scenario for the MCP tool), or run the scenario again and add the finding to that run.",
    });
  }
  return { file, scenario };
}

function expectationOf(value: unknown): ScenarioStep {
  const parsed = StepSchema.safeParse(value);
  const step = parsed.success ? parsed.data : undefined;
  if (!step || !REPLAY_EXPECTATIONS.includes(step.action)) {
    throw new TapdanceError("USAGE", `A replay ends with one expectation, a step of the type ${REPLAY_EXPECTATIONS.join(", ")}${parsed.success ? `, not ${parsed.data.action}` : `: ${parsed.error.issues[0]?.message ?? "invalid"}`}`, {
      hint: 'Say what the screen shows once the finding is fixed, for example { expect_visible: { text: "Total 21.00" } }.',
    });
  }
  // The expectation is the step that decides: it stops the replay when it fails, under its own name.
  return { action: step.action, args: step.args } as ScenarioStep;
}

/** Everything of the replay's scenario file, with nothing written. */
async function build(dir: string, input: FindingReplayInput, options: WriteFindingReplayOptions): Promise<WrittenFindingReplay & { text: string; scenario: Scenario }> {
  const { report, finding, number } = await findingOf(dir, input.finding);
  const { file, scenario: ran } = await ranScenario(dir, report, input, options);
  const checkpoint = finding.checkpoint!;
  const upTo = checkpoint.step - (ran.app?.path ? 1 : 0);
  if (ran.steps[upTo - 1]?.action !== "checkpoint") {
    throw new TapdanceError("USAGE", `Step ${checkpoint.step} of the run is not a checkpoint, so finding ${number} does not point at a checkpoint of this run`, { hint: `The finding's checkpoint.step in ${FINDINGS_FILE} is the index of a checkpoint step in report.json.` });
  }
  const expectation = expectationOf(input.expect);
  // Beside the scenario it is made from: it has that file's typed text, and its relative app path names the same build.
  const scenarioPath = input.out !== undefined ? resolve(input.out) : join(dirname(file), `${basename(dir)}-finding-${number}-replay.scenario.yaml`);
  if (![".yaml", ".yml"].includes(extname(scenarioPath).toLowerCase())) {
    throw new TapdanceError("USAGE", `The replay's scenario is written as YAML, so its file ends in .yaml or .yml, not as ${basename(scenarioPath)}`);
  }
  // The file itself, as the file system names it: a link or another letter case does not get it into the run's folder.
  const target = real(scenarioPath);
  if (target === real(file)) {
    throw new TapdanceError("USAGE", `The replay's scenario cannot be written to ${scenarioPath}: that is the scenario the run came from, which the replay's steps are taken from`, {
      hint: `Leave out the file's name to have it written beside ${basename(file)}, or name a file of its own.`,
    });
  }
  const to = real(dirname(scenarioPath));
  if (target.startsWith(real(dir) + sep)) {
    throw new TapdanceError("USAGE", `The replay's scenario cannot be written to ${scenarioPath}, inside the run's folder: it has the typed text of ${basename(file)}, passwords too, and a run's folder is shared whole`, {
      hint: `Leave out the file's name to have it written beside ${basename(file)}, or name a file where your scenarios live.`,
    });
  }
  // An app path that is relative to the original's folder still names that build from another folder.
  const from = real(dirname(file));
  const path = (p: string) => (isAbsolute(p) || from === to ? p : relative(to, resolve(from, p)));
  const scenario: Scenario = {
    name: replayName(finding),
    ...(ran.platform ? { platform: ran.platform } : {}),
    ...(ran.device ? { device: ran.device } : {}),
    ...(ran.app ? { app: { ...ran.app, ...(ran.app.path ? { path: path(ran.app.path) } : {}) } } : {}),
    steps: [...ran.steps.slice(0, upTo).map((s) => (s.action === "install_app" ? { ...s, args: { ...s.args, path: path(s.args.path) } } : s)), expectation],
  };
  const keep = `This file has the typed text of ${basename(file)}, passwords too: keep it where that file lives, not in a run's folder, which is shared whole.`;
  const failed = report.steps.slice(0, checkpoint.step).find((s) => s.status === "fail");
  const text = [
    `# Replay of finding ${number} of the run "${oneLine(report.scenario)}" (folder ${basename(dir)}, started ${report.startedAt}): ${oneLine(finding.title)}`,
    `# The steps of ${basename(file)} up to the checkpoint "${oneLine(checkpoint.name)}" (step ${checkpoint.step} of the run), then one expectation that holds once the finding is fixed.`,
    "# The last step fails: the finding is reproduced. Every step passes: it is not reproduced. An earlier step fails: it was not replayed.",
    ...REPLAY_LIMITS.map((limit) => `# ${limit}`),
    `# ${keep}`,
    stringifyScenario(scenario),
  ].join("\n");
  return {
    finding,
    number,
    scenarioPath,
    // As the file reads: what is run is what was written.
    scenario: parseScenario(text, { filename: scenarioPath }),
    steps: upTo,
    expectation: describeStep(expectation),
    limits: REPLAY_LIMITS,
    notes: [
      keep,
      ...(failed ? [`Step ${failed.index} of the run failed and the run went on: a replay in which that step fails again is not-replayed, so this finding can come out reproduced only once that step passes.`] : []),
    ],
    text,
  };
}

async function write(built: Awaited<ReturnType<typeof build>>): Promise<WrittenFindingReplay> {
  const { text, scenario: _scenario, ...written } = built;
  try {
    // Typed text is in the file as the scenario has it.
    await writeFile(written.scenarioPath, text, { mode: 0o600 });
  } catch (error) {
    throw new TapdanceError("USAGE", `Cannot write the scenario file ${written.scenarioPath}: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`);
  }
  return written;
}

/**
 * Writes the scenario that proves the finding `input.finding` of the run in `folder`: the device
 * and app of the run's scenario, its steps up to and including the finding's checkpoint, then
 * `input.expect`. Nothing is leased or run, and nothing is written into the run's folder.
 */
export async function writeFindingReplay(folder: string, input: FindingReplayInput, options: WriteFindingReplayOptions = {}): Promise<WrittenFindingReplay> {
  return write(await build(resolve(folder), input, options));
}

/**
 * Records on a finding of the run in `folder` what a replay of it showed, and writes the run's
 * proof.html and proof-message.txt again. `input.replay` is the folder the replay's run wrote, which
 * has to be inside the run's folder: the page links it by its name. The finding's evidence label and
 * the run's report and verdict stay as they are.
 */
export function recordFindingReplay(folder: string, input: RecordFindingReplayInput, options: AddFindingOptions = {}): Promise<FindingReplayResult> {
  const dir = resolve(folder);
  return queued(dir, () => record(dir, input, options));
}

async function record(dir: string, input: RecordFindingReplayInput, options: AddFindingOptions): Promise<FindingReplayResult> {
  const { report, findings, finding, number } = await findingOf(dir, input.finding);
  const replayDir = input.replay !== undefined ? resolve(input.replay) : undefined;
  let status: ReplayStatus = "not-replayed";
  let at = new Date().toISOString();
  let ran = input.scenario;
  if (replayDir !== undefined) {
    if (real(dirname(replayDir)) !== real(dir)) {
      throw new TapdanceError("USAGE", `The replay's folder ${replayDir} is not inside the run's folder ${dir}`, {
        hint: `Run the replay into a folder of the run's folder, as in \`tapdance run <the replay's scenario> --out ${join(dir, `replay-${number}`)}\`: the proof page links the replay by its folder's name.`,
      });
    }
    const replay = await reportIn(replayDir);
    const outcome = replayOutcome(report, finding, replay);
    if (outcome === undefined) {
      throw new TapdanceError("USAGE", `The run in ${replayDir} is not a replay of finding ${number}: it is not the scenario "${replayName(finding)}" with the run's steps up to the checkpoint "${oneLine(finding.checkpoint!.name)}" (step ${finding.checkpoint!.step}) and then one expectation`, {
        hint: "Write the replay's scenario with `tapdance finding replay`, run that file with its steps as they are, and name the folder of that run.",
      });
    }
    status = outcome;
    ran ??= replay.file;
    if (!Number.isNaN(Date.parse(replay.finishedAt))) at = new Date(Date.parse(replay.finishedAt)).toISOString();
  }
  // The scenario's name is text for the page: the file is not in the run's folder.
  const name = ran !== undefined ? basename(ran) : undefined;
  const replay: FindingReplay = {
    status,
    ...(name !== undefined && /^(?!\.{1,2}$)[^/\\:]{1,255}$/.test(name) ? { scenario: name } : {}),
    ...(replayDir !== undefined ? { run: basename(replayDir) } : {}),
    at,
  };
  const written = await writeAgain(dir, report, findings, findings.map((f, i) => (i === number - 1 ? { ...f, replay } : f)), options);
  return {
    finding: written.findings[number - 1]!,
    number,
    status,
    ...(ran !== undefined && existsSync(ran) ? { scenarioPath: resolve(ran) } : {}),
    ...(replayDir !== undefined ? { replayDir, replayProofPath: join(replayDir, "proof.html") } : {}),
    ...(input.error ? { error: { code: input.error.code, message: input.error.message, ...(input.error.hint ? { hint: input.error.hint } : {}) } } : {}),
    findingsPath: written.findingsPath,
    proofPath: report.proofPath,
    proofMessagePath: report.proofMessagePath,
    limits: REPLAY_LIMITS,
    ...(written.notes ? { notes: written.notes } : {}),
  };
}

/**
 * Writes the scenario that proves a finding, runs it on the session's device into the folder
 * replay-<number> of the run's folder, and records the outcome on the finding. A replay that could
 * not start is recorded as not-replayed, with the reason in `error`.
 */
export async function replayFinding(tapdance: Tapdance, folder: string, input: FindingReplayInput, options: ReplayFindingOptions = {}): Promise<FindingReplayResult> {
  const dir = resolve(folder);
  const built = await build(dir, input, options);
  const written = await write(built);
  const replayDir = join(dir, `replay-${written.number}`);
  const confine = options.run?.resolvePath;
  let error: TapdanceError | undefined;
  try {
    await runScenario(tapdance, built.scenario, {
      ...options.run,
      ...(confine ? { resolvePath: (p: string) => confine(resolve(dirname(written.scenarioPath), p)) } : {}),
      file: written.scenarioPath,
      artifactsDir: replayDir,
    });
  } catch (e) {
    error = toTapdanceError(e);
  }
  const recorded = await recordFindingReplay(dir, { finding: String(written.number), scenario: written.scenarioPath, ...(error ? { error } : { replay: replayDir }) }, options);
  return { ...recorded, notes: [...written.notes, ...(recorded.notes ?? [])] };
}
