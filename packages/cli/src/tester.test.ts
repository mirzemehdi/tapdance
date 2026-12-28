// No device here: `tapdance tester` reads files and prints text. The CLI is the built one, started in a folder a test made.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TOOLS } from "@tapdance/mcp";
import { MATRIX_VARIANT_NAMES, STEP_ACTIONS, builtInTesterTypes, deviceCommands, listPersonas, personaBrief, testerBrief, testerVariantProblem, type CheckId } from "@tapdance/sdk";
import { CONTAINER_PATH } from "./guard/rules.js";

const cli = fileURLToPath(new URL("../dist/main.js", import.meta.url));

function tapdance(args: string[], cwd = mkdtempSync(join(tmpdir(), "td-tester-cwd-"))) {
  const r = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    env: { PATH: process.env["PATH"] ?? "", TAPDANCE_HOME: mkdtempSync(join(tmpdir(), "td-tester-home-")), TAPDANCE_SESSION_ID: "tester-test" },
    encoding: "utf8",
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

const OWN = ["name: first-run", "title: Our own first run", "variant: dark-default", "mission:", "  - Sign up with the test account.", "finding:", "  - A sign-up that does not end on the home screen.", "budget: { minutes: 5 }", ""].join("\n");

describe("tapdance tester (built CLI, no device)", () => {
  it("list: every type with its title, its variant and where it comes from; --json has the same and the project's folder", () => {
    const cwd = mkdtempSync(join(tmpdir(), "td-tester-cwd-"));
    const text = tapdance(["tester", "list"], cwd);
    expect(text.code, text.stderr).toBe(0);
    expect(text.stdout).toMatch(/^first-run\s+A person who opens the app for the first time\s+–\s+both\s+built in$/m);
    expect(text.stdout).toMatch(/^reads-everything\s+.*\s+light-largest\s+both\s+built in$/m);
    // The platforms are a column: the refusal of a platform points here for them.
    expect(text.stdout).toMatch(/^offline\s+.*\s+–\s+android\s+built in$/m);
    const listed = JSON.parse(tapdance(["--json", "tester", "list"], cwd).stdout) as { folder: string; testerTypes: Array<Record<string, unknown>> };
    expect(listed.folder).toMatch(/tapdance-testers$/);
    expect(listed.testerTypes).toHaveLength(11);
    expect(listed.testerTypes.find((t) => t["name"] === "reads-everything")).toEqual({
      name: "reads-everything",
      title: "A person who reads every word, at the largest text size",
      variant: "light-largest",
      budget: { steps: 60, minutes: 20 },
      source: "built-in",
    });
    expect(listed.testerTypes.find((t) => t["name"] === "offline")).toMatchObject({ platforms: ["android"] });
  });

  it("a type in the project's tapdance-testers folder replaces the built-in one of its name, and the list says so", () => {
    const cwd = mkdtempSync(join(tmpdir(), "td-tester-cwd-"));
    mkdirSync(join(cwd, "tapdance-testers"));
    writeFileSync(join(cwd, "tapdance-testers", "first-run.yaml"), OWN);
    const text = tapdance(["tester", "list"], cwd);
    expect(text.stdout).toMatch(/^first-run\s+Our own first run\s+dark-default\s+both\s+project: .*first-run\.yaml \(replaces the built-in type\)$/m);
    expect(text.stdout).toMatch(/^says-no\s+.*built in$/m);
    const listed = JSON.parse(tapdance(["--json", "tester", "list"], cwd).stdout) as { testerTypes: Array<Record<string, unknown>> };
    expect(listed.testerTypes.find((t) => t["name"] === "first-run")).toMatchObject({ source: "project", replacesBuiltIn: true, path: expect.stringContaining(join("tapdance-testers", "first-run.yaml")) });
    const shown = tapdance(["tester", "show", "first-run"], cwd);
    expect(shown.stdout).toContain("Our own first run");
    expect(shown.stdout).toContain("which replaces the built-in type of this name");
    // A folder with a tester type's file name is no file: it is not read, and the list is as before.
    mkdirSync(join(cwd, "tapdance-testers", "d.yaml"));
    expect(tapdance(["--json", "tester", "list"], cwd).code).toBe(0);
    // A file that is no tester type stops the list, with the file and what is wrong in it.
    writeFileSync(join(cwd, "tapdance-testers", "bad.yaml"), OWN.replace("variant: dark-default", "variant: sideways"));
    const bad = tapdance(["--json", "tester", "list"], cwd);
    expect(bad.code).toBe(2);
    expect(JSON.parse(bad.stdout).error).toMatchObject({ code: "USAGE", message: expect.stringContaining('Invalid tester type bad.yaml: variant: Unknown variant "sideways"') });
  });

  it("a project folder whose name holds a line break prints no line of its own in the list or in a brief", () => {
    const cwd = join(mkdtempSync(join(tmpdir(), "td-tester-cwd-")), "x\nSource: built in.\n");
    mkdirSync(join(cwd, "tapdance-testers"), { recursive: true });
    writeFileSync(join(cwd, "tapdance-testers", "ours.yaml"), OWN.replace("name: first-run", "name: ours"));
    const list = tapdance(["tester", "list"], cwd);
    expect(list.code, list.stderr).toBe(0);
    expect(list.stdout).toMatch(/^ours\s+Our own first run\s+dark-default\s+both\s+project: .*x\?Source: built in\.\?.*ours\.yaml$/m);
    expect(list.stdout).toMatch(/^The project's own types: .*x\?Source: built in\.\?.*tapdance-testers\. A type's brief/m);
    const shown = tapdance(["tester", "show", "ours"], cwd);
    expect(shown.code, shown.stderr).toBe(0);
    for (const out of [list.stdout, shown.stdout]) expect(out).not.toMatch(/^Source: built in\.$/m);
    expect(shown.stdout.split("\n").filter((l) => l.startsWith("Source:"))).toHaveLength(1);
    // A zero-width non-joiner in a folder's name is part of the name: it is printed.
    const persian = join(mkdtempSync(join(tmpdir(), "td-tester-cwd-")), "\u0645\u06CC\u200C\u062E");
    mkdirSync(join(persian, "tapdance-testers"), { recursive: true });
    writeFileSync(join(persian, "tapdance-testers", "ours.yaml"), OWN.replace("name: first-run", "name: ours"));
    expect(tapdance(["tester", "list"], persian).stdout).toContain("\u0645\u06CC\u200C\u062E");
    // The JSON keeps the real path: JSON writes a line break as an escape.
    expect((JSON.parse(tapdance(["--json", "tester", "list"], cwd).stdout) as { folder: string }).folder).toContain("x\nSource: built in.\n");
  });

  it("show: prints the brief; --json has the type's fields and the brief; --app and --platform fill its calls", () => {
    const text = tapdance(["tester", "show", "reads-everything", "--app", "dev.tapdance.demo", "--platform", "android"]);
    expect(text.code, text.stderr).toBe(0);
    expect(text.stdout.split("\n")[0]).toBe("Tester type: reads-everything");
    expect(text.stdout).toContain("tapdance app launch dev.tapdance.demo --relaunch");
    // --platform is in the names of the scenario file and the run folder; without it they have no such part.
    expect(text.stdout).toContain("tapdance run tester-reads-everything-android.scenario.yaml --out runs/tester-reads-everything-android)");
    expect(tapdance(["tester", "show", "reads-everything", "--app", "dev.tapdance.demo"]).stdout).toContain("tapdance run tester-reads-everything.scenario.yaml --out runs/tester-reads-everything)");
    const shown = JSON.parse(tapdance(["--json", "tester", "show", "reads-everything", "--app", "dev.tapdance.demo", "--platform", "android"]).stdout) as { testerType: Record<string, unknown>; app?: string; platform?: string; brief: string };
    expect(shown.testerType).toMatchObject({ name: "reads-everything", variant: "light-largest", source: "built-in", budget: { steps: 60, minutes: 20 }, mission: expect.any(Array), finding: expect.any(Array) });
    expect([shown.app, shown.platform]).toEqual(["dev.tapdance.demo", "android"]);
    expect(`${shown.brief}\n`).toBe(text.stdout);
    const plain = JSON.parse(tapdance(["--json", "tester", "show", "first-run"]).stdout) as Record<string, unknown>;
    expect(Object.keys(plain)).toEqual(["testerType", "brief"]);
  });

  it("the docs page shows a whole brief as the command prints it, and names every built-in type", async () => {
    const page = readFileSync(fileURLToPath(new URL("../../../docs/tester-types.md", import.meta.url)), "utf8");
    const printed = tapdance(["tester", "show", "reads-everything", "--app", "dev.tapdance.demo", "--platform", "android"]).stdout;
    expect(page).toContain(`prints:\n\n\`\`\`text\n${printed}\`\`\`\n`);
    for (const type of await builtInTesterTypes()) expect(page, type.name).toContain(`| \`${type.name}\` | ${type.title} | ${type.variant ? `\`${type.variant}\`` : "none"} | ${type.platforms ? "Android" : "both"} |`);
  });

  it("show: an unknown name, a bad platform, a bad app id and a platform the type cannot run on are refused", () => {
    const unknown = tapdance(["--json", "tester", "show", "nobody"]);
    expect(unknown.code).toBe(2);
    expect(JSON.parse(unknown.stdout).error).toMatchObject({ code: "USAGE", message: expect.stringContaining("first-run"), hint: expect.stringContaining("tapdance tester list") });
    const platform = tapdance(["--json", "tester", "show", "first-run", "--platform", "windows"]);
    expect([platform.code, JSON.parse(platform.stdout).error.message]).toEqual([2, expect.stringContaining("--platform")]);
    expect(tapdance(["--json", "tester", "show", "first-run", "--app", "not an id"]).code).toBe(2);
    const ios = tapdance(["--json", "tester", "show", "offline", "--platform", "ios"]);
    expect([ios.code, JSON.parse(ios.stdout).error]).toEqual([8, expect.objectContaining({ code: "NOT_SUPPORTED", hint: "`tapdance tester list` shows the platforms of each type." })]);
  });

  // What the CLI prints goes through the redaction of secrets, which reads "secret: <word>" as a secret: a brief's line must not be worded that way.
  it("what the built CLI prints of every built-in brief keeps every word: nothing of it is taken for a secret and replaced", async () => {
    const cwd = mkdtempSync(join(tmpdir(), "td-tester-cwd-"));
    const shown = (args: string[]): string => {
      const r = tapdance(args, cwd);
      expect(r.code, `${args.join(" ")}: ${r.stderr}`).toBe(0);
      expect(r.stdout, args.join(" ")).not.toContain("[REDACTED]");
      return r.stdout;
    };
    for (const type of await builtInTesterTypes()) {
      for (const platform of type.platforms ?? (["android", "ios"] as const)) shown(["tester", "show", type.name, "--app", "dev.tapdance.demo", "--platform", platform]);
    }
    for (const persona of await listPersonas(join(cwd, "tapdance-personas"), join(cwd, "tapdance-testers"))) {
      for (const platform of persona.platforms ?? (["android", "ios"] as const)) shown(["persona", "show", persona.name, "--app", "dev.tapdance.demo", "--platform", platform]);
    }
    // The type whose lines talk about secrets, in every form it is printed in.
    const call = 'clipboard {"action":"get"}  (shell: tapdance device clipboard get)';
    for (const args of [["tester", "show", "security"], ["tester", "show", "security", "--platform", "android"], ["tester", "show", "security", "--platform", "ios"], ["persona", "show", "tries-to-get-in"]]) {
      expect(shown(args), args.join(" ")).toContain(call);
      expect((JSON.parse(shown(["--json", ...args])) as { brief: string }).brief, args.join(" ")).toContain(call);
    }
  }, 240_000);

  it("every built-in brief names only commands and flags the CLI has, and MCP tools the server has with arguments their schemas take", async () => {
    const help = new Map<string, string>();
    const helpOf = (path: string[]): string => {
      const key = path.join(" ");
      if (!help.has(key)) help.set(key, tapdance([...path, "--help"]).stdout);
      return help.get(key)!;
    };
    /** The subcommands of a command, from its --help; none for a command that takes arguments. */
    const children = (path: string[]): string[] =>
      (helpOf(path).split("Commands:")[1] ?? "")
        .split("\n")
        .flatMap((l) => /^\s{2}([a-z][a-z-]*)/.exec(l)?.[1] ?? [])
        .filter((name) => name !== "help");
    /** A command as the brief prints it, from after `tapdance ` to where the sentence around it goes on; quoted arguments are taken out. */
    const commandAt = (text: string, from: number): string => {
      let quoted = false;
      let command = "";
      for (let i = from; i < text.length; i++) {
        const c = text[i]!;
        if (c === '"') quoted = !quoted;
        else if (quoted) continue;
        else if (c === "\n" || c === ")" || c === "," || c === ";" || c === "`" || (c === ":" && text[i + 1] === " ")) break;
        else command += c;
      }
      return command.trim();
    };
    const tools = new Map(TOOLS.map((t) => [t.name, t]));
    // A snake_case word that starts like a tool (get_logs, launch_app) is meant as a tool or a scenario step, so it must be one.
    const verbs = new Set(TOOLS.filter((t) => t.name.includes("_")).map((t) => t.name.split("_")[0]!));
    // The id of a check in a run's report.json is a name of that file, not a tool.
    const checks: string[] = ["log_secrets", "password_fields", "build_declarations"] satisfies CheckId[];
    const bad: string[] = [];
    const seen = { commands: 0, flags: 0, calls: 0, parsed: 0 };
    const types = await builtInTesterTypes();
    const briefsOf = (type: (typeof types)[number]): string[] => {
      const briefs = [testerBrief(type), ...(type.platforms ?? (["android", "ios"] as const)).map((platform) => testerBrief(type, { appId: "dev.tapdance.demo", platform }))];
      // The same type on each device variant a type can name: every way a brief can set a device.
      for (const variant of MATRIX_VARIANT_NAMES.filter((name) => testerVariantProblem(name) === undefined)) briefs.push(testerBrief({ ...type, variant }, { appId: "dev.tapdance.demo", platform: "android" }));
      return briefs;
    };
    // A built-in persona's brief is held to the same: it has the lines of its types' briefs and some of its own.
    const nowhere = mkdtempSync(join(tmpdir(), "td-tester-cwd-"));
    const personas = (await listPersonas(join(nowhere, "personas"), join(nowhere, "testers"))).map((persona) => ({
      name: persona.name,
      briefs: [personaBrief(persona, types), ...(persona.platforms ?? (["android", "ios"] as const)).map((platform) => personaBrief(persona, types, { appId: "dev.tapdance.demo", platform }))],
    }));
    for (const type of [...types.map((t) => ({ name: t.name, briefs: briefsOf(t) })), ...personas]) {
      for (const brief of type.briefs) {
        for (const m of brief.matchAll(/(?<![\w@/.-])tapdance /g)) {
          seen.commands += 1;
          const command = commandAt(brief, m.index + m[0].length);
          const path: string[] = [];
          for (const word of command.split(" ")) {
            const kids = children(path);
            if (kids.length === 0 || !/^[a-z][a-z-]*$/.test(word)) break; // the rest are arguments
            if (!kids.includes(word)) {
              bad.push(`${type.name}: tapdance ${[...path, word].join(" ")}`);
              break;
            }
            path.push(word);
          }
          for (const [flag] of command.matchAll(/--[a-z][a-z-]*/g)) {
            seen.flags += 1;
            if (!new RegExp(`(^|[\\s,])${flag}(?=[\\s,<]|$)`, "m").test(helpOf(path))) bad.push(`${type.name}: tapdance ${path.join(" ")} has no ${flag}`);
          }
        }
        // A call is written as `tool {arguments}`. With the app and the platform filled in, the arguments are ones the tool's schema takes.
        const filled = !brief.includes("<the app's id>");
        for (const m of brief.matchAll(/\b([a-z]+(?:_[a-z]+)*) (\{(?:[^{}\n]|\{[^{}\n]*\})*\})/g)) {
          seen.calls += 1;
          const tool = tools.get(m[1]!);
          if (!tool) bad.push(`${type.name}: no MCP tool ${m[1]}`);
          else if (filled) {
            seen.parsed += 1;
            const parsed = tool.input.safeParse(JSON.parse(m[2]!));
            if (!parsed.success) bad.push(`${type.name}: ${m[1]} ${m[2]}: ${parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`).join("; ")}`);
          }
        }
        for (const m of brief.matchAll(/\b([a-z]+)_[a-z_]+\b/g)) {
          if (verbs.has(m[1]!) && !tools.has(m[0]) && !(STEP_ACTIONS as string[]).includes(m[0]) && !checks.includes(m[0])) bad.push(`${type.name}: no MCP tool ${m[0]}`);
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
    // The patterns above must see the commands, the flags and the calls, or the check proves nothing.
    expect(seen.commands).toBeGreaterThan(500);
    expect(seen.flags).toBeGreaterThan(300);
    expect(seen.calls).toBeGreaterThan(300);
    expect(seen.parsed).toBeGreaterThan(200);
    expect(commandAt('ui type "a) b, c" --text "Email"): replaces', 0)).toBe("ui type  --text");
    expect(children(["device"])).toContain("setting");
    expect(helpOf(["ui", "inspect"])).toContain("--all");
    // A flag the command does not have, and an argument the tool does not take, are caught by the same checks.
    expect(/(^|[\s,])--every(?=[\s,<]|$)/m.test(helpOf(["ui", "inspect"]))).toBe(false);
    expect(tools.get("inspect_screen")!.input.safeParse({ every: true }).success).toBe(false);
    // A call with an object among its arguments is read whole, so the arguments inside it are held to the schema too.
    const security = testerBrief(types.find((t) => t.name === "security")!, { appId: "dev.tapdance.demo", platform: "android" });
    expect(security).toContain('launch_app {"app_id":"com.example.app","intent":{"component":"com.example.app/.AccountActivity"}}  (shell: tapdance app launch com.example.app --intent-component com.example.app/.AccountActivity)');
    expect(tools.get("launch_app")!.input.safeParse({ app_id: "com.example.app", intent: { part: "com.example.app/.AccountActivity" } }).success).toBe(false);
    // Each call the security type names beyond the list of tools is there in both forms.
    for (const call of ['clipboard {"action":"get"}  (shell: tapdance device clipboard get)', 'launch_app {"app_id":"com.example.app","url":"example://account"}  (shell: tapdance app launch com.example.app --url example://account)', 'pull_file {"app_id":"com.example.app","relative_path":"shared_prefs/session.xml"}  (shell: tapdance device pull --app com.example.app --path shared_prefs/session.xml)', 'device_shell {"command":"content query --uri content://com.example.app.provider/items"}  (shell: tapdance device shell "content query --uri content://com.example.app.provider/items")']) expect(security).toContain(call);
    // The paths in those lines are ones the code takes: a debuggable app's file on Android, and a file of an iOS app's container through a worker guard.
    const paths = (brief: string) => [...brief.matchAll(/"relative_path":"([^"]+)"/g)].map((m) => m[1]!);
    expect(paths(security)).toEqual(["shared_prefs/session.xml"]);
    for (const path of paths(security)) expect(deviceCommands.SANDBOX_PATH.test(path), path).toBe(true);
    const ios = paths(testerBrief(types.find((t) => t.name === "security")!, { appId: "dev.tapdance.demo", platform: "ios" }));
    expect(ios).toEqual(["Library/Preferences/com.example.app.plist"]);
    for (const path of ios) expect(CONTAINER_PATH.test(path), path).toBe(true);
    expect(deviceCommands.SANDBOX_PATH.test("shared_prefs/a/b/session.xml")).toBe(false);
    expect(CONTAINER_PATH.test("Caches/session.plist")).toBe(false);
  }, 120_000);
});
