import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import { z } from "zod";
import { TapdanceError, type Platform, type ResolvedConfig } from "@tapdance/core";
import { issuePath } from "./scenario.js";
import {
  ROWS,
  TesterTypeSchema,
  briefLines,
  budgetLimit,
  builtInFiles,
  line,
  lines,
  listTesterTypes,
  plain,
  sourceOf,
  testerBrief,
  typeLines,
  variantLines,
  withProjectFiles,
  type Listed,
  type ListedTesterType,
  type TesterBriefOptions,
  type TesterType,
} from "./tester.js";

/**
 * Personas: a name, one line that says who this is, and the tester types it is made of, with an
 * optional task. A persona has no mission, no finding, no budget, no variant and no platforms of its
 * own: each comes from one of its types, and its brief is put together from the lines of their briefs.
 * Tapdance lists the personas and prints a brief. It runs no tester and calls no model.
 */

// ------------------------------------------------------------------ the file

/** The folder of a project that holds its own personas, beside the project's config file. */
export const PERSONAS_FOLDER = "tapdance-personas";

const DOCS = "https://github.com/mirzemehdi/tapdance/blob/main/docs/personas.md";

/** A name as a tester type has it: a persona's own, and each type it names. */
const name = TesterTypeSchema.shape.name;

export const PersonaSchema = z
  .object({
    /** The id: what `tapdance persona show` takes. */
    name,
    /** Who this is, in one line. */
    title: line(120),
    /** The tester types it is made of, each once, in the order they are done: more than a persona has is a file that is none. */
    types: z.array(name).min(1, "Name at least one tester type").max(8, "Name at most 8 tester types"),
    /** What this person came to do in the app, a few plain lines. */
    task: lines.optional(),
  })
  .strict()
  .superRefine((p, ctx) => {
    p.types.forEach((type, i) => {
      if (p.types.indexOf(type) !== i) ctx.addIssue({ code: "custom", path: ["types", i], message: `The tester type ${type} is named twice: name each type once` });
    });
  });

export type Persona = z.output<typeof PersonaSchema>;

/** A persona as the list gives it: with where it comes from, and what follows from its types. */
export interface ListedPersona extends Persona, Listed {
  /** The one platform every type can be done on; left out when both platforms run them all, and empty beside `noPlatform`. */
  platforms?: Platform[];
  /** Why no platform runs every type: there for a built-in persona when a tester type of the project leaves it none. Its brief is refused with this. */
  noPlatform?: string;
  /** The sum of the types' budgets: the steps of the types that give steps, and the same for minutes. */
  budget: { steps?: number; minutes?: number };
}

const invalid = (source: string, issues: string[], hint = `See ${DOCS} for the fields of a persona file.`): TapdanceError =>
  new TapdanceError("USAGE", `Invalid persona ${source}: ${issues.slice(0, 5).join("; ")}${issues.length > 5 ? ` (+${issues.length - 5} more)` : ""}`, { hint, details: { issues } });

/** Parses the text of a persona file (YAML). Whether the types it names exist is checked when the personas are listed. */
export function parsePersona(source: string, options: { filename?: string } = {}): Persona {
  const label = options.filename ? basename(options.filename) : "persona";
  let value: unknown;
  try {
    value = parseYaml(source);
  } catch (error) {
    throw new TapdanceError("USAGE", `Cannot read ${label}: ${(error as Error).message.split("\n")[0]}`, { hint: "A persona file is YAML (.yaml or .yml)." });
  }
  const parsed = PersonaSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  // A key or a value of the file that a message repeats is repeated without its control characters.
  throw invalid(label, parsed.error.issues.map((i) => plain(i.path.length ? `${issuePath(i.path)}: ${i.message}` : i.message)));
}

// ------------------------------------------------------------------ built-in and project personas

/** The built-in files: beside `dist` in the package, beside `src` in a checkout. */
const BUILT_IN_DIR = fileURLToPath(new URL("../personas/", import.meta.url));

/** The personas shipped with Tapdance, by name, as their files have them. */
export async function builtInPersonas(): Promise<Persona[]> {
  return builtInFiles(BUILT_IN_DIR, "persona", parsePersona);
}

/** Where a project keeps its own personas: `tapdance-personas` in the project directory. */
export function personasDir(resolved: Pick<ResolvedConfig, "projectDir">): string {
  return join(resolved.projectDir, PERSONAS_FOLDER);
}

/**
 * The platforms every one of the types can be done on, and for each other platform why not. A type's
 * own brief decides: what it refuses for a platform, a persona made of it cannot do there.
 */
function runsOn(types: ReadonlyArray<TesterType>): { platforms: Platform[]; reasons: string[] } {
  const reasons: string[] = [];
  const platforms = (["android", "ios"] as const).filter((platform) =>
    types.every((type) => {
      try {
        testerBrief(type, { platform });
        return true;
      } catch (error) {
        if (!(error instanceof TapdanceError) || error.code !== "NOT_SUPPORTED") throw error;
        reasons.push(error.message);
        return false;
      }
    }),
  );
  return { platforms, reasons };
}

/** A persona of the list with its types: each name of `types` is a tester type, and one platform runs them all. */
function withTypes(persona: Persona & Listed, types: ReadonlyArray<ListedTesterType>, personas: ReadonlyArray<Persona>): { persona: ListedPersona; testerTypes: ListedTesterType[] } {
  const label = persona.path ? basename(persona.path) : `${persona.name} (built in)`;
  const testerTypes = persona.types.map((type, i) => {
    const found = types.find((t) => t.name === type);
    if (found) return found;
    if (personas.some((p) => p.name === type)) throw invalid(label, [`types[${i}]: "${type}" is a persona, not a tester type: a persona is made of tester types only`]);
    throw invalid(label, [`types[${i}]: No tester type is named "${type}"; the names: ${types.map((t) => t.name).join(", ")}`], "`tapdance tester list` shows each type with its title.");
  });
  const { platforms, reasons } = runsOn(testerTypes);
  if (platforms.length === 0 && persona.path) throw invalid(label, [`types: No platform runs every type: ${reasons.join("; ")}`]);
  // A built-in persona is left with no platform by a tester type of the project only: it stays in the list, which says so, and the other personas go on.
  const own = testerTypes.filter((t) => t.source === "project").map((t) => `the tester type ${t.name} (${sourceOf(t, "type")})`);
  const none = platforms.length === 0 ? { platforms, noPlatform: `No platform runs every tester type of ${persona.name}, because of ${own.join(" and ")}: ${reasons.join("; ")}` } : {};
  const sum = (unit: "steps" | "minutes") => {
    const given = testerTypes.flatMap((t) => t.budget[unit] ?? []);
    return given.length ? { [unit]: given.reduce((a, b) => a + b, 0) } : {};
  };
  const { source, path, replacesBuiltIn, ...file } = persona;
  return {
    persona: { ...file, ...(platforms.length === 1 ? { platforms } : {}), ...none, budget: { ...sum("steps"), ...sum("minutes") }, source, ...(path !== undefined ? { path } : {}), ...(replacesBuiltIn ? { replacesBuiltIn } : {}) },
    testerTypes,
  };
}

/** Every persona with its types: the built-in ones and the ones of the project's folder `dir`, made of the tester types of `typesDir`. */
async function load(dir: string, typesDir: string): Promise<Array<{ persona: ListedPersona; testerTypes: ListedTesterType[] }>> {
  const types = await listTesterTypes(typesDir);
  const personas = await withProjectFiles(await builtInPersonas(), dir, "persona", parsePersona);
  return personas.map((persona) => withTypes(persona, types, personas));
}

/**
 * The built-in personas and the ones of the project's folder `dir`, by name, listed by the rules of
 * tester types: a project's persona with the name of a built-in one is listed in its place, marked
 * `replacesBuiltIn`. `typesDir` is the project's folder of tester types: a persona is made of the
 * types that list has, so of a project's type where it replaces a built-in one. A persona that names
 * no tester type, names a persona, or whose types share no platform is refused; a built-in persona
 * that a project's type leaves with no platform is listed with `noPlatform`, and only its brief is refused.
 */
export async function listPersonas(dir: string, typesDir: string): Promise<ListedPersona[]> {
  return (await load(dir, typesDir)).map((p) => p.persona);
}

/** A listed persona without its task: what a list shows. */
export function personaSummary(persona: ListedPersona): Omit<ListedPersona, "task"> {
  const { task: _task, ...summary } = persona;
  return summary;
}

/** One persona by name, from the same list, with the tester types it is made of, in its order. */
export async function getPersona(dir: string, typesDir: string, name: string): Promise<{ persona: ListedPersona; testerTypes: ListedTesterType[] }> {
  const personas = await load(dir, typesDir);
  const found = personas.find((p) => p.persona.name === name);
  if (found?.persona.noPlatform !== undefined) throw new TapdanceError("USAGE", found.persona.noPlatform, { hint: "Change that type, or give the project a persona of this name." });
  if (found) return found;
  throw new TapdanceError("USAGE", `No persona is named "${name}"; the names: ${personas.map((p) => p.persona.name).join(", ")}`, { hint: "`tapdance persona list` shows each persona with its title and its tester types." });
}

// ------------------------------------------------------------------ the brief

/**
 * A persona as a brief: plain text an agent follows with no other document. It has the six parts of a
 * tester type's brief, and each is made of the lines of its types' briefs: every type's mission and
 * findings in the persona's order, the calls that set a type's device variant before that type and
 * put it back after it, each type's own budget and their sum, then one way to record a finding and
 * one ending for the whole session. `types` holds the tester types the persona names (others are not
 * read). A platform one of the types cannot be done on is refused with NOT_SUPPORTED.
 */
export function personaBrief(persona: Persona & Partial<Listed>, types: ReadonlyArray<TesterType & Partial<Listed>>, options: TesterBriefOptions = {}): string {
  const parts = persona.types.map((type) => {
    const found = types.find((t) => t.name === type);
    if (found) return found;
    throw new TapdanceError("USAGE", `The persona ${persona.name} is made of the tester type "${type}", which is not among the types given`);
  });
  const { platforms, reasons } = runsOn(parts);
  if (platforms.length === 0) throw new TapdanceError("USAGE", `The persona ${persona.name} has no platform that runs every type: ${reasons.join("; ")}`);
  const platform = options.platform ?? (platforms.length === 1 ? platforms[0] : undefined);
  // Each type's own brief decides what is refused: an app id that is none, a platform the type cannot be done on.
  for (const type of parts) {
    try {
      testerBrief(type, { ...options, ...(platform ? { platform } : {}) });
    } catch (error) {
      if (!(error instanceof TapdanceError) || error.code !== "NOT_SUPPORTED") throw error;
      throw new TapdanceError("NOT_SUPPORTED", `The persona ${persona.name} cannot run on ${platform}: ${error.message}`, { hint: "`tapdance persona list` shows the platforms of each persona." });
    }
  }
  const app = options.appId ?? "<the app's id>";
  // A platform the caller gave is in the names of the scenario file and the run folder, so that a session on each platform writes its own.
  const files = `persona-${persona.name}${options.platform ? `-${options.platform}` : ""}`;
  const say = briefLines({
    app,
    os: platform ?? "<android or ios>",
    platform,
    file: `${files}.scenario.yaml`,
    name: `persona ${persona.name}`,
    out: `runs/${files}`,
    title: "<the type>: <what is wrong, one line>",
    detail: `Persona ${persona.name}, tester type <the type>. <what you saw and what you expected>`,
  });
  const head = (i: number): string => `Type ${i + 1} of ${parts.length}: ${parts[i]!.name}`;
  const rows = parts.map((type) => (type.variant === undefined ? undefined : ROWS.find((v) => v.name === type.variant)));
  // A type's variant is set before it and put back after it; two types in a row on one variant leave it set between them.
  const device = parts.flatMap((_type, i) => {
    const row = rows[i];
    if (!row) return [head(i), say.noVariant, "Start the app:", say.launch];
    const { before, back } = variantLines(row, app, platform);
    // What a start of the app drops is set again after this one: the lines of the variant for it, without the read the type before did.
    const turn = before.indexOf("  orientation, once the app is in front:");
    const again = turn < 0 ? [] : before.slice(turn).filter((l) => !l.startsWith("    read"));
    return [
      head(i),
      ...(rows[i - 1]?.name === row.name ? [`The device variant of this type is ${row.name}, the one the type before it set: leave it set. Start the app:`, say.launch, ...again] : before),
      ...(rows[i + 1]?.name === row.name ? ["The next type runs on the same variant: put nothing back between the two."] : ["At the end of this type, put back what you set for the variant:", ...back]),
    ];
  });
  const total = (["steps", "minutes"] as const)
    .flatMap((unit) => {
      const given = parts.flatMap((type) => type.budget[unit] ?? []);
      if (given.length === 0) return [];
      const none = parts.filter((type) => type.budget[unit] === undefined).map((type) => type.name);
      const sum = given.reduce((a, b) => a + b, 0);
      return [`at most ${sum} ${sum === 1 ? unit.slice(0, -1) : unit}${none.length ? ` (${none.join(", ")} ${none.length === 1 ? "gives" : "give"} no ${unit})` : ""}`];
    })
    .join(" and ");
  const from = sourceOf(persona, "persona");
  const second = [`Tester types, in this order: ${persona.types.join(", ")}.`, from === undefined ? undefined : `Source: ${from}.`, options.appId ? `App: ${options.appId}.` : undefined, platform ? `Platform: ${platform}.` : undefined].filter((part) => part !== undefined);
  const end = [
    `${say.putBack} Do this at the end of every type, also when it ended out of budget or stuck.`,
    "Put back the type's device variant, when it set one and the next type does not run on the same (part 3).",
    "Write down for the report: the type, how it ended in one of three words (finished, out of budget, or stuck), the steps and minutes it used, each line of its mission you did not try, and each input you made up. Then start the next type.",
    `${say.save}\n   One file holds the steps of every type, in the order you did them.`,
    `Replay it on this device: ${say.replay}`,
    say.addFindings,
    say.release,
    "Report: this persona and its tester types in order; for each type what you wrote down in c, or that you did not start it; each finding with its tester type and its evidence label; the run's verdict with its proofPath; and each device setting you could not put back.",
  ].map((step, i) => `${"abcdefgh"[i]}. ${step}`);
  return [
    // The persona's title ends its first line, as a type's ends its header's: text of a file starts no line of a brief but one with a dash.
    `Persona: ${persona.name}. ${persona.title}`,
    second.join(" "),
    "",
    say.intro,
    "A persona is its tester types done one after another, and nothing more: everything this person does comes from one of the types below. You do them in one session, on one device, and end once: one scenario file, one replay, one run folder, one release. Nothing has shown that a persona's name or wording changes what an agent finds; what differs from one persona to another is its types. A long persona costs the sum of its types' budgets (part 4).",
    ...(persona.task ? ["", "The task: what this person came to do in the app", ...persona.task.map((l) => `- ${l}`), "Where a type's mission names the app's main task, it is this one. The task adds no mission line, no finding and no budget."] : []),
    "",
    "1. The mission: what to try",
    "Do the types in this order, and end one before you start the next (part 6). Each has its own mission, its own findings (part 2), its own device variant (part 3) and its own budget (part 4).",
    // A type's title ends its header's line: text of a file starts no line of a brief but one with a dash.
    ...parts.flatMap((type, i) => {
      const source = sourceOf(type, "type");
      return [`${head(i)}${source === undefined ? "" : ` (${source})`}. ${type.title}`, ...typeLines(type, "mission", platform)];
    }),
    say.notTried,
    say.input,
    "",
    "2. What counts as a finding",
    "A finding belongs to the type you were doing when you saw it, and counts by that type's lines.",
    ...parts.flatMap((type, i) => [head(i), ...typeLines(type, "finding", platform)]),
    say.noFinding,
    "",
    "3. The device",
    "Lease a device when this session holds none:",
    say.lease,
    say.install,
    "Each type starts with its device variant set and one start of the app. Its variant is put back before the next type starts, so the settings of two types' variants are never set at once. Where a type's lines tell you to stop and report stuck, that type ends there as stuck, and you go on with the next type (part 6).",
    ...device,
    ...say.tools,
    say.enforces,
    "",
    "4. The budget",
    "Each type has its own budget, and a type that ends early gives nothing to the next:",
    ...parts.map((type, i) => `${head(i)}. ${budgetLimit(type.budget)}`),
    `The session's total is their sum: ${total}.`,
    say.step,
    ...say.count,
    "",
    "5. Recording a finding",
    ...say.record,
    "- <the type> is the name of the tester type you were doing when you saw it: with it in the title, and the persona beside it in the detail, the run's findings say which type each one came from.",
    ...(rows.some((row) => row !== undefined) ? ["  The replay runs once, after every type's device variant was put back: the screenshot of a checkpoint from a type on a device variant shows the screen without that variant. Say so in that finding's detail."] : []),
    "",
    "6. How to end",
    `A type ends when its mission is done, when its budget is used up, or when ${say.stuck}. Then, however it ended:`,
    ...end.slice(0, 3),
    "After the last type, in this order:",
    ...end.slice(3),
  ].join("\n");
}
