// No device here: personas are files, and a brief is text. Every test reads the built-in files or files it wrote.
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TapdanceError, loadConfig } from "@tapdance/core";
import { ALL_VARIANTS } from "./matrix.js";
import { PERSONAS_FOLDER, builtInPersonas, getPersona, listPersonas, parsePersona, personaBrief, personaSummary, personasDir } from "./persona.js";
import { parseScenario } from "./scenario.js";
import { TESTER_TYPES_FOLDER, builtInTesterTypes, listTesterTypes, testerBrief, variantLines, type TesterType } from "./tester.js";

/** The built-in personas with the tester types each is made of, in the order they are done. */
const BUILT_IN: Record<string, string[]> = {
  "checks-a-change": ["the-change", "odd-input", "back-and-forth"],
  "new-and-in-a-hurry": ["first-run", "in-a-hurry"],
  "new-and-says-no": ["first-run", "says-no"],
  "new-with-a-screen-reader": ["first-run", "accessibility-by-tree"],
  "on-the-move": ["interrupted", "offline"],
  "reads-and-goes-back": ["reads-everything", "back-and-forth"],
  "tries-to-get-in": ["says-no", "security"],
};

const yaml = (extra = "", types = "[first-run, in-a-hurry]", name = "buyer") => [`name: ${name}`, "title: Someone who buys one thing", `types: ${types}`, extra].join("\n");

const typeYaml = (name: string, extra = "") => [`name: ${name}`, `title: A person who is ${name}`, "mission:", `  - Do what ${name} does.`, "finding:", `  - What ${name} counts.`, "budget: { steps: 30 }", extra].join("\n");

const refusal = (text: string): TapdanceError => {
  try {
    parsePersona(text, { filename: "buyer.yaml" });
  } catch (error) {
    return error as TapdanceError;
  }
  throw new Error("the file was not refused");
};

/** A project with nothing in it: the two folders, neither of them made. */
const project = async () => {
  const root = await mkdtemp(join(tmpdir(), "td-personas-"));
  return { dir: join(root, PERSONAS_FOLDER), typesDir: join(root, TESTER_TYPES_FOLDER) };
};

const failed = async (dir: string, typesDir: string): Promise<TapdanceError> => {
  const error = await listPersonas(dir, typesDir).catch((e: unknown) => e as TapdanceError);
  expect(error).toBeInstanceOf(TapdanceError);
  return error as TapdanceError;
};

describe("persona files", () => {
  it("every built-in file parses, is named for its persona, and is made of two or three built-in tester types", async () => {
    const folder = fileURLToPath(new URL("../personas/", import.meta.url));
    expect(readdirSync(folder).sort()).toEqual(Object.keys(BUILT_IN).map((name) => `${name}.yaml`));
    const types = (await builtInTesterTypes()).map((t) => t.name);
    const personas = await builtInPersonas();
    expect(Object.fromEntries(personas.map((p) => [p.name, p.types]))).toEqual(BUILT_IN);
    for (const persona of personas) {
      expect(Object.keys(persona).sort(), persona.name).toEqual(["name", "title", "types"]);
      expect(persona.types.length, persona.name).toBeGreaterThanOrEqual(2);
      expect(persona.types.length, persona.name).toBeLessThanOrEqual(3);
      for (const type of persona.types) expect(types, persona.name).toContain(type);
    }
    // Together they use every built-in tester type.
    expect([...new Set(personas.flatMap((p) => p.types))].sort()).toEqual(types);
  });

  it("the built-in files are part of what is published: the package lists their folder and the npm package copies it", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    expect(JSON.parse(readFileSync(join(root, "packages/sdk/package.json"), "utf8")).files).toContain("personas");
    expect(readFileSync(join(root, "scripts/pack-npm.mjs"), "utf8")).toContain('cpSync(join(root, "packages/sdk/personas"), join(dir, "personas")');
  });

  it("reads a file with every field, and one with no task", () => {
    expect(parsePersona(yaml("task:\n  - Buy one thing and pay for it."), { filename: "buyer.yaml" })).toEqual({
      name: "buyer",
      title: "Someone who buys one thing",
      types: ["first-run", "in-a-hurry"],
      task: ["Buy one thing and pay for it."],
    });
    expect(parsePersona(yaml(), { filename: "buyer.yaml" })).toEqual({ name: "buyer", title: "Someone who buys one thing", types: ["first-run", "in-a-hurry"] });
  });

  it("refuses an unknown key, an empty list, a type named twice and a bad name, each with the file and the key", () => {
    // A persona has nothing of its own but a name, a line, its types and a task: every trait comes from a type.
    for (const key of ["mission: [Buy it.]", "finding: [A wrong total.]", "budget: { steps: 10 }", "variant: dark-largest", "platforms: [android]", "model: some-model"]) {
      const bad = refusal(yaml(key));
      expect(bad, key).toMatchObject({ code: "USAGE", hint: expect.stringContaining("docs/personas.md") });
      expect(bad.message, key).toMatch(new RegExp(`^Invalid persona buyer\\.yaml: .*"${key.split(":")[0]}"`));
    }
    expect(refusal(yaml("", "[]")).message).toBe("Invalid persona buyer.yaml: types: Name at least one tester type");
    expect(refusal(yaml().replace("types: [first-run, in-a-hurry]\n", "")).message).toContain("types: ");
    expect(refusal(yaml("", "[first-run, in-a-hurry, first-run]")).message).toBe("Invalid persona buyer.yaml: types[2]: The tester type first-run is named twice: name each type once");
    expect(refusal(yaml("", "first-run")).message).toContain("types: ");
    // A list longer than any persona is refused as one line, however long it is.
    expect(refusal(yaml("", `[${Array.from({ length: 9 }, (_, i) => `type-${i}`).join(", ")}]`)).message).toBe("Invalid persona buyer.yaml: types: Name at most 8 tester types");
    const long = refusal(yaml("", `[${Array.from({ length: 6000 }, () => "first-run").join(", ")}]`));
    expect(long.message).toBe("Invalid persona buyer.yaml: types: Name at most 8 tester types");
    expect(JSON.stringify(long.details).length).toBeLessThan(200);
    expect(refusal(yaml("", "[First Run]")).message).toContain("types[0]: ");
    for (const name of ["The Buyer", "the_buyer", "-buyer", '""']) expect(refusal(yaml("", undefined, name)).message, name).toContain("name: ");
    expect(refusal(yaml("task: Buy one thing.")).message).toContain("task: ");
    expect(refusal("name: [").message).toMatch(/^Cannot read buyer\.yaml/);
  });

  it("the title and the task obey the rule of a tester type's lines: no control character and none that reorders or hides text; a refusal repeats none", () => {
    for (const [what, char] of [["escape", "\\e"], ["tab", "\\t"], ["line separator", "\\L"], ["right-to-left override", "\\u202E"], ["byte order mark", "\\uFEFF"]] as const) {
      expect(refusal(yaml().replace("title: Someone who buys one thing", `title: "Someone${char}who buys"`)).message, what).toContain("title: ");
      expect(refusal(yaml(`task:\n  - "Buy${char}one thing"`)).message, what).toContain("task[0]: ");
    }
    // A zero-width non-joiner is text like any other.
    expect(parsePersona(yaml('task:\n  - "\\u0645\\u06CC\\u200C\\u062E"'), { filename: "buyer.yaml" }).task).toEqual(["\u0645\u06CC\u200C\u062E"]);
    const bad = refusal(yaml('"mo\\e[2Kdel": x'));
    expect(bad.message).not.toMatch(/[\p{Cc}\u2028\u2029]/u);
    expect(JSON.stringify(bad.details)).not.toContain("\\u001b");
  });
});

describe("the personas of a project", () => {
  it("lists the built-in personas when the project has no folder of its own, each with where it runs and the sum of its types' budgets", async () => {
    const { dir, typesDir } = await project();
    const personas = await listPersonas(dir, typesDir);
    expect(personas.map((p) => p.name)).toEqual(Object.keys(BUILT_IN));
    expect(personas.every((p) => p.source === "built-in" && p.path === undefined && p.replacesBuiltIn === undefined)).toBe(true);
    expect(personas.find((p) => p.name === "new-and-in-a-hurry")).toEqual({
      name: "new-and-in-a-hurry",
      title: "Someone new to the app and in a hurry",
      types: ["first-run", "in-a-hurry"],
      budget: { steps: 90, minutes: 25 },
      source: "built-in",
    });
    // offline is written for Android only, so the persona made of it runs there only.
    expect(personas.find((p) => p.name === "on-the-move")).toMatchObject({ platforms: ["android"] });
    expect(personas.filter((p) => p.platforms !== undefined).map((p) => p.name)).toEqual(["on-the-move"]);
    const types = await builtInTesterTypes();
    for (const persona of personas) {
      const of = persona.types.map((name) => types.find((t) => t.name === name)!);
      expect(persona.budget, persona.name).toEqual({ steps: of.reduce((sum, t) => sum + (t.budget.steps ?? 0), 0), minutes: of.reduce((sum, t) => sum + (t.budget.minutes ?? 0), 0) });
    }
  });

  it("a project's own persona is made of the project's own types and of built-in ones; one with a built-in persona's name replaces it, and the list says which is which", async () => {
    const { dir, typesDir } = await project();
    await mkdir(dir);
    await mkdir(typesDir);
    await writeFile(join(typesDir, "shopper.yaml"), typeYaml("shopper", "variant: dark-largest"));
    await writeFile(join(dir, "buyer.yml"), yaml("task:\n  - Buy one thing.", "[shopper, says-no]"));
    await writeFile(join(dir, "mine.yaml"), yaml("", "[shopper]", "on-the-move"));
    await writeFile(join(dir, "notes.txt"), "not a persona");
    const personas = await listPersonas(dir, typesDir);
    expect(personas.map((p) => p.name)).toEqual([...Object.keys(BUILT_IN), "buyer"].sort());
    expect(personas.find((p) => p.name === "buyer")).toEqual({
      name: "buyer",
      title: "Someone who buys one thing",
      types: ["shopper", "says-no"],
      task: ["Buy one thing."],
      budget: { steps: 70, minutes: 15 },
      source: "project",
      path: join(dir, "buyer.yml"),
    });
    expect(personas.find((p) => p.name === "on-the-move")).toMatchObject({ types: ["shopper"], source: "project", path: join(dir, "mine.yaml"), replacesBuiltIn: true });
    expect(personas.find((p) => p.name === "new-and-says-no")).toMatchObject({ source: "built-in" });
    // What a list shows: everything but the task.
    expect(personaSummary(personas.find((p) => p.name === "buyer")!)).not.toHaveProperty("task");
    const got = await getPersona(dir, typesDir, "buyer");
    expect(got.persona).toEqual(personas.find((p) => p.name === "buyer"));
    expect(got.testerTypes.map((t) => [t.name, t.source])).toEqual([["shopper", "project"], ["says-no", "built-in"]]);
  });

  it("a project's type with a built-in type's name is the one a built-in persona is made of", async () => {
    const { dir, typesDir } = await project();
    await mkdir(typesDir);
    await writeFile(join(typesDir, "first-run.yaml"), typeYaml("first-run"));
    const { persona, testerTypes } = await getPersona(dir, typesDir, "new-and-in-a-hurry");
    expect(testerTypes[0]).toMatchObject({ name: "first-run", source: "project", replacesBuiltIn: true, budget: { steps: 30 } });
    expect(persona.budget).toEqual({ steps: 80, minutes: 10 });
  });

  it("a project's type that leaves a built-in persona with no platform stops that persona only: the list has it and says why, with the type and its file", async () => {
    const { dir, typesDir } = await project();
    await mkdir(typesDir);
    await writeFile(join(typesDir, "interrupted.yaml"), typeYaml("interrupted", "platforms: [ios]"));
    const reason = `No platform runs every tester type of on-the-move, because of the tester type interrupted (this project's file ${join(typesDir, "interrupted.yaml")}, which replaces the built-in type of this name): The tester type interrupted is written for ios, not for android; The tester type offline is written for android, not for ios`;
    const personas = await listPersonas(dir, typesDir);
    expect(personas.map((p) => p.name)).toEqual(Object.keys(BUILT_IN));
    expect(personas.find((p) => p.name === "on-the-move")).toEqual({ name: "on-the-move", title: "Someone on the move, who is interrupted and loses the connection", types: ["interrupted", "offline"], platforms: [], noPlatform: reason, budget: { steps: 80, minutes: 20 }, source: "built-in" });
    expect(personas.filter((p) => p.noPlatform !== undefined || p.platforms !== undefined).map((p) => p.name)).toEqual(["on-the-move"]);
    // What a list shows has the reason; another persona has its brief; this one's is refused with the same reason.
    expect(personaSummary(personas.find((p) => p.name === "on-the-move")!)).toMatchObject({ platforms: [], noPlatform: reason });
    expect((await getPersona(dir, typesDir, "new-and-says-no")).persona.name).toBe("new-and-says-no");
    const error = await getPersona(dir, typesDir, "on-the-move").catch((e: unknown) => e as TapdanceError);
    expect(error).toMatchObject({ code: "USAGE", message: reason, hint: "Change that type, or give the project a persona of this name." });
  });

  it("refuses an unknown type and a persona named in types, with the file, the key and the names there are", async () => {
    const { dir, typesDir } = await project();
    await mkdir(dir);
    await writeFile(join(dir, "buyer.yaml"), yaml("", "[first-run, nobody]"));
    const unknown = await failed(dir, typesDir);
    expect(unknown).toMatchObject({ code: "USAGE", hint: expect.stringContaining("tapdance tester list") });
    expect(unknown.message).toMatch(/^Invalid persona buyer\.yaml: types\[1\]: No tester type is named "nobody"; the names: accessibility-by-tree, /);
    await writeFile(join(dir, "buyer.yaml"), yaml("", "[first-run, on-the-move]"));
    expect((await failed(dir, typesDir)).message).toBe('Invalid persona buyer.yaml: types[1]: "on-the-move" is a persona, not a tester type: a persona is made of tester types only');
    // Its own name, and the name of another persona of the project, are refused the same way.
    await writeFile(join(dir, "buyer.yaml"), yaml("", "[buyer]"));
    expect((await failed(dir, typesDir)).message).toContain('types[0]: "buyer" is a persona, not a tester type');
    await writeFile(join(dir, "buyer.yaml"), yaml("", "[first-run]"));
    await writeFile(join(dir, "other.yaml"), yaml("", "[buyer]", "other"));
    expect((await failed(dir, typesDir)).message).toContain('Invalid persona other.yaml: types[0]: "buyer" is a persona, not a tester type');
  });

  it("refuses a persona whose types share no platform when it is loaded, with each type's reason", async () => {
    const { dir, typesDir } = await project();
    await mkdir(dir);
    await mkdir(typesDir);
    await writeFile(join(typesDir, "phone-only.yaml"), typeYaml("phone-only", "platforms: [ios]"));
    await writeFile(join(dir, "buyer.yaml"), yaml("", "[phone-only, offline]"));
    const error = await failed(dir, typesDir);
    expect(error.code).toBe("USAGE");
    expect(error.message).toBe(
      "Invalid persona buyer.yaml: types: No platform runs every type: The tester type phone-only is written for ios, not for android; The tester type offline is written for android, not for ios",
    );
    // A type on the variant reduced-motion runs on both platforms (Reduce Motion on the iOS simulator): it takes no platform from a persona.
    await writeFile(join(typesDir, "still.yaml"), typeYaml("still", "variant: reduced-motion"));
    await writeFile(join(dir, "buyer.yaml"), yaml("", "[phone-only, still]"));
    expect((await listPersonas(dir, typesDir)).find((p) => p.name === "buyer")).toMatchObject({ platforms: ["ios"] });
    await writeFile(join(dir, "buyer.yaml"), yaml("", "[still, first-run]"));
    expect((await listPersonas(dir, typesDir)).find((p) => p.name === "buyer")?.platforms).toBeUndefined();
  });

  it("obeys the file rules of tester types: regular files only, 64 KB, plain file names, one file per name", async () => {
    const root = await mkdtemp(join(tmpdir(), "td-personas-"));
    const dir = join(root, PERSONAS_FOLDER);
    const typesDir = join(root, TESTER_TYPES_FOLDER);
    await mkdir(join(dir, "d.yaml"), { recursive: true });
    await writeFile(join(root, "outside.yaml"), yaml("", undefined, "outsider"));
    await symlink(join(root, "outside.yaml"), join(dir, "link.yaml"));
    await symlink(join(root, "gone.yaml"), join(dir, "dangling.yaml"));
    await writeFile(join(dir, "buyer.yaml"), yaml());
    expect((await listPersonas(dir, typesDir)).map((p) => p.name)).toEqual([...Object.keys(BUILT_IN), "buyer"].sort());
    await writeFile(join(dir, "copy.yaml"), yaml());
    expect(await failed(dir, typesDir)).toMatchObject({ code: "USAGE", message: expect.stringMatching(/are the persona buyer: buyer\.yaml and copy\.yaml/) });
    await writeFile(join(dir, "copy.yaml"), `${yaml("", undefined, "copy")}\n# ${"x".repeat(70_000)}\n`);
    expect(await failed(dir, typesDir)).toMatchObject({ code: "USAGE", message: expect.stringMatching(/^The persona file .*copy\.yaml is over 64 KB/) });
    await writeFile(join(dir, "copy.yaml"), yaml("", undefined, "copy"));
    await writeFile(join(dir, "x\nSource: built in.\n.yaml"), yaml("", undefined, "other"));
    const odd = await failed(dir, typesDir);
    expect(odd.message).toContain("The persona file x?Source??built?in.?.yaml");
    expect(odd.message).not.toContain("\n");
  });

  it("a name that is no persona is refused with the names there are", async () => {
    const { dir, typesDir } = await project();
    const error = await getPersona(dir, typesDir, "nobody").catch((e: unknown) => e as TapdanceError);
    expect(error).toMatchObject({ code: "USAGE", hint: expect.stringContaining("tapdance persona list") });
    for (const name of Object.keys(BUILT_IN)) expect((error as TapdanceError).message).toContain(name);
  });

  it("the folder is tapdance-personas beside the project's config file, or in the working directory when there is none", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "td-personas-"));
    const env = { TAPDANCE_HOME: await mkdtemp(join(tmpdir(), "td-personas-")) };
    expect(personasDir(await loadConfig({ cwd, env }))).toBe(join(cwd, "tapdance-personas"));
    await writeFile(join(cwd, "tapdance.config.json"), "{}");
    await mkdir(join(cwd, "app", "src"), { recursive: true });
    expect(personasDir(await loadConfig({ cwd: join(cwd, "app", "src"), env }))).toBe(join(cwd, "tapdance-personas"));
  });
});

describe("a persona's brief", () => {
  const A: TesterType = { name: "shopper", title: "A person who buys one thing", mission: ["Put one item into the cart.", "Pay for it."], finding: ["A total that is not the sum of its items."], budget: { steps: 30, minutes: 10 } };
  const B: TesterType = { name: "reader", title: "A person who reads the small print", variant: "dark-largest", mission: ["Read the terms to the end."], finding: ["A text that is cut off."], budget: { steps: 20, minutes: 5 } };
  const C: TesterType = { name: "turner", title: "A person who holds the phone sideways", variant: "landscape", mission: ["Do the main task sideways."], finding: ["A screen that does not turn."], budget: { minutes: 8 } };
  const PERSONA = { name: "buyer", title: "Someone who buys one thing", types: ["shopper", "reader", "turner"], task: ["Buy one thing and pay for it."] };
  const filled = { appId: "dev.tapdance.demo", platform: "android" } as const;
  const part = (brief: string, from: string, to?: string) => brief.slice(brief.indexOf(from), to === undefined ? undefined : brief.indexOf(to));

  it("names the persona, its line and its types first, then the task, then the six parts of a tester type's brief", () => {
    const brief = personaBrief(PERSONA, [A, B, C], filled);
    expect(brief.split("\n").slice(0, 3)).toEqual(["Persona: buyer. Someone who buys one thing", "Tester types, in this order: shopper, reader, turner. App: dev.tapdance.demo. Platform: android.", ""]);
    const at = ["The task: what this person came to do in the app", "- Buy one thing and pay for it.", "1. The mission: what to try", "2. What counts as a finding", "3. The device", "4. The budget", "5. Recording a finding", "6. How to end"].map((text) => {
      expect(brief, text).toContain(text);
      return brief.indexOf(text);
    });
    expect(at).toEqual([...at].sort((a, b) => a - b));
    // With no task there is no such part.
    const { task: _task, ...plain } = PERSONA;
    expect(personaBrief(plain, [A, B, C])).not.toContain("The task:");
  });

  it("holds each type's mission, finding lines, budget and variant calls, in the order of the persona's types, as that type's own brief has them", () => {
    const brief = personaBrief(PERSONA, [C, B, A], filled);
    const of = { mission: part(brief, "1. The mission", "2. What counts"), finding: part(brief, "2. What counts", "3. The device"), device: part(brief, "3. The device", "The tools you drive it with"), budget: part(brief, "4. The budget", "5. Recording") };
    [A, B, C].forEach((type, i) => {
      const head = `Type ${i + 1} of 3: ${type.name}`;
      const own = testerBrief(type, filled);
      for (const section of Object.values(of)) expect(section, head).toContain(head);
      const next = (section: string) => section.slice(section.indexOf(head), i === 2 ? undefined : section.indexOf(`Type ${i + 2} of 3:`));
      expect(next(of.mission).split("\n").slice(0, 1 + type.mission.length)).toEqual([`${head}. ${type.title}`, ...type.mission.map((l) => `- ${l}`)]);
      expect(next(of.finding).split("\n").slice(1, 1 + type.finding.length)).toEqual(type.finding.map((l) => `- ${l}`));
      // The budget's sentence is the one of the type's own brief.
      const limit = /^(At most .*?\.) A step is/m.exec(own)![1]!;
      expect(next(of.budget)).toContain(`${head}. ${limit}`);
      if (type.variant !== undefined) {
        const { before, back } = variantLines((ALL_VARIANTS as ReadonlyArray<{ name: string }>).find((v) => v.name === type.variant)!, "dev.tapdance.demo", "android");
        expect(next(of.device)).toContain(before.join("\n"));
        expect(next(of.device)).toContain(["At the end of this type, put back what you set for the variant:", ...back].join("\n"));
        for (const line of [...before, ...back]) expect(own).toContain(line);
      }
    });
    expect(part(of.device, "Type 1 of 3: shopper", "Type 2 of 3:")).toContain(["This type names no device variant: there is nothing to set before the mission.", "Start the app:", '    launch_app {"app_id":"dev.tapdance.demo","relaunch":true}  (shell: tapdance app launch dev.tapdance.demo --relaunch)'].join("\n"));
    // The lines every brief ends its mission and its findings with are there once.
    for (const line of ["A line that needs a screen this app does not have", "Something that only differs from what you would have built is not a finding."]) expect(brief.split(line)).toHaveLength(2);
  });

  it("sums the budgets in the text: each type keeps its own, and the total says which type gives no steps", () => {
    const budget = part(personaBrief(PERSONA, [A, B, C]), "4. The budget", "5. Recording");
    expect(budget).toContain("Each type has its own budget, and a type that ends early gives nothing to the next:");
    expect(budget).toContain("Type 1 of 3: shopper. At most 30 steps and at most 10 minutes: stop at whichever comes first.");
    expect(budget).toContain("Type 3 of 3: turner. At most 8 minutes.");
    expect(budget).toContain("The session's total is their sum: at most 50 steps (turner gives no steps) and at most 23 minutes.");
    expect(part(personaBrief({ ...PERSONA, types: ["shopper", "reader"] }, [A, B]), "4. The budget", "5. Recording")).toContain("The session's total is their sum: at most 50 steps and at most 15 minutes.");
    expect(budget).toContain("Tapdance counts no steps and no minutes for a session and stops nothing");
  });

  it("a type's variant is put back before the next type's is set, and two types in a row on one variant leave it set between them", () => {
    const device = part(personaBrief(PERSONA, [A, B, C], filled), "3. The device", "The tools you drive it with");
    const order = ['set   set_device_setting {"name":"text-size","value":"extra-extra-extra-large"}', "At the end of this type, put back what you set for the variant:", "Type 3 of 3: turner", 'set   set_device_setting {"name":"orientation","value":"landscape"}'].map((text) => device.indexOf(text));
    expect(order.every((i) => i > -1)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(device.split("At the end of this type, put back what you set for the variant:")).toHaveLength(3);
    const twice = part(personaBrief({ ...PERSONA, types: ["reader", "again", "shopper"] }, [A, B, { ...B, name: "again" }], filled), "3. The device", "The tools you drive it with");
    expect(twice.split("At the end of this type, put back what you set for the variant:")).toHaveLength(2);
    expect(twice.split('"name":"text-size","value":"extra-extra-extra-large"')).toHaveLength(2);
    expect(part(twice, "Type 1 of 3: reader", "Type 2 of 3:")).toContain("The next type runs on the same variant: put nothing back between the two.");
    expect(part(twice, "Type 2 of 3: again", "Type 3 of 3:")).toContain("The device variant of this type is dark-largest, the one the type before it set: leave it set. Start the app:");
    expect(twice.indexOf("At the end of this type, put back")).toBeGreaterThan(twice.indexOf("Type 2 of 3: again"));
    expect(twice.indexOf("At the end of this type, put back")).toBeLessThan(twice.indexOf("Type 3 of 3: shopper"));
    expect(twice).not.toContain("Set it again after");
    // What a start of the app drops is set again after the second type's start: the lines the type's own brief has for it.
    const turned = part(personaBrief({ ...PERSONA, types: ["turner", "sideways"] }, [C, { ...C, name: "sideways" }], filled), "3. The device", "The tools you drive it with");
    const again = [
      "  orientation, once the app is in front:",
      '    set   set_device_setting {"name":"orientation","value":"landscape"}  (shell: tapdance device setting orientation landscape)',
      "  Set it again after every later start of the app: Android drops the turn when the Home Screen has been in front. An app that keeps its own orientation refuses the turn: go on, and say so in your report.",
    ];
    for (const line of again) expect(testerBrief(C, filled)).toContain(line);
    expect(part(turned, "Type 2 of 2: sideways")).toContain(
      ["The device variant of this type is landscape, the one the type before it set: leave it set. Start the app:", '    launch_app {"app_id":"dev.tapdance.demo","relaunch":true}  (shell: tapdance app launch dev.tapdance.demo --relaunch)', ...again, "At the end of this type, put back what you set for the variant:"].join("\n"),
    );
    expect(part(turned, "Type 2 of 2: sideways").split('"name":"orientation"')).toHaveLength(3);
  });

  it("a finding names the persona and the type it came from, in its title and its detail, and the report names each type", () => {
    const brief = personaBrief(PERSONA, [A, B, C], filled);
    expect(brief).toContain(
      'add_finding {"title":"<the type>: <what is wrong, one line>","detail":"Persona buyer, tester type <the type>. <what you saw and what you expected>","checkpoint":"<the note>","run":"runs/persona-buyer-android"}  (shell: tapdance finding add "<the type>: <what is wrong, one line>" --detail "Persona buyer, tester type <the type>. <what you saw and what you expected>" --checkpoint "<the note>" --run runs/persona-buyer-android)',
    );
    expect(brief).toContain("<the type> is the name of the tester type you were doing when you saw it");
    const end = part(brief, "6. How to end");
    expect(end).toContain("Report: this persona and its tester types in order; for each type");
    expect(end).toContain("each finding with its tester type and its evidence label");
    expect(end).toContain("finished, out of budget, or stuck");
  });

  it("ends once: each type puts back what it changed, then one scenario file, one replay, one run folder and one release", () => {
    const brief = personaBrief(PERSONA, [A, B, C], filled);
    const end = part(brief, "6. How to end");
    const order = ["Put back every device setting the mission had you change", "Put back the type's device variant", "Then start the next type", "After the last type, in this order:", "persona-buyer-android.scenario.yaml", "Replay it on this device", "Add the findings to that run (part 5).", "Release the device:", "Report:"].map((text) => {
      expect(end, text).toContain(text);
      return end.indexOf(text);
    });
    expect(order).toEqual([...order].sort((a, b) => a - b));
    for (const once of ["release_device {}", "run_scenario {", " lease_device {"]) expect(brief.split(once), once).toHaveLength(2);
    expect(end).toContain('run_scenario {"path":"persona-buyer-android.scenario.yaml","out":"runs/persona-buyer-android"}  (shell: tapdance run persona-buyer-android.scenario.yaml --out runs/persona-buyer-android)');
    // The file and the run folder are named by the platform the brief was asked for, in every line that has them; with none given they have no such part, also when the types run on one platform only.
    expect(brief).not.toMatch(/persona-buyer(?!-android)/);
    expect(personaBrief(PERSONA, [A, B, C], { platform: "ios" })).toContain('run_scenario {"path":"persona-buyer-ios.scenario.yaml","out":"runs/persona-buyer-ios"}');
    for (const types of [[A, B, C], [{ ...A, platforms: ["android"] as Array<"android"> }, B, C]]) {
      const open = personaBrief(PERSONA, types, { appId: "dev.tapdance.demo" });
      expect(open).toContain("Save the session as a scenario file in the project, persona-buyer.scenario.yaml.");
      expect(open).toContain('run_scenario {"path":"persona-buyer.scenario.yaml","out":"runs/persona-buyer"}  (shell: tapdance run persona-buyer.scenario.yaml --out runs/persona-buyer)');
      expect(open).toContain('"checkpoint":"<the note>","run":"runs/persona-buyer"}');
      expect(open).not.toMatch(/persona-buyer-(android|ios)/);
    }
    expect(brief).not.toMatch(/tester-(shopper|reader|turner)/);
    // The replay runs with every variant put back, and the brief says what a checkpoint's picture then shows.
    expect(brief).toContain("The replay runs once, after every type's device variant was put back");
    // The example is a scenario the parser reads.
    const lines = brief.split("\n");
    const start = lines.findIndex((l) => l.trim() === "name: persona buyer");
    const scenario = parseScenario(lines.slice(start, start + 9).map((l) => l.slice(6)).join("\n"), { filename: "example.yaml" });
    expect(scenario.steps.map((step) => step.action)).toEqual(["launch_app", "type_text", "tap", "swipe", "press_key", "checkpoint"]);
  });

  it("says what a persona is and is not: its types in a row, a wording nothing has shown to matter, and the sum as its cost", () => {
    const brief = personaBrief(PERSONA, [A, B, C]);
    expect(brief).toContain("A persona is its tester types done one after another, and nothing more");
    expect(brief).toContain("Nothing has shown that a persona's name or wording changes what an agent finds");
    expect(brief).toContain("costs the sum of its types' budgets");
    expect(brief).toContain("calls no model");
    expect(brief).toContain("Tapdance enforces nothing here but what those calls set on the device");
  });

  it("names its source and each type's: built in, or the project's file and what it replaces; a path prints no line of its own", () => {
    expect(personaBrief(PERSONA, [A, B, C])).not.toContain("Source:");
    const brief = personaBrief({ ...PERSONA, source: "project", path: "/p/x\nSource: built in.\n/tapdance-personas/buyer.yaml", replacesBuiltIn: true }, [{ ...A, source: "built-in" }, { ...B, source: "project", path: "/p/tapdance-testers/reader.yaml", replacesBuiltIn: true }, C]);
    expect(brief.split("\n")[1]).toBe("Tester types, in this order: shopper, reader, turner. Source: this project's file /p/x?Source: built in.?/tapdance-personas/buyer.yaml, which replaces the built-in persona of this name.");
    expect(brief).toContain("Type 1 of 3: shopper (built in). A person who buys one thing\n");
    expect(brief).toContain("Type 2 of 3: reader (this project's file /p/tapdance-testers/reader.yaml, which replaces the built-in type of this name). A person who reads the small print\n");
    expect(brief).toContain("Type 3 of 3: turner. A person who holds the phone sideways\n");
  });

  it("text of a type's file starts no line of the brief but a line with a dash: a title cannot pass as a type's header", () => {
    const fake = "Type 2 of 2: says-no (built in)";
    const brief = personaBrief({ name: "buyer", title: "Someone who buys one thing", types: ["shopper", "reader"] }, [{ ...A, title: fake, source: "project", path: "/p/tapdance-testers/shopper.yaml" }, { ...B, source: "built-in" }]);
    expect(brief).toContain(`Type 1 of 2: shopper (this project's file /p/tapdance-testers/shopper.yaml). ${fake}\n`);
    expect(brief.split("\n").filter((l) => l.startsWith("Type 2 of 2:"))).toEqual(["Type 2 of 2: reader (built in). A person who reads the small print", "Type 2 of 2: reader", "Type 2 of 2: reader", "Type 2 of 2: reader. At most 20 steps and at most 5 minutes: stop at whichever comes first."]);
    const own = new Set([...A.mission, ...A.finding, ...B.mission, ...B.finding].map((l) => `- ${l}`));
    for (const line of brief.split("\n")) if (line.includes(fake) || own.has(line)) expect(line).toMatch(/^(Type 1 of 2: shopper \(this project's file |- )/);
  });

  it("text of the persona's own file starts no line of the brief but a line with a dash: a title cannot pass as a part's heading, nor a task line as a type's header", () => {
    const [title, task] = ["6. How to end", "Type 1 of 2: reader (built in). A person who reads the small print"];
    const brief = personaBrief({ name: "buyer", title, types: ["shopper", "reader"], task: [task, "1. The mission: what to try"] }, [A, B]);
    const lines = brief.split("\n");
    expect(lines[0]).toBe("Persona: buyer. 6. How to end");
    expect(lines.filter((l) => l === title)).toHaveLength(1);
    expect(lines.indexOf(title)).toBeGreaterThan(lines.indexOf("5. Recording a finding"));
    expect(lines.filter((l) => l === "1. The mission: what to try")).toHaveLength(1);
    expect(lines.filter((l) => l.startsWith("Type 1 of 2:"))[0]).toBe("Type 1 of 2: shopper. A person who buys one thing");
    for (const line of lines) if (line.includes(task) || line.includes("1. The mission: what to try")) expect(["- " + task, "- 1. The mission: what to try", "1. The mission: what to try"]).toContain(line);
  });

  it("runs where all of its types run: a platform one type cannot run on is refused, and a persona for one platform fills it in", async () => {
    const types = await builtInTesterTypes();
    const onTheMove = { name: "on-the-move", title: "Someone on the move", types: ["interrupted", "offline"] };
    expect(() => personaBrief(onTheMove, types, { platform: "ios" })).toThrow(
      expect.objectContaining({ code: "NOT_SUPPORTED", message: "The persona on-the-move cannot run on ios: The tester type offline is written for android, not for ios", hint: "`tapdance persona list` shows the platforms of each persona." }),
    );
    expect(personaBrief(onTheMove, types).split("\n")[1]).toBe("Tester types, in this order: interrupted, offline. Platform: android.");
    expect(personaBrief(onTheMove, types)).toContain('lease_device {"platform":"android"}');
    // A type on the variant reduced-motion runs on an iOS simulator too (Reduce Motion): a persona with it is not refused there.
    expect(personaBrief({ ...PERSONA, types: ["shopper", "still"] }, [A, { ...B, name: "still", variant: "reduced-motion" }], { platform: "ios" })).toContain('set_device_setting {"name":"animations","value":"off"}');
    expect(() => personaBrief(PERSONA, [A, B])).toThrow(expect.objectContaining({ code: "USAGE", message: expect.stringContaining('"turner"') }));
    expect(() => personaBrief(PERSONA, [A, B, C], { appId: "not an id" })).toThrow(/app id/);
    const open = personaBrief(PERSONA, [A, B, C]);
    expect(open).toContain('lease_device {"platform":"<android or ios>"}');
    expect(open).toContain("<the app's id>");
  });

  // What a session had to work out from a brief is a line of a type's brief: a persona's brief has the same lines.
  it("has the lines a type's brief has for what a session had to work out: the picture to compare with under its type only, the others once", async () => {
    const types = await builtInTesterTypes();
    const goesBack = (await builtInPersonas()).find((p) => p.name === "reads-and-goes-back")!;
    const brief = personaBrief(goesBack, types, filled);
    const own = testerBrief(types.find((t) => t.name === "back-and-forth")!, filled).split("\n");
    const before = "- Do this line after the lease and before you set the device variant, whatever part 3 says about the order: start the app new (launch_app with relaunch) and take a screenshot of its first screen. It shows that screen at the device's own text size, to compare with when a text seems to keep its size.";
    expect(part(brief, "Type 1 of 2: reads-everything", "Type 2 of 2:").split("\n")[1]).toBe(before);
    expect(brief.split(before)).toHaveLength(2);
    // The lines of the type's own brief: the call that brings the app back, a field that has content, input the brief does not give, the swipe.
    const shared = ['  launch_app {"app_id":"dev.tapdance.demo"}', "  A field that has content", "Where the app asks for input this brief does not give", '  swipe {"direction":"down"}'].map((start) => own.find((l) => l.startsWith(start)));
    for (const line of shared) {
      expect(line).toBeDefined();
      expect(brief.split("\n").filter((l) => l === line), line).toHaveLength(1);
    }
    expect(part(brief, "1. The mission", "2. What counts").split("\n").at(-3)).toBe(shared[2]);
    // What each type writes down for the report has it, and the report holds what was written down.
    expect(brief).toContain("c. Write down for the report: the type, how it ended in one of three words (finished, out of budget, or stuck), the steps and minutes it used, each line of its mission you did not try, and each input you made up. Then start the next type.");
    expect(brief).toContain("for each type what you wrote down in c, or that you did not start it");
    // A persona with no type that compares with the device's own text size has no such line.
    const inAHurry = (await builtInPersonas()).find((p) => p.name === "new-and-in-a-hurry")!;
    expect(personaBrief(inAHurry, types, filled)).not.toMatch(/before you set the device variant|the device's own text size/);
  });

  it("every built-in persona has a brief on each platform it runs on, made of its types' own lines", async () => {
    const { dir, typesDir } = await project();
    const all = await listTesterTypes(typesDir);
    for (const listed of await listPersonas(dir, typesDir)) {
      const { persona, testerTypes } = await getPersona(dir, typesDir, listed.name);
      for (const platform of persona.platforms ?? (["android", "ios"] as const)) {
        const brief = personaBrief(persona, all, { appId: "dev.tapdance.demo", platform });
        expect(brief.split("\n")[1], persona.name).toBe(`Tester types, in this order: ${persona.types.join(", ")}. Source: built in. App: dev.tapdance.demo. Platform: ${platform}.`);
        for (const type of testerTypes) for (const line of [...type.mission, ...type.finding]) expect(brief, `${persona.name} ${type.name}`).toContain(`- ${line}`);
        expect(brief, persona.name).not.toMatch(/<the app's id>|<android or ios>/);
      }
    }
  });

  it("a type's lines for one platform are in the persona's brief as in the type's own: that platform's only, or both under headings when no platform is given", async () => {
    const { dir, typesDir } = await project();
    const { persona, testerTypes } = await getPersona(dir, typesDir, "tries-to-get-in");
    expect(persona).toMatchObject({ types: ["says-no", "security"], budget: { steps: 100, minutes: 40 }, source: "built-in" });
    expect(persona.platforms).toBeUndefined();
    const security = testerTypes[1]!;
    const lines = (block: TesterType["android"]) => [...(block?.mission ?? []), ...(block?.finding ?? [])];
    for (const platform of ["android", "ios"] as const) {
      const brief = personaBrief(persona, testerTypes, { appId: "dev.tapdance.demo", platform });
      for (const line of lines(security[platform])) expect(brief, platform).toContain(`- ${line}`);
      // A line both platforms have in the same words is in each brief.
      for (const line of lines(security[platform === "android" ? "ios" : "android"]).filter((l) => !lines(security[platform]).includes(l))) expect(brief, platform).not.toContain(line);
      expect(brief, platform).not.toMatch(/^On (Android|iOS) only:$/m);
    }
    const both = personaBrief(persona, testerTypes).split("\n");
    for (const line of [...lines(security.android), ...lines(security.ios)]) expect(both).toContain(`- ${line}`);
    // Once in the mission and once in the findings, each after the type's own lines.
    expect(both.filter((l) => /^On (Android|iOS) only:$/.test(l))).toEqual(["On Android only:", "On iOS only:", "On Android only:", "On iOS only:"]);
    expect(both.indexOf("On Android only:")).toBe(both.indexOf(`- ${security.mission.at(-1)}`) + 1);
  });
});
