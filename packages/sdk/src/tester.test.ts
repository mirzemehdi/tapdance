// No device here: tester types are files, and a brief is text. Every test reads the built-in files or files it wrote.
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TapdanceError, loadConfig } from "@tapdance/core";
import { ALL_VARIANTS, MATRIX_VARIANTS, MATRIX_VARIANT_NAMES } from "./matrix.js";
import { TESTER_TYPES_FOLDER, VARIANT_KEYS, builtInTesterTypes, getTesterType, listTesterTypes, parseTesterType, testerBrief, testerTypesDir, type TesterType } from "./tester.js";

const BUILT_IN = ["accessibility-by-tree", "back-and-forth", "first-run", "in-a-hurry", "interrupted", "odd-input", "offline", "reads-everything", "says-no", "the-change"];

const TYPE: TesterType = {
  name: "shopper",
  title: "A person who buys one thing",
  mission: ["Put one item into the cart.", "Pay for it."],
  finding: ["A total that is not the sum of its items."],
  budget: { steps: 30, minutes: 10 },
};

const yaml = (extra = "", name = "shopper") =>
  [`name: ${name}`, "title: A person who buys one thing", "mission:", "  - Put one item into the cart.", "finding:", "  - A total that is not the sum of its items.", "budget: { steps: 30 }", extra].join("\n");

const refusal = (text: string): TapdanceError => {
  try {
    parseTesterType(text, { filename: "shopper.yaml" });
  } catch (error) {
    return error as TapdanceError;
  }
  throw new Error("the file was not refused");
};

const emptyDir = () => mkdtemp(join(tmpdir(), "td-testers-"));

describe("tester type files", () => {
  it("every built-in file parses, is named for its type, and names a variant of the matrix table when it names one", async () => {
    const folder = fileURLToPath(new URL("../testers/", import.meta.url));
    expect(readdirSync(folder).sort()).toEqual(BUILT_IN.map((name) => `${name}.yaml`));
    const types = await builtInTesterTypes();
    expect(types.map((t) => t.name)).toEqual(BUILT_IN);
    for (const file of readdirSync(folder)) {
      const type = parseTesterType(readFileSync(join(folder, file), "utf8"), { filename: file });
      expect(`${type.name}.yaml`).toBe(file);
      if (type.variant !== undefined) expect(MATRIX_VARIANT_NAMES, file).toContain(type.variant);
      expect(type.mission.length, file).toBeGreaterThanOrEqual(3);
      expect(type.finding.length, file).toBeGreaterThanOrEqual(3);
    }
    // At least one built-in type runs on a device variant, so the table is used by what ships.
    expect(types.some((t) => t.variant !== undefined)).toBe(true);
  });

  it("the built-in files are part of what is published: the package lists their folder and the npm package copies it", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    expect(JSON.parse(readFileSync(join(root, "packages/sdk/package.json"), "utf8")).files).toContain("testers");
    expect(readFileSync(join(root, "scripts/pack-npm.mjs"), "utf8")).toContain('cpSync(join(root, "packages/sdk/testers"), join(dir, "testers")');
  });

  it("reads a file with every field", () => {
    expect(parseTesterType(yaml("variant: dark-largest\nplatforms: [android]"), { filename: "shopper.yaml" })).toEqual({
      name: "shopper",
      title: "A person who buys one thing",
      variant: "dark-largest",
      platforms: ["android"],
      mission: ["Put one item into the cart."],
      finding: ["A total that is not the sum of its items."],
      budget: { steps: 30 },
    });
  });

  it("refuses an unknown key, an unknown variant, a bad budget and a bad name, each with what is wrong", () => {
    const unknownKey = refusal(yaml("model: some-model"));
    expect(unknownKey).toMatchObject({ code: "USAGE", hint: expect.stringContaining("docs/tester-types.md") });
    expect(unknownKey.message).toMatch(/^Invalid tester type shopper\.yaml: .*"model"/);

    const unknownVariant = refusal(yaml("variant: upside-down"));
    expect(unknownVariant.message).toContain('variant: Unknown variant "upside-down"');
    for (const name of MATRIX_VARIANT_NAMES) expect(unknownVariant.message).toContain(name);

    for (const budget of ["{ steps: 0 }", "{ steps: 2.5 }", "{ minutes: -1 }", "{ steps: many }", "{}", "{ steps: 10, hours: 1 }"]) {
      const bad = refusal(yaml().replace("{ steps: 30 }", budget));
      expect(bad.code, budget).toBe("USAGE");
      expect(bad.message, budget).toContain("budget");
    }
    expect(refusal(yaml().replace("budget: { steps: 30 }", "")).message).toContain("budget");

    for (const name of ["First Run", "first_run", "-first", "first--run", '""']) {
      const bad = refusal(yaml("", name));
      expect(bad.message, name).toContain("name: ");
      expect(bad.message, name).toContain("lower case");
    }
    // A mission is a few plain lines: no text block, no empty list.
    expect(refusal(yaml().replace("mission:\n  - Put one item into the cart.", "mission: Put one item into the cart.")).message).toContain("mission");
    expect(refusal(yaml().replace("  - Put one item into the cart.", '  - "two\\nlines"')).message).toContain("mission[0]");
    expect(refusal(yaml("platforms: [windows]")).message).toContain("platforms[0]");
    expect(refusal("name: [").message).toMatch(/^Cannot read shopper\.yaml/);
  });
});

describe("the tester types of a project", () => {
  it("lists the built-in types when the project has no folder of its own", async () => {
    const dir = join(await emptyDir(), TESTER_TYPES_FOLDER);
    const types = await listTesterTypes(dir);
    expect(types.map((t) => t.name)).toEqual(BUILT_IN);
    expect(types.every((t) => t.source === "built-in" && t.path === undefined && t.replacesBuiltIn === undefined)).toBe(true);
  });

  it("a user type with the name of a built-in one replaces it, another one is added, and the list says which is which", async () => {
    const dir = join(await emptyDir(), TESTER_TYPES_FOLDER);
    await mkdir(dir);
    await writeFile(join(dir, "mine.yaml"), yaml("", "first-run"));
    await writeFile(join(dir, "shopper.yml"), yaml("variant: landscape"));
    await writeFile(join(dir, "notes.txt"), "not a tester type");
    const types = await listTesterTypes(dir);
    expect(types.map((t) => t.name)).toEqual([...BUILT_IN, "shopper"].sort());
    expect(types.find((t) => t.name === "first-run")).toMatchObject({ title: "A person who buys one thing", source: "project", path: join(dir, "mine.yaml"), replacesBuiltIn: true });
    const shopper = types.find((t) => t.name === "shopper")!;
    expect(shopper).toMatchObject({ source: "project", path: join(dir, "shopper.yml"), variant: "landscape" });
    expect(shopper.replacesBuiltIn).toBeUndefined();
    expect(types.find((t) => t.name === "says-no")).toMatchObject({ source: "built-in" });
    expect(await getTesterType(dir, "first-run")).toMatchObject({ source: "project", replacesBuiltIn: true });
  });

  it("refuses a user file that is not a tester type, and two user files with one name, naming the files", async () => {
    const dir = join(await emptyDir(), TESTER_TYPES_FOLDER);
    await mkdir(dir);
    await writeFile(join(dir, "broken.yaml"), yaml("budget: { steps: 0 }").replace("budget: { steps: 30 }\n", ""));
    await expect(listTesterTypes(dir)).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("Invalid tester type broken.yaml") });
    await writeFile(join(dir, "broken.yaml"), yaml());
    await writeFile(join(dir, "copy.yaml"), yaml());
    await expect(listTesterTypes(dir)).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/shopper.*broken\.yaml.*copy\.yaml/) });
  });

  it("a name that is no tester type is refused with the names there are", async () => {
    const dir = join(await emptyDir(), TESTER_TYPES_FOLDER);
    const error = await getTesterType(dir, "nobody").catch((e: unknown) => e as TapdanceError);
    expect(error).toMatchObject({ code: "USAGE", hint: expect.stringContaining("tapdance tester list") });
    for (const name of BUILT_IN) expect((error as TapdanceError).message).toContain(name);
  });

  it("the folder is tapdance-testers beside the project's config file, or in the working directory when there is none", async () => {
    const cwd = await emptyDir();
    const env = { TAPDANCE_HOME: await emptyDir() };
    expect(testerTypesDir(await loadConfig({ cwd, env }))).toBe(join(cwd, "tapdance-testers"));
    await writeFile(join(cwd, "tapdance.config.json"), "{}");
    await mkdir(join(cwd, "app", "src"), { recursive: true });
    expect(testerTypesDir(await loadConfig({ cwd: join(cwd, "app", "src"), env }))).toBe(join(cwd, "tapdance-testers"));
  });
});

describe("a tester type's brief", () => {
  it("says, in this order: the mission, what counts as a finding, the device, the budget, how to record a finding, how to end", () => {
    const brief = testerBrief(TYPE);
    const at = ["Put one item into the cart.", "A total that is not the sum of its items.", "This type names no device variant", "At most 30 steps and at most 10 minutes", "add_finding", "release_device"].map((text) => {
      expect(brief, text).toContain(text);
      return brief.indexOf(text);
    });
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(brief.split("\n").slice(0, 2)).toEqual(["Tester type: shopper", "A person who buys one thing"]);
    // Every line of the mission and of the findings is there as written.
    for (const line of [...TYPE.mission, ...TYPE.finding]) expect(brief).toContain(`- ${line}`);
  });

  it("says what Tapdance enforces and what is only text, and that the agent keeps the budget", () => {
    const brief = testerBrief({ ...TYPE, variant: "dark-default" });
    expect(brief).toContain("Tapdance enforces nothing here but what those calls set on the device");
    expect(brief).toContain("Tapdance counts no steps and no minutes for a session and stops nothing");
    expect(brief).toContain("calls no model");
    // How it ended is one of three words.
    expect(brief).toContain("finished, out of budget, or stuck");
    expect(testerBrief({ ...TYPE, budget: { minutes: 5 } })).toContain("At most 5 minutes");
    expect(testerBrief({ ...TYPE, budget: { steps: 1 } })).toContain("At most 1 step.");
  });

  it("names its source: a built-in type, or the project's file and the built-in type it replaces", () => {
    expect(testerBrief(TYPE)).not.toContain("Source:");
    expect(testerBrief({ ...TYPE, source: "built-in" })).toContain("Source: built in.");
    const mine = testerBrief({ ...TYPE, source: "project", path: "/p/tapdance-testers/mine.yaml", replacesBuiltIn: true });
    expect(mine).toContain("Source: this project's file /p/tapdance-testers/mine.yaml, which replaces the built-in type of this name.");
  });

  // The test that fails when the matrix table changes and the brief does not: a new thing a variant sets
  // has to be given to the brief (VARIANT_KEYS and how it is set), or a brief would leave it out.
  it("knows everything a row of the matrix table sets, and takes each value it tells the agent to set from that row", () => {
    expect(ALL_VARIANTS.map((v) => v.name)).toEqual(MATRIX_VARIANT_NAMES);
    for (const row of ALL_VARIANTS) {
      expect(Object.keys(row).filter((key) => key !== "name" && !(VARIANT_KEYS as readonly string[]).includes(key)), row.name).toEqual([]);
      const platform = row.animations ? "android" : "ios";
      const brief = testerBrief({ ...TYPE, variant: row.name }, { appId: "dev.tapdance.demo", platform });
      expect(brief).toContain(`The device variant of this type is ${row.name}`);
      const set = (name: string, value: string) => {
        expect(brief, row.name).toContain(`set_device_setting {"name":"${name}","value":"${value}"}`);
        expect(brief, row.name).toContain(`tapdance device setting ${name} ${value}`);
      };
      set("appearance", row.appearance);
      set("text-size", row.textSize);
      if (row.orientation) set("orientation", row.orientation);
      if (row.animations) set("animations", row.animations);
      if (row.language) set("language", row.language);
      if (row.language) {
        const android = testerBrief({ ...TYPE, variant: row.name }, { appId: "dev.tapdance.demo", platform: "android" });
        expect(android).toContain(`launch_app {"app_id":"dev.tapdance.demo","locale":"${row.language}"}`);
        expect(android).toContain(`tapdance app launch dev.tapdance.demo --locale ${row.language}`);
        expect(android).not.toContain('"name":"language"');
      }
      // Only what the row sets is set: no call for a setting the row does not name.
      for (const [key, name] of [["orientation", "orientation"], ["animations", "animations"], ["language", "language"]] as const) {
        if (!row[key]) expect(brief, `${row.name} ${name}`).not.toContain(`"name":"${name}"`);
      }
    }
  });

  it("puts back what the variant set: the value read where a setting can be read, else the plain variant's value", () => {
    const plain = MATRIX_VARIANTS[0];
    const brief = testerBrief({ ...TYPE, variant: "dark-largest" }, { platform: "android" });
    // text-size is read first; appearance has no read.
    expect(brief).toContain('read  set_device_setting {"name":"text-size"}  (shell: tapdance device setting text-size)');
    expect(brief).not.toContain('set_device_setting {"name":"appearance"}');
    const back = brief.slice(brief.indexOf("At the end, put back"));
    expect(back).toContain(`set_device_setting {"name":"appearance","value":"${plain.appearance}"}`);
    expect(back).toContain(`set_device_setting {"name":"text-size","value":"<what the read said>"}`);
    expect(back).toContain(`when the read failed: ${plain.textSize}`);
    const landscape = testerBrief({ ...TYPE, variant: "landscape" }, { platform: "ios" });
    expect(landscape).toContain('read  set_device_setting {"name":"orientation"}');
    expect(landscape.slice(landscape.indexOf("At the end, put back"))).toContain('set_device_setting {"name":"orientation","value":"<what the read said>"}');
  });

  it("--app and --platform fill the calls; without them the brief has a place to fill in", () => {
    const filled = testerBrief(TYPE, { appId: "dev.tapdance.demo", platform: "android" });
    expect(filled).toContain('lease_device {"platform":"android"}  (shell: tapdance device lease --platform android)');
    expect(filled).toContain('launch_app {"app_id":"dev.tapdance.demo","relaunch":true}  (shell: tapdance app launch dev.tapdance.demo --relaunch)');
    expect(filled).toContain("App: dev.tapdance.demo. Platform: android.");
    expect(filled).not.toMatch(/<the app's id>|<android or ios>/);
    const open = testerBrief(TYPE);
    expect(open).toContain('lease_device {"platform":"<android or ios>"}  (shell: tapdance device lease --platform <android or ios>)');
    expect(open).toContain(`launch_app {"app_id":"<the app's id>","relaunch":true}  (shell: tapdance app launch <the app's id> --relaunch)`);
    expect(() => testerBrief(TYPE, { appId: "not an id" })).toThrow(/app id/);
  });

  it("refuses a platform the type or its variant cannot run on, and says both ways when no platform is given", () => {
    expect(() => testerBrief({ ...TYPE, platforms: ["android"] }, { platform: "ios" })).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringContaining("shopper") }));
    expect(() => testerBrief({ ...TYPE, variant: "reduced-motion" }, { platform: "ios" })).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringContaining("reduced-motion") }));
    expect(testerBrief({ ...TYPE, variant: "reduced-motion" })).toContain("Android only");
    const language = testerBrief({ ...TYPE, variant: "right-to-left" });
    expect(language).toContain("On iOS");
    expect(language).toContain("On Android");
    expect(testerBrief({ ...TYPE, platforms: ["android"] })).toContain("Platform: android.");
  });
});
