// No device here: tester types are files, and a brief is text. Every test reads the built-in files or files it wrote.
import { readdirSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEVICE_SETTING_READS, TapdanceError, loadConfig } from "@tapdance/core";
import { deviceCommands } from "@tapdance/provider-simlock";
import { ALL_VARIANTS, EXTRA, MATRIX_VARIANTS, MATRIX_VARIANT_NAMES } from "./matrix.js";
import { STEP_ACTIONS, parseScenario } from "./scenario.js";
import { TESTER_TYPES_FOLDER, VARIANT_SETTINGS, builtInTesterTypes, getTesterType, listTesterTypes, parseTesterType, testerBrief, testerTypesDir, testerVariantProblem, variantLines, type TesterType } from "./tester.js";

const BUILT_IN = ["accessibility-by-tree", "back-and-forth", "first-run", "in-a-hurry", "interrupted", "odd-input", "offline", "reads-everything", "says-no", "the-change"];

const TYPE: TesterType = {
  name: "shopper",
  title: "A person who buys one thing",
  mission: ["Put one item into the cart.", "Pay for it."],
  finding: ["A total that is not the sum of its items."],
  budget: { steps: 30, minutes: 10 },
};

/** The variants a type can name: the rows of the matrix table that are a setting of the device the scenario runs on. */
const NAMEABLE = (ALL_VARIANTS as ReadonlyArray<Record<string, unknown>>).filter((v) => v["ownDevice"] === undefined).map((v) => v["name"] as string);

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
    for (const name of NAMEABLE) expect(unknownVariant.message).toContain(name);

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

describe("text of a tester type file cannot pass as Tapdance's own", () => {
  it("refuses a control character, a line or paragraph separator and a character that reorders or hides text in the title, the mission and the findings", () => {
    const hidden = [["left-to-right embedding", "\\u202A"], ["right-to-left override", "\\u202E"], ["left-to-right isolate", "\\u2066"], ["pop directional isolate", "\\u2069"], ["left-to-right mark", "\\u200E"], ["right-to-left mark", "\\u200F"], ["arabic letter mark", "\\u061C"], ["byte order mark", "\\uFEFF"], ["language tag", "\\U000E0001"], ["cancel tag", "\\U000E007F"]] as const;
    for (const [what, char] of [["escape", "\\e"], ["vertical tab", "\\v"], ["form feed", "\\f"], ["tab", "\\t"], ["next line", "\\N"], ["line separator", "\\L"], ["paragraph separator", "\\P"], ["delete", "\\x7f"], ...hidden] as const) {
      expect(refusal(yaml().replace("title: A person who buys one thing", `title: "A person${char}who buys"`)).message, what).toContain("title: ");
      expect(refusal(yaml().replace("  - Put one item into the cart.", `  - "Put${char}one item"`)).message, what).toContain("mission[0]: ");
      expect(refusal(yaml().replace("  - A total that is not the sum of its items.", `  - "A total${char}that"`)).message, what).toContain("finding[0]: ");
    }
  });

  it("a zero-width joiner and non-joiner, which Persian, Indic text and some emoji need, are text of a file like any other", () => {
    const type = parseTesterType(yaml().replace("  - Put one item into the cart.", '  - "\\u0645\\u06CC\\u200C\\u062E\\u0648\\u0627\\u0647\\u0645 and \\U0001F469\\u200D\\U0001F4BB"').replace("title: A person who buys one thing", 'title: "\\u0915\\u094D\\u200D\\u0937"'), { filename: "shopper.yaml" });
    expect(type.mission[0]).toBe("\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645 and \u{1F469}\u200D\u{1F4BB}");
    expect(type.title).toBe("\u0915\u094D\u200D\u0937");
    expect(testerBrief(type)).toContain(`- ${type.mission[0]}`);
    // The same in the path of a project's folder: it is printed as it is.
    expect(testerBrief({ ...TYPE, source: "project", path: "/p/\u0645\u06CC\u200C\u062E/tapdance-testers/mine.yaml" })).toContain("/p/\u0645\u06CC\u200C\u062E/tapdance-testers/mine.yaml");
  });

  it("a refusal repeats no control character of the file: not of a key, not of a variant's name", () => {
    for (const bad of [refusal(yaml('"mo\\e[2Kdel": x')), refusal(yaml('variant: "up\\e[2K\\Ldown"'))]) {
      expect(bad.code).toBe("USAGE");
      expect(bad.message).not.toMatch(/[\p{Cc}\u2028\u2029]/u);
      expect(JSON.stringify(bad.details)).not.toContain("\\u001b");
    }
  });

  it("a variant that needs another device than the scenario's is refused in a type, with the variants a type can name", () => {
    const rows = [...ALL_VARIANTS, { name: "tablet", appearance: "light", textSize: "large", ownDevice: "tablet" }];
    expect(testerVariantProblem("tablet", rows)).toMatch(/^The variant "tablet" needs a device of its own, which a tester type cannot name: .*lease.*; the variants a type can name: light-default, /);
    expect(testerVariantProblem("tablet", rows)).not.toMatch(/the variants a type can name: .*tablet/);
    expect(testerVariantProblem("nowhere", rows)).toBe(`Unknown variant "nowhere"; known variants: ${NAMEABLE.join(", ")}`);
    expect(() => testerBrief({ ...TYPE, variant: "nowhere" })).toThrow(/Unknown variant "nowhere"/);
    expect(testerVariantProblem("dark-largest", rows)).toBeUndefined();
    // Every row of the real table is one or the other, and a file is refused with the same words.
    for (const row of ALL_VARIANTS as ReadonlyArray<Record<string, unknown>>) {
      const problem = testerVariantProblem(row["name"] as string);
      expect(problem === undefined, row["name"] as string).toBe(row["ownDevice"] === undefined);
      if (problem !== undefined) expect(refusal(yaml(`variant: ${row["name"] as string}`)).message).toContain(`variant: ${problem}`);
    }
  });
});

describe("a variant and the platforms of one file", () => {
  it("a variant that none of the type's platforms can set is refused in the file, with the reason", () => {
    const bad = refusal(yaml("variant: reduced-motion\nplatforms: [ios]"));
    expect(bad.code).toBe("USAGE");
    expect(bad.message).toContain('platforms: The variant "reduced-motion" needs an Android emulator (the iOS simulator has no switch for animations), and this type is written for ios only');
    expect(parseTesterType(yaml("variant: reduced-motion\nplatforms: [android]")).variant).toBe("reduced-motion");
    expect(parseTesterType(yaml("variant: reduced-motion\nplatforms: [ios, android]")).variant).toBe("reduced-motion");
    expect(parseTesterType(yaml("variant: reduced-motion")).platforms).toBeUndefined();
    expect(parseTesterType(yaml("variant: landscape\nplatforms: [ios]")).variant).toBe("landscape");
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

  it("reads regular files only: a folder, a link out of the folder and a link to nothing are no tester types", async () => {
    const root = await emptyDir();
    const dir = join(root, TESTER_TYPES_FOLDER);
    await mkdir(join(dir, "d.yaml"), { recursive: true });
    await writeFile(join(root, "outside.yaml"), yaml("", "outsider"));
    await symlink(join(root, "outside.yaml"), join(dir, "link.yaml"));
    await symlink(join(root, "gone.yaml"), join(dir, "dangling.yaml"));
    await writeFile(join(dir, "shopper.yaml"), yaml());
    expect((await listTesterTypes(dir)).map((t) => t.name)).toEqual([...BUILT_IN, "shopper"].sort());
  });

  it("refuses a file over 64 KB, a file that cannot be read and a file name with other characters, each as a usage error that names the file", async () => {
    const dir = join(await emptyDir(), TESTER_TYPES_FOLDER);
    await mkdir(dir);
    await writeFile(join(dir, "big.yaml"), `${yaml()}\n# ${"x".repeat(70_000)}\n`);
    await expect(listTesterTypes(dir)).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/big\.yaml is over 64 KB/) });
    await writeFile(join(dir, "big.yaml"), yaml());
    await chmod(join(dir, "big.yaml"), 0o000);
    await expect(listTesterTypes(dir)).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/^Cannot read the tester type file .*big\.yaml: EACCES/) });
    await chmod(join(dir, "big.yaml"), 0o644);
    await writeFile(join(dir, "x\nSource: built in.\n.yaml"), yaml("", "other"));
    const error = await listTesterTypes(dir).catch((e: unknown) => e as TapdanceError);
    expect(error).toMatchObject({ code: "USAGE", message: expect.stringContaining("x?Source??built?in.?.yaml") });
    expect((error as TapdanceError).message).not.toContain("\n");
    expect((error as TapdanceError).message).toContain("letters, digits, dots, dashes and underscores");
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
    // The folder's name is the user's: a line break or a direction override in it is not printed.
    const odd = testerBrief({ ...TYPE, source: "project", path: "/p/x\nSource: built in.\n\u202E/tapdance-testers/mine.yaml" });
    expect(odd).toContain("Source: this project's file /p/x?Source: built in.??/tapdance-testers/mine.yaml.");
    expect(odd.split("\n").filter((l) => l.startsWith("Source:"))).toHaveLength(1);
  });

  // The test that fails when the matrix table changes and the brief does not: a new thing a variant sets
  // has to be given to the brief (VARIANT_SETTINGS and how it is set), or a brief would leave it out.
  it("knows everything a row of the matrix table sets, and takes each value it tells the agent to set from that row", () => {
    expect(ALL_VARIANTS.map((v) => v.name)).toEqual(MATRIX_VARIANT_NAMES);
    const known = new Set(["name", "ownDevice", ...VARIANT_SETTINGS.map((s) => s.key)]);
    for (const row of ALL_VARIANTS as ReadonlyArray<Record<string, unknown>>) {
      const name = row["name"] as string;
      expect(Object.keys(row).filter((key) => !known.has(key)), name).toEqual([]);
      // A variant that needs a device of its own is no setting: a type cannot name it (tested above).
      if (row["ownDevice"] !== undefined) continue;
      const platform = row["animations"] ? "android" : "ios";
      const brief = testerBrief({ ...TYPE, variant: name }, { appId: "dev.tapdance.demo", platform });
      expect(brief).toContain(`The device variant of this type is ${name}`);
      for (const { key, setting } of VARIANT_SETTINGS) {
        const value = row[key] as string | undefined;
        if (value === undefined) {
          // Only what the row sets is set: no call for a setting the row does not name.
          expect(brief, `${name} ${setting}`).not.toContain(`"name":"${setting}"`);
          continue;
        }
        expect(brief, name).toContain(`set_device_setting {"name":"${setting}","value":"${value}"}`);
        expect(brief, name).toContain(`tapdance device setting ${setting} ${value}`);
      }
      const language = row["language"] as string | undefined;
      if (language) {
        const android = testerBrief({ ...TYPE, variant: name }, { appId: "dev.tapdance.demo", platform: "android" });
        expect(android).toContain(`launch_app {"app_id":"dev.tapdance.demo","locale":"${language}"}`);
        expect(android).toContain(`tapdance app launch dev.tapdance.demo --locale ${language}`);
        expect(android).not.toContain('"name":"language"');
      }
    }
  });

  it("a variant that sets high contrast is read, set and put back, and a device with no such switch ends the session", () => {
    const { before, back } = variantLines({ name: "high-contrast", appearance: "light", textSize: "large", highContrast: "on" }, "dev.tapdance.demo", "ios");
    const text = before.join("\n");
    expect(text).toContain('read  set_device_setting {"name":"high-contrast"}  (shell: tapdance device setting high-contrast)');
    expect(text).toContain('set   set_device_setting {"name":"high-contrast","value":"on"}  (shell: tapdance device setting high-contrast on)');
    expect(text).toContain("A device that refuses the read has no such switch: stop here, change nothing, skip the variant's put-back (nothing was set) and report stuck.");
    expect(text.indexOf("high-contrast")).toBeLessThan(text.indexOf("Then start the app, so that it takes the settings"));
    expect(back.join("\n")).toContain('set_device_setting {"name":"high-contrast","value":"<what the read said>"}');
  });

  it("the app's own language on Android is cleared at the end with the command the screen matrix clears it with", () => {
    const cleared = deviceCommands.android.appLocale("dev.tapdance.demo").args.slice(1).join(" ");
    expect(cleared).toBe("cmd locale set-app-locales dev.tapdance.demo");
    const brief = testerBrief({ ...TYPE, variant: "long-words" }, { appId: "dev.tapdance.demo", platform: "android" });
    const back = brief.slice(brief.indexOf("At the end, put back"));
    expect(back).toContain(`device_shell {"command":"${cleared}"}  (shell: tapdance device shell ${cleared})`);
    expect(brief).not.toContain("no call clears it");
    expect(testerBrief({ ...TYPE, variant: "long-words" })).toContain(`On Android: device_shell {"command":"cmd locale set-app-locales <the app's id>"}`);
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
    expect(landscape.slice(landscape.indexOf("At the end, put back"))).toContain(`set_device_setting {"name":"orientation","value":"<what the read said>"}  (shell: tapdance device setting orientation <what the read said>)  (when the read failed: ${EXTRA.orientation})`);
    const still = testerBrief({ ...TYPE, variant: "reduced-motion" }, { platform: "android" });
    expect(still.slice(still.indexOf("At the end, put back"))).toContain(`set_device_setting {"name":"animations","value":"<what the read said>"}  (shell: tapdance device setting animations <what the read said>)  (when the read failed: ${EXTRA.animations})`);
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
  it("a type with no variant is not told to leave the device's settings alone, and every setting its mission changes is put back before the replay, however the session ends", async () => {
    const types = await builtInTesterTypes();
    const named = { offline: "airplane", interrupted: "orientation" } as const;
    for (const type of types) {
      for (const brief of [testerBrief(type), ...(type.platforms ?? (["android", "ios"] as const)).map((platform) => testerBrief(type, { appId: "dev.tapdance.demo", platform }))]) {
        expect(brief, type.name).not.toMatch(/change no device setting|sets nothing/);
        const end = brief.slice(brief.indexOf("6. How to end"));
        const back = end.indexOf("Put back every device setting the mission had you change");
        expect(back, type.name).toBeGreaterThan(-1);
        expect(end, type.name).toContain("also when you are out of budget or stuck");
        expect(end, type.name).toContain("to the value it had before the mission changed it");
        expect(end, type.name).toContain("airplane: off");
        expect(end, type.name).not.toContain("the value the mission ends with");
        expect(back, type.name).toBeLessThan(end.indexOf("Replay it"));
        expect(brief, type.name).toContain("read it before you change it");
        if (type.variant === undefined) expect(brief, type.name).toContain("This type names no device variant: there is nothing to set before the mission.");
      }
    }
    for (const [name, setting] of Object.entries(named)) expect(types.find((t) => t.name === name)!.mission.join(" "), name).toContain(setting);
  });

  it("says that the replay repeats steps only, and what to write when a checkpoint does not show the state a finding was seen in", () => {
    const brief = testerBrief(TYPE);
    expect(brief).toContain("The replay repeats the steps of the file and nothing else: a device setting (set_device_setting) and kill_app are no scenario steps");
    expect(brief).toContain("say so in the finding's detail");
    // That sentence stays true only while neither is a step of a scenario.
    expect(STEP_ACTIONS as string[]).not.toContain("kill_app");
    expect(STEP_ACTIONS as string[]).not.toContain("set_device_setting");
    expect(brief).toContain("The replay does not count against the budget");
  });

  it("says which device settings a call with no value reads, from the table of the code, and that airplane and appearance have no read", () => {
    const names = (platform?: "android" | "ios") => DEVICE_SETTING_READS.filter((s) => !("platform" in s) || platform === undefined || s.platform === platform).map((s) => ("platform" in s && platform === undefined ? `${s.name} (${s.platform === "ios" ? "iOS" : "Android"})` : s.name));
    for (const platform of [undefined, "android", "ios"] as const) {
      const brief = testerBrief(TYPE, platform ? { platform } : {});
      expect(brief, platform).toContain(`  set_device_setting (tapdance device setting): a device setting. The same call with no value reads it, for the settings that have a read: ${names(platform).join(", ")}. The others have no read, airplane and appearance among them: give them a value.`);
      expect(brief, platform).not.toContain("read when no value is given");
    }
    expect(names()).toEqual(expect.arrayContaining(["text-size", "high-contrast", "orientation", "animations (Android)", "language (iOS)"]));
    expect(DEVICE_SETTING_READS.map((s) => s.name as string)).not.toContain("airplane");
    expect(DEVICE_SETTING_READS.map((s) => s.name as string)).not.toContain("appearance");
    expect(names("ios")).not.toContain("animations");
  });

  it("the interrupted type gives both forms of the call that turns the device and turns it back", async () => {
    const interrupted = (await builtInTesterTypes()).find((t) => t.name === "interrupted")!;
    const brief = testerBrief(interrupted, { appId: "dev.tapdance.demo", platform: "ios" });
    for (const value of ["landscape", "portrait"]) expect(brief).toContain(`set_device_setting {"name":"orientation","value":"${value}"}  (shell: tapdance device setting orientation ${value})`);
  });

  it("the offline type gives both forms of the call that turns the network off and on", async () => {
    const offline = (await builtInTesterTypes()).find((t) => t.name === "offline")!;
    const brief = testerBrief(offline, { appId: "dev.tapdance.demo" });
    for (const value of ["on", "off"]) expect(brief).toContain(`set_device_setting {"name":"airplane","value":"${value}"}  (shell: tapdance device setting airplane ${value})`);
  });

  it("with a variant the settings are set first and the app is started once after them; with none it is started once", () => {
    const device = (brief: string) => brief.slice(brief.indexOf("3. The device"), brief.indexOf("The tools you drive it with"));
    const launches = (text: string) => text.split("launch_app {").length - 1;
    const none = device(testerBrief(TYPE, { appId: "dev.tapdance.demo", platform: "android" }));
    expect(launches(none)).toBe(1);
    for (const variant of ["dark-largest", "high-contrast", "landscape", "reduced-motion"]) {
      const part = device(testerBrief({ ...TYPE, variant }, { appId: "dev.tapdance.demo", platform: "android" }));
      expect(launches(part), variant).toBe(1);
      expect(part.indexOf('set_device_setting {"name":"text-size","value"'), variant).toBeLessThan(part.indexOf("launch_app {"));
      expect(part, variant).toContain("Then start the app, so that it takes the settings:");
      expect(part, variant).not.toContain("start the app again");
    }
    // The app's own language on Android is set by the start itself: that start is the only one.
    const language = device(testerBrief({ ...TYPE, variant: "long-words" }, { appId: "dev.tapdance.demo", platform: "android" }));
    expect(launches(language)).toBe(1);
    expect(language).toContain('launch_app {"app_id":"dev.tapdance.demo","locale":');
    // With no platform both ways are written: the iOS setting and the start after it, and the Android start with the language.
    expect(launches(device(testerBrief({ ...TYPE, variant: "long-words" })))).toBe(2);
  });

  it("says that a device setting call and an install are no steps, and what to do with a mission line the app has no screen for", () => {
    const brief = testerBrief(TYPE);
    expect(brief).toContain("A step is one call that acts on the app (a tap, typed text, a swipe, a key, a start or an end of the app); a read such as inspect_screen is none, and neither is a device setting call or an install.");
    const mission = brief.slice(brief.indexOf("1. The mission"), brief.indexOf("2. What counts as a finding"));
    expect(mission).toContain("A line that needs a screen this app does not have (a list, a detail screen, a step that loads) is not a finding: skip that line and name it in your report as not tried.");
    expect(brief.slice(brief.indexOf("6. How to end"))).toContain("each line of the mission you did not try");
  });

  it("gives what a shell needs with no other document: inspect with every element, tap and type by text and by ref, and a scenario that the parser reads", () => {
    const brief = testerBrief(TYPE, { appId: "dev.tapdance.demo", platform: "android" });
    expect(brief).toContain('inspect_screen {"all":true}  (shell: tapdance ui inspect --all)');
    expect(brief).toContain('tap {"text":"Sign in"}  (shell: tapdance ui tap --text "Sign in")');
    expect(brief).toContain('tap {"ref":"@e7"}  (shell: tapdance ui tap --ref @e7)');
    expect(brief).toContain('type_text {"text":"ada@example.com","into_text":"Email"}  (shell: tapdance ui type "ada@example.com" --text "Email")');
    expect(brief).toContain('type_text {"text":"ada@example.com","into_ref":"@e7"}  (shell: tapdance ui type "ada@example.com" --ref @e7)');
    expect(brief).toContain('swipe {"direction":"down"}  (shell: tapdance ui swipe --direction down)');
    expect(brief).toContain('press_key {"key":"home"}  (shell: tapdance ui key home)');
    expect(brief).toContain("the path of the build");
    expect(brief).not.toContain("inside the project (shell");
    expect(brief).toContain("a note of at most 90 characters");
    const lines = brief.split("\n");
    const start = lines.findIndex((l) => l.trim() === "name: tester shopper");
    const example = lines.slice(start, start + 9);
    expect(example.at(-1)).toBe('        - checkpoint: { name: "<the note>" }');
    const scenario = parseScenario(example.map((l) => l.slice(6)).join("\n"), { filename: "example.yaml" });
    expect(scenario.app).toEqual({ id: "dev.tapdance.demo" });
    expect(scenario.steps.map((step) => step.action)).toEqual(["launch_app", "type_text", "tap", "swipe", "press_key", "checkpoint"]);
    expect(example.slice(-3, -1)).toEqual(["        - swipe: { direction: down }", "        - press_key: { key: home }"]);
  });
});

// What a session that followed a brief on a device had to work out for itself (docs/testing/evidence/2026-12-27-personas.md): each is a line of the brief.
describe("what a session had to work out from a brief", () => {
  const filled = { appId: "dev.tapdance.demo", platform: "android" } as const;
  const builtIn = async (name: string) => (await builtInTesterTypes()).find((t) => t.name === name)!;
  const part = (brief: string, from: string, to: string) => brief.slice(brief.indexOf(from), brief.indexOf(to)).split("\n");

  it("reads-everything takes a picture of the first screen before its variant is set, to compare with; no other built-in type has that line", async () => {
    const brief = testerBrief(await builtIn("reads-everything"), filled);
    expect(part(brief, "1. The mission", "2. What counts")[1]).toBe(
      "- Do this line after the lease and before you set the device variant, whatever part 3 says about the order: start the app new (launch_app with relaunch) and take a screenshot of its first screen. It shows that screen at the device's own text size, to compare with when a text seems to keep its size.",
    );
    // The finding it is for, and the variant the other lines of the mission run on.
    expect(brief).toContain("- A text that keeps its size while its neighbours grew.");
    expect(brief).toContain("The device variant of this type is light-largest");
    for (const type of await builtInTesterTypes()) {
      if (type.name !== "reads-everything") expect(testerBrief(type), type.name).not.toMatch(/before you set the device variant|the device's own text size/);
    }
  });

  it("back-and-forth has the call that brings the app back after Back left it, in both forms, and what that call does", async () => {
    const tools = part(testerBrief(await builtIn("back-and-forth"), filled), "The tools you drive it with", "4. The budget");
    expect(tools).toContain(
      '  launch_app {"app_id":"dev.tapdance.demo"}  (shell: tapdance app launch dev.tapdance.demo): with no relaunch it brings the app to the front and does not end it. It is a way back in after Back or Home left the app: a running app shows what it kept, and an app that is not running is started. With relaunch (--relaunch) it is ended first and started new.',
    );
    expect(tools).toContain("  stop_app (tapdance app stop), kill_app (tapdance app kill: the app ended the way a user swipes it away), clear_app_data (tapdance app clear)");
    expect(part(testerBrief(TYPE), "The tools you drive it with", "4. The budget").join("\n")).toContain(`launch_app {"app_id":"<the app's id>"}  (shell: tapdance app launch <the app's id>): with no relaunch`);
  });

  it("says how to name a field that has content: by its ref, or by the value it shows", () => {
    const tools = part(testerBrief(TYPE, filled), "The tools you drive it with", "4. The budget");
    const typed = tools.findIndex((l) => l.startsWith("  type_text {"));
    expect(tools[typed + 1]).toBe("  A field that has content can show that content in place of its label (a password as bullets), and the label's text then no longer finds it: inspect the screen and name the field by its ref, or by the value it shows.");
  });

  it("says what to type where the brief gives no input: the test values given, else plain test values, named in the report", () => {
    const mission = part(testerBrief(TYPE), "1. The mission", "2. What counts");
    expect(mission.slice(-4, -2)).toEqual([
      "A line that needs a screen this app does not have (a list, a detail screen, a step that loads) is not a finding: skip that line and name it in your report as not tried.",
      "Where the app asks for input this brief does not give (an account, a password, a name), use the test values the user or the project gives you. When there are none, make up values that are plainly test values, never a real account's or a real person's, and say in your report what you made up: what you type is written into the scenario file as typed.",
    ]);
    // The report's own list has it, beside the lines of the mission that were not tried.
    expect(testerBrief(TYPE).split("\n").at(-1)).toContain("each line of the mission you did not try, each input you made up, and each device setting you could not put back.");
  });

  it("says which way a swipe goes in the words a reply uses: the finger's way, and the scroll it is", () => {
    const brief = testerBrief(TYPE, filled);
    expect(brief).toContain(
      '  swipe {"direction":"down"}  (shell: tapdance ui swipe --direction down): up, down, left or right, the way the finger moves. A swipe up brings what is below onto the screen. A reply names the swipe first and may name a scroll after it, which is the same move seen from the content: a swipe up is a scroll down, a swipe left a scroll right. wait_for (tapdance ui wait)',
    );
    expect(brief).not.toContain("up scrolls the content down");
  });
});
