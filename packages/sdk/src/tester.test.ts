// No device here: tester types are files, and a brief is text. Every test reads the built-in files or files it wrote.
import { readdirSync, readFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { DEVICE_SETTING_READS, TapdanceError, loadConfig, redactSecrets } from "@tapdance/core";
import { deviceCommands } from "@tapdance/provider-simlock";
import { ALL_VARIANTS, EXTRA, MATRIX_VARIANTS, MATRIX_VARIANT_NAMES } from "./matrix.js";
import { STEP_ACTIONS, parseScenario } from "./scenario.js";
import { TESTER_TYPES_FOLDER, VARIANT_SETTINGS, builtInTesterTypes, getTesterType, listTesterTypes, parseTesterType, testerBrief, testerTypeSummary, testerTypesDir, testerVariantProblem, variantLines, type TesterType } from "./tester.js";

const BUILT_IN = ["accessibility-by-tree", "back-and-forth", "first-run", "in-a-hurry", "interrupted", "odd-input", "offline", "reads-everything", "says-no", "security", "the-change"];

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
  it("a type for one platform can name every variant a type can name: the animations have a switch on both (Reduce Motion on the iOS simulator)", () => {
    expect(parseTesterType(yaml("variant: reduced-motion\nplatforms: [ios]")).variant).toBe("reduced-motion");
    expect(parseTesterType(yaml("variant: reduced-motion\nplatforms: [android]")).variant).toBe("reduced-motion");
    expect(parseTesterType(yaml("variant: reduced-motion\nplatforms: [ios, android]")).variant).toBe("reduced-motion");
    expect(parseTesterType(yaml("variant: reduced-motion")).platforms).toBeUndefined();
    expect(parseTesterType(yaml("variant: landscape\nplatforms: [ios]")).variant).toBe("landscape");
  });
});

describe("lines for one platform only", () => {
  const blocks = ["android:", "  mission:", "    - Open the cart from a notification.", "  finding:", "    - A cart that a notification opens empty.", "ios:", "  mission:", "    - Open the cart from a widget.", "  finding:", "    - A cart that a widget opens empty."].join("\n");
  // The lines of a type in a part of a brief: each starts with a dash, and a platform's lines may have a heading. The brief's own lines of that part do neither.
  const part = (brief: string, n: 1 | 2): string[] =>
    brief
      .slice(brief.indexOf(n === 1 ? "1. The mission" : "2. What counts as a finding"), brief.indexOf(n === 1 ? "\n\n2. What counts" : "\n\n3. The device"))
      .split("\n")
      .filter((l) => l.startsWith("- ") || /^On (Android|iOS) only:$/.test(l));

  it("a file may give extra mission and finding lines for android, for ios or for both, and a block may hold one of the two", () => {
    const type = parseTesterType(yaml(blocks), { filename: "shopper.yaml" });
    expect(type.android).toEqual({ mission: ["Open the cart from a notification."], finding: ["A cart that a notification opens empty."] });
    expect(type.ios).toEqual({ mission: ["Open the cart from a widget."], finding: ["A cart that a widget opens empty."] });
    expect(parseTesterType(yaml("ios:\n  finding:\n    - A cart that a widget opens empty.")).ios).toEqual({ finding: ["A cart that a widget opens empty."] });
    expect(parseTesterType(yaml()).android).toBeUndefined();
  });

  it("refuses an unknown key in a block, an empty block, an empty list and a control character in a block's line, each with the block and what is wrong", () => {
    expect(refusal(yaml("android:\n  budget: { steps: 5 }")).message).toMatch(/^Invalid tester type shopper\.yaml: android: .*"budget"/);
    expect(refusal(yaml("ios: {}")).message).toBe("Invalid tester type shopper.yaml: ios: Give mission, finding or both");
    expect(refusal(yaml("ios:\n  mission: []")).message).toContain("ios.mission: ");
    expect(refusal(yaml("android:\n  mission: Open the cart.")).message).toContain("android.mission: ");
    const hidden = refusal(yaml('android:\n  finding:\n    - "A cart\\u202Ethat"\nios:\n  mission:\n    - "Open\\ethe cart"'));
    expect(hidden.message).toContain("android.finding[0]: ");
    expect(hidden.message).toContain("ios.mission[0]: ");
    expect(hidden.message).not.toMatch(/[\p{Cc}\u202E]/u);
    // A thirteenth line is one too many, as in the type's own lists.
    expect(refusal(yaml(`ios:\n  mission:\n${Array.from({ length: 13 }, (_, i) => `    - Line ${i}.`).join("\n")}`)).message).toContain("ios.mission: ");
  });

  it("with a platform the brief holds the type's own lines, then that platform's, and no line of the other platform", () => {
    const type = parseTesterType(yaml(blocks), { filename: "shopper.yaml" });
    const android = testerBrief(type, { platform: "android" });
    expect(part(android, 1)).toEqual(["- Put one item into the cart.", "- Open the cart from a notification."]);
    expect(part(android, 2)).toEqual(["- A total that is not the sum of its items.", "- A cart that a notification opens empty."]);
    expect(android).not.toContain("widget");
    const ios = testerBrief(type, { platform: "ios" });
    expect(part(ios, 1)).toEqual(["- Put one item into the cart.", "- Open the cart from a widget."]);
    expect(part(ios, 2)).toEqual(["- A total that is not the sum of its items.", "- A cart that a widget opens empty."]);
    expect(ios).not.toContain("notification opens");
    // A type written for one platform has that platform's lines without the flag.
    const iosOnly = parseTesterType(yaml("platforms: [ios]\nios:\n  mission:\n    - Open the cart from a widget."));
    expect(part(testerBrief(iosOnly), 1)).toEqual(["- Put one item into the cart.", "- Open the cart from a widget."]);
  });

  it("refuses lines for a platform the type is not written for: no brief could show them", () => {
    expect(refusal(yaml(`platforms: [ios]\n${blocks}`)).message).toBe("Invalid tester type shopper.yaml: android: This type is written for ios only, so its lines for android could never be shown");
    expect(refusal(yaml("platforms: [android]\nios:\n  finding:\n    - A cart that a widget opens empty.")).message).toBe("Invalid tester type shopper.yaml: ios: This type is written for android only, so its lines for ios could never be shown");
    expect(parseTesterType(yaml(`platforms: [ios, android]\n${blocks}`)).android?.mission).toEqual(["Open the cart from a notification."]);
    expect(parseTesterType(yaml("platforms: [android]\nandroid:\n  finding:\n    - A cart that a notification opens empty.")).android?.finding).toHaveLength(1);
  });

  it("with no platform the brief holds both platforms' lines, each under a plain heading, after the type's own", () => {
    const type = parseTesterType(yaml(blocks), { filename: "shopper.yaml" });
    const brief = testerBrief(type);
    expect(part(brief, 1)).toEqual(["- Put one item into the cart.", "On Android only:", "- Open the cart from a notification.", "On iOS only:", "- Open the cart from a widget."]);
    expect(part(brief, 2)).toEqual(["- A total that is not the sum of its items.", "On Android only:", "- A cart that a notification opens empty.", "On iOS only:", "- A cart that a widget opens empty."]);
    // A block with findings only puts no heading into the mission.
    const one = testerBrief(parseTesterType(yaml("ios:\n  finding:\n    - A cart that a widget opens empty.")));
    expect(part(one, 1)).toEqual(["- Put one item into the cart."]);
    expect(part(one, 2)).toEqual(["- A total that is not the sum of its items.", "On iOS only:", "- A cart that a widget opens empty."]);
  });

  it("a block adds its lines and changes nothing else of a brief, and a list shows no line of a block", () => {
    const type = parseTesterType(yaml(`variant: dark-largest\n${blocks}`), { filename: "shopper.yaml" });
    const { android: _android, ios: _ios, ...bare } = type;
    for (const platform of ["android", "ios"] as const) {
      const without = testerBrief(type, { appId: "dev.tapdance.demo", platform }).split("\n").filter((l) => !/notification|widget/.test(l));
      expect(without.join("\n"), platform).toBe(testerBrief(bare, { appId: "dev.tapdance.demo", platform }));
    }
    expect(testerBrief(type).split("\n").filter((l) => !/notification|widget|^On (Android|iOS) only:$/.test(l)).join("\n")).toBe(testerBrief(bare));
    expect(Object.keys(testerTypeSummary({ ...type, source: "project", path: "/p/tapdance-testers/shopper.yaml" })).sort()).toEqual(["budget", "name", "path", "source", "title", "variant"]);
  });

  it("of the built-in types only interrupted and security have such lines: the others print no heading for a platform, and exactly the lines of their files", async () => {
    const types = await builtInTesterTypes();
    expect(types.filter((t) => t.android !== undefined || t.ios !== undefined).map((t) => t.name)).toEqual(["interrupted", "security"]);
    for (const type of types.filter((t) => t.name !== "security" && t.name !== "interrupted")) {
      for (const brief of [testerBrief(type), ...(type.platforms ?? (["android", "ios"] as const)).map((platform) => testerBrief(type, { appId: "dev.tapdance.demo", platform }))]) {
        expect(brief, type.name).not.toMatch(/^On (Android|iOS) only:$/m);
        expect(part(brief, 1), type.name).toEqual(type.mission.map((l) => `- ${l}`));
        expect(part(brief, 2), type.name).toEqual(type.finding.map((l) => `- ${l}`));
      }
    }
  });
});

describe("the built-in type security", () => {
  const load = async () => (await builtInTesterTypes()).find((t) => t.name === "security")!;

  it("runs on both platforms, names no device variant, and has lines for both platforms and lines for each", async () => {
    const security = await load();
    expect(security.platforms).toBeUndefined();
    expect(security.variant).toBeUndefined();
    for (const block of [security.android, security.ios]) {
      expect(block?.mission?.length).toBeGreaterThanOrEqual(2);
      expect(block?.finding?.length).toBeGreaterThanOrEqual(1);
    }
    for (const platform of ["android", "ios"] as const) {
      const [mine, other] = platform === "android" ? [security.android!, security.ios!] : [security.ios!, security.android!];
      const brief = testerBrief(security, { appId: "dev.tapdance.demo", platform });
      for (const line of [...security.mission, ...security.finding, ...mine.mission!, ...mine.finding!]) expect(brief, platform).toContain(`- ${line}`);
      // A line both platforms have in the same words (where a pulled file stays) is in each brief.
      for (const line of [...other.mission!, ...other.finding!].filter((l) => !mine.mission!.includes(l))) expect(brief, platform).not.toContain(line);
      expect(brief, platform).not.toMatch(/^On (Android|iOS) only:$/m);
    }
    const both = testerBrief(security);
    for (const line of [...security.mission, ...security.finding, ...security.android!.mission!, ...security.android!.finding!, ...security.ios!.mission!, ...security.ios!.finding!]) expect(both).toContain(`- ${line}`);
    expect(both.split("\n").filter((l) => /^On (Android|iOS) only:$/.test(l))).toEqual(["On Android only:", "On iOS only:", "On Android only:", "On iOS only:"]);
  });

  it("says what it is and what it is not: the user's own app, no penetration test, no proof, no traffic and no root or jailbreak detection", async () => {
    const mission = (await load()).mission.join(" ");
    expect(mission).toContain("your user's own app, on an emulator or a simulator");
    expect(mission).toContain("not a penetration test");
    expect(mission).toContain("a session with no finding is no proof that the app is secure");
    expect(mission).toContain("no proxy, no certificate check");
    expect(mission).toContain("root or jailbreak detection");
  });

  it("keeps a secret out of everything the session writes, and says where the test account's password ends up", async () => {
    const security = await load();
    const line = security.mission.find((l) => l.includes("A secret you find"))!;
    expect(line).toContain("A secret you find goes into no report, finding, note or scenario file: name its kind, where it was and its length, never the value.");
    expect(line).toContain("The scenario file holds its password as typed: tell your user.");
    // No other line asks for the content of what a call returned.
    const all = [...security.mission, ...security.android!.mission!, ...security.ios!.mission!].join(" ");
    expect(all).not.toMatch(/write the answer down|masked/);
    // What was on the clipboard before the session is not the app's, and may be the user's own.
    expect(all).toContain("Count only what is new since the first read, which may be your user's own.");
    expect(all).toContain("That call returns the clipboard's content to you: keep it out of everything you write, your messages to your user included. Of new content, note its kind and its length.");
    // The redaction of printed secrets reads "secret: <word>" as one: the call's name does not follow such a word.
    expect(all).toContain('Read the clipboard with clipboard {"action":"get"}  (shell: tapdance device clipboard get) before the sign-in');
    for (const line of [...security.mission, ...security.finding, ...security.android!.mission!, ...security.android!.finding!, ...security.ios!.mission!, ...security.ios!.finding!]) expect(redactSecrets(line)).toBe(line);
    // A file a call pulled is kept by Tapdance, on both platforms.
    for (const block of [security.android!, security.ios!]) expect(block.mission!.join(" ")).toContain("A pulled file is written into this session's artifacts on your machine (the answer gives its path) and stays there after the session: delete it once you have read it, or tell your user where it is.");
    expect(security.finding.join(" ")).toContain("on the clipboard that was not there at the first read");
  });

  it("a start by intent is no step of a scenario, and the Android lines say what that means for the replay and the finding", async () => {
    const security = await load();
    const scenario = (launch: string) => `name: x\nsteps:\n  - launch_app: ${launch}\n`;
    expect(parseScenario(scenario("{ app_id: com.example.app, url: 'example://account' }")).steps).toHaveLength(1);
    expect(() => parseScenario(scenario("{ app_id: com.example.app, intent: { component: com.example.app/.AccountActivity } }"))).toThrow(/intent/);
    const line = security.android!.mission!.find((l) => l.includes("start by intent"))!;
    expect(line).toContain("The replay does not repeat a start by intent: a scenario's launch_app step has no intent.");
    // Over MCP every screenshot is a checkpoint, with a note or without one.
    expect(line).toContain("Leave that start out of the scenario file, take no screenshot at such an activity, add its finding with no checkpoint");
    expect(security.ios!.mission!.join(" ")).not.toContain("intent");
  });

  it("a platform's lines are printed after the type's own, so the ones that need the sign-in say to do them before signing out", async () => {
    const security = await load();
    const own = security.mission.findIndex((l) => l.startsWith("Last on the device, after every line below that begins Before you sign out: sign out. Then in turn: "));
    expect(own).toBeGreaterThan(security.mission.findIndex((l) => l.startsWith("Sign in ")));
    // In print the platform's lines are below that line, on each platform and with none.
    for (const platform of ["android", "ios", undefined] as const) {
      const lines = testerBrief(security, platform ? { platform } : {}).split("\n");
      const signOut = lines.findIndex((l) => l.startsWith("- Last on the device, after every line below that begins Before you sign out: sign out."));
      const before = lines.flatMap((l, i) => (l.startsWith("- Before you sign out, ") ? [i] : []));
      expect(before.length, platform).toBeGreaterThanOrEqual(1);
      for (const i of before) expect(i, platform).toBeGreaterThan(signOut);
      expect(lines.filter((l) => /^- Sign out\b/.test(l)), platform).toEqual([]);
    }
    for (const block of [security.android!, security.ios!]) {
      expect(block.mission!.join(" ")).not.toContain("After the sign-in");
      expect(block.mission!.filter((l) => l.startsWith("Before you sign out, ")).length).toBeGreaterThanOrEqual(1);
    }
  });

  it("the app switcher's picture is a line for Android only: on the iOS simulator the key did not show the switcher", async () => {
    const security = await load();
    expect([...security.mission, ...security.finding, ...security.ios!.mission!, ...security.ios!.finding!].join(" ")).not.toMatch(/app switcher|app_switcher/);
    expect(security.android!.mission!.filter((l) => l.startsWith("Before you sign out, ") && l.includes("open the app switcher") && l.includes("take a screenshot"))).toHaveLength(1);
    expect(security.android!.finding!.filter((l) => l.includes("on the app's card in the app switcher"))).toHaveLength(1);
    // Leaving the app and coming back after the sign-out is done with calls both platforms have.
    expect(security.mission.find((l) => l.includes(": sign out. Then in turn: "))).toContain("press Home and return to the app with launch_app");
  });

  it("what the emulator's shell answers is read as text: an error of a provider's query has exit code 0, and a build that is not debuggable lists nothing", async () => {
    const android = (await load()).android!.mission!;
    const answer = android.find((l) => l.includes("Could not find provider"))!;
    expect(answer).toContain("not its exit code");
    expect(answer).toContain("Row:");
    expect(answer).toMatch(/permission error is no finding/);
    // The app's own folder is listed first: it needs no folder to exist.
    const list = android.find((l) => l.includes("run-as"))!;
    expect(list).toContain('device_shell {"command":"run-as com.example.app ls"}  (shell: tapdance device shell "run-as com.example.app ls")');
    expect(list).not.toMatch(/ls shared_prefs files databases/);
    // The answer a build that is not debuggable gives, and what it means for the pull.
    expect(android[android.indexOf(list) + 1]).toBe("An answer package not debuggable to that call means this build is not debuggable (a debug-signed build is not always one): the listing and the pull are then not tried.");
  });

  it("says what is not tried: a refused call, and a line that needs what this app does not have", async () => {
    const second = (await load()).mission[1]!;
    expect(second).toContain("A refused call (");
    expect(second).toContain("neither is a line that needs what this app does not have (a sign-out, a link, an exported activity, a provider): name each such line in your report as not tried.");
  });

  it("a result of a check that names nothing found is nothing to judge", async () => {
    expect((await load()).mission.find((l) => l.includes("build_declarations"))).toContain("An info result that names nothing found is nothing to judge;");
  });

  it("a file an iOS app did not write is no finding", async () => {
    expect((await load()).ios!.mission!.join(" ")).toContain("An answer that the file does not exist means the app wrote no such file: no finding.");
  });

  it("the device commands it sends through the emulator's shell are only for Android, and no line names a call for a backup, a service or a receiver", async () => {
    const security = await load();
    const shared = [...security.mission, ...security.finding, ...security.ios!.mission!, ...security.ios!.finding!].join(" ");
    expect(shared).not.toContain("device_shell");
    const all = `${shared} ${[...security.android!.mission!, ...security.android!.finding!].join(" ")}`;
    expect(all).not.toMatch(/adb backup|bu backup|bmgr|am broadcast|start-service|startservice/);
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
      const platform = "ios";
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

  it("a brief printed for a platform names its scenario file and its run folder by that platform, in every line that has them; with no platform given the names have none", () => {
    for (const platform of ["android", "ios"] as const) {
      const brief = testerBrief(TYPE, { platform });
      expect(brief).toContain(`Save the session as a scenario file in the project, tester-shopper-${platform}.scenario.yaml.`);
      expect(brief).toContain(`run_scenario {"path":"tester-shopper-${platform}.scenario.yaml","out":"runs/tester-shopper-${platform}"}  (shell: tapdance run tester-shopper-${platform}.scenario.yaml --out runs/tester-shopper-${platform})`);
      expect(brief).toContain(`"checkpoint":"<the note>","run":"runs/tester-shopper-${platform}"}`);
      expect(brief).toContain(`--checkpoint "<the note>" --run runs/tester-shopper-${platform})`);
      // No line is left with the name that has no platform.
      expect(brief.split("tester-shopper")).toHaveLength(8);
      expect(brief.split(`tester-shopper-${platform}`)).toHaveLength(8);
      // The scenario's own name is the type's, on either platform.
      expect(brief).toContain("      name: tester shopper\n");
    }
    // With no platform given: the names as they were, also for a type whose file names one platform.
    for (const type of [TYPE, { ...TYPE, platforms: ["ios"] as Array<"ios"> }]) {
      const brief = testerBrief(type, { appId: "dev.tapdance.demo" });
      expect(brief).toContain("Save the session as a scenario file in the project, tester-shopper.scenario.yaml.");
      expect(brief).toContain('run_scenario {"path":"tester-shopper.scenario.yaml","out":"runs/tester-shopper"}  (shell: tapdance run tester-shopper.scenario.yaml --out runs/tester-shopper)');
      expect(brief).toContain('"checkpoint":"<the note>","run":"runs/tester-shopper"}');
      expect(brief).not.toMatch(/tester-shopper-(android|ios)/);
    }
  });

  it("refuses a platform the type or its variant cannot run on, and says both ways when no platform is given", () => {
    expect(() => testerBrief({ ...TYPE, platforms: ["android"] }, { platform: "ios" })).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringContaining("shopper") }));
    // reduced-motion runs on both: the brief reads, sets and puts back the animations, and none says Android only.
    for (const platform of ["ios", "android", undefined] as const) {
      const still = testerBrief({ ...TYPE, variant: "reduced-motion" }, platform ? { platform } : {});
      expect(still, platform).toContain("  animations (Android: the animation scales; iOS simulator: Reduce Motion, which is on when the animations are off):");
      expect(still, platform).toContain('read  set_device_setting {"name":"animations"}  (shell: tapdance device setting animations)');
      expect(still, platform).toContain('set   set_device_setting {"name":"animations","value":"off"}  (shell: tapdance device setting animations off)');
      expect(still.slice(still.indexOf("At the end, put back")), platform).toContain(`set_device_setting {"name":"animations","value":"<what the read said>"}`);
      // The one "Android only" of a brief is in its key list, of the app_switcher key.
      expect(still.replace("app_switcher (Android only)", "app_switcher"), platform).not.toMatch(/Android only|no switch for/);
    }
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
    expect(names()).toEqual(expect.arrayContaining(["text-size", "high-contrast", "orientation", "animations", "language (iOS)"]));
    expect(DEVICE_SETTING_READS.map((s) => s.name as string)).not.toContain("airplane");
    expect(DEVICE_SETTING_READS.map((s) => s.name as string)).not.toContain("appearance");
    // The animations have a read on both platforms: on an iOS simulator it is Reduce Motion.
    expect(names("ios")).toContain("animations");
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
      '  swipe {"direction":"down"}  (shell: tapdance ui swipe --direction down): up, down, left or right, the way the finger moves. A swipe up brings what is below onto the screen. A reply names the swipe first and may name a scroll after it, which is the same move seen from the content: a swipe up is a scroll down, a swipe left a scroll right.',
    );
    expect(brief).not.toContain("up scrolls the content down");
  });
});

// What sessions that each followed one built-in type's brief on a device wrote about the brief's own text: each is a line of the brief.
describe("what sessions said of a brief's own lines", () => {
  const filled = { appId: "dev.tapdance.demo", platform: "android" } as const;
  const builtIn = async (name: string) => (await builtInTesterTypes()).find((t) => t.name === name)!;
  const lines = (brief: string) => brief.split("\n");

  it("the wait has a line of its own after the swipe's, which ends with its own sentence", () => {
    const brief = lines(testerBrief(TYPE, filled));
    const swipe = brief.findIndex((l) => l.startsWith('  swipe {"direction":"down"}'));
    expect(brief[swipe]).toMatch(/a swipe left a scroll right\.$/);
    expect(brief[swipe + 1]).toBe(
      '  wait_for {"text":"Welcome"}  (shell: tapdance ui wait --text "Welcome"): waits until that text is on the screen. With absent (--absent) in place of text it waits until a text is gone, with stable (--stable) until the screen stops changing.',
    );
    expect(brief.filter((l) => l.includes("wait_for"))).toHaveLength(1);
  });

  it("interrupted stays away some seconds after Home and in the app switcher, before it comes back; on iOS, where the app switcher key is refused, it presses Home in its place", async () => {
    const interrupted = await builtIn("interrupted");
    expect(interrupted.mission[1]).toBe("Press Home, stay away about 5 seconds, then start the app again without a relaunch, and check that everything is where you left it.");
    const switcher = "Open the app switcher, stay away about 5 seconds, then come back, once with a dialog open and once with the keyboard open.";
    const home = "Press Home, stay away about 5 seconds, then start the app again without a relaunch, once with a dialog open and once with the keyboard open.";
    expect(interrupted.mission).toHaveLength(5);
    expect(interrupted.android).toEqual({ mission: [switcher] });
    expect(interrupted.ios).toEqual({ mission: [home] });
    const mission = (platform?: "android" | "ios") => {
      const brief = lines(testerBrief(interrupted, platform ? { appId: "dev.tapdance.demo", platform } : {}));
      return brief.slice(brief.indexOf(`- ${interrupted.mission[0]}`), brief.indexOf(`- ${interrupted.finding[0]}`) - 1).slice(5);
    };
    expect(mission("android")[0]).toBe(`- ${switcher}`);
    expect(mission("ios")[0]).toBe(`- ${home}`);
    expect(testerBrief(interrupted, { appId: "dev.tapdance.demo", platform: "ios" })).not.toMatch(/app switcher/i);
    expect(testerBrief(interrupted, { appId: "dev.tapdance.demo", platform: "android" })).not.toContain(home);
    // With no platform the line of each platform is under its heading, the Android one in the words it had.
    expect(mission().slice(0, 4)).toEqual(["On Android only:", `- ${switcher}`, "On iOS only:", `- ${home}`]);
  });

  it("the key list of every brief says that app_switcher is for Android only", async () => {
    for (const platform of ["android", "ios", undefined] as const) {
      const brief = testerBrief(await builtIn("first-run"), platform ? { appId: "dev.tapdance.demo", platform } : {});
      expect(lines(brief).filter((l) => l.includes("app_switcher")), String(platform)).toEqual([expect.stringMatching(/: back, home, enter, dismiss_keyboard or app_switcher \(Android only\)$/)]);
    }
  });

  it("says once, for every type, that the replay's verdict can come from a check that is not about what was tested, and to name what decided it", async () => {
    for (const type of await builtInTesterTypes()) {
      const brief = testerBrief(type, { appId: "dev.tapdance.demo" });
      const replay = lines(brief).find((l) => l.startsWith("c. Replay it on this device"))!;
      expect(replay.endsWith(
        " A FAIL or an UNSURE is an answer: report it as it is. A check that is about something else than what you tested can decide it (a crash, a fault line in the app's log, the accessibility audit of a checkpoint): say in your report which step or check decided it.",
      ), type.name).toBe(true);
      expect(brief.split("which step or check decided it"), type.name).toHaveLength(2);
    }
  });

  it("in-a-hurry closes a hint, a tour and a dialog the quickest way that agrees to nothing, so that its two halves say one thing", async () => {
    const inAHurry = await builtIn("in-a-hurry");
    expect(inAHurry.mission[3]).toBe("Skip everything that can be skipped: leave optional fields empty, and close each hint, tour and dialog the quickest way that does not agree to something: a Skip, a No or a Close, also when a Yes comes first.");
    expect(testerBrief(inAHurry)).not.toContain("the first way it offers");
  });

  it("odd-input says what a kind of value is: one of the three lines of values that follow", async () => {
    const oddInput = await builtIn("odd-input");
    expect(oddInput.mission[1]).toBe(
      "The budget does not cover every value in every field: in each field try one value of each kind first (a kind is one of the next three lines: text; numbers, amounts and dates; email and web addresses), then the others while the budget lasts.",
    );
    expect(oddInput.mission.slice(2, 5).map((l) => l.split(":")[0]!.split(",")[0])).toEqual(["Text", "Numbers", "Email and web addresses"]);
  });

  it("says how the scenario file names a control with neither text nor id: by a point, as a tap step takes it and inspect gives it, and that it is worth a finding", () => {
    const brief = testerBrief(TYPE, filled);
    const said = "Name targets by text or id: a ref does not outlive its screen. A control with neither is tapped at a point, with a step such as tap: { x: 200, y: 640 } (the middle of the bounds inspect_screen gives it; shell: tapdance ui inspect --bounds), and is itself worth a finding. For example:";
    expect(lines(brief).find((l) => l.startsWith("b. Save the session"))!.endsWith(said)).toBe(true);
    // The step as the brief writes it is one the parser reads.
    expect(parseScenario("name: point\nsteps:\n  - tap: { x: 200, y: 640 }\n", { filename: "point.yaml" }).steps.map((step) => [step.action, step.args])).toEqual([["tap", { x: 200, y: 640 }]]);
  });
});
