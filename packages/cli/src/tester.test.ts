// No device here: `tapdance tester` reads files and prints text. The CLI is the built one, started in a folder a test made.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { TOOLS } from "@tapdance/mcp";
import { MATRIX_VARIANT_NAMES, STEP_ACTIONS, builtInTesterTypes, testerBrief } from "@tapdance/sdk";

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
    expect(text.stdout).toMatch(/^first-run\s+A person who opens the app for the first time\s+–\s+built in$/m);
    expect(text.stdout).toMatch(/^reads-everything\s+.*\s+light-largest\s+built in$/m);
    const listed = JSON.parse(tapdance(["--json", "tester", "list"], cwd).stdout) as { folder: string; testerTypes: Array<Record<string, unknown>> };
    expect(listed.folder).toMatch(/tapdance-testers$/);
    expect(listed.testerTypes).toHaveLength(10);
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
    expect(text.stdout).toMatch(/^first-run\s+Our own first run\s+dark-default\s+project: .*first-run\.yaml \(replaces the built-in type\)$/m);
    expect(text.stdout).toMatch(/^says-no\s+.*built in$/m);
    const listed = JSON.parse(tapdance(["--json", "tester", "list"], cwd).stdout) as { testerTypes: Array<Record<string, unknown>> };
    expect(listed.testerTypes.find((t) => t["name"] === "first-run")).toMatchObject({ source: "project", replacesBuiltIn: true, path: expect.stringContaining(join("tapdance-testers", "first-run.yaml")) });
    const shown = tapdance(["tester", "show", "first-run"], cwd);
    expect(shown.stdout).toContain("Our own first run");
    expect(shown.stdout).toContain("which replaces the built-in type of this name");
    // A file that is no tester type stops the list, with the file and what is wrong in it.
    writeFileSync(join(cwd, "tapdance-testers", "bad.yaml"), OWN.replace("variant: dark-default", "variant: sideways"));
    const bad = tapdance(["--json", "tester", "list"], cwd);
    expect(bad.code).toBe(2);
    expect(JSON.parse(bad.stdout).error).toMatchObject({ code: "USAGE", message: expect.stringContaining('Invalid tester type bad.yaml: variant: Unknown variant "sideways"') });
  });

  it("show: prints the brief; --json has the type's fields and the brief; --app and --platform fill its calls", () => {
    const text = tapdance(["tester", "show", "reads-everything", "--app", "dev.tapdance.demo", "--platform", "android"]);
    expect(text.code, text.stderr).toBe(0);
    expect(text.stdout.split("\n")[0]).toBe("Tester type: reads-everything");
    expect(text.stdout).toContain("tapdance app launch dev.tapdance.demo --relaunch");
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
    expect([ios.code, JSON.parse(ios.stdout).error.code]).toEqual([8, "NOT_SUPPORTED"]);
  });

  it("every built-in brief names only commands the CLI has and MCP tools the server has", async () => {
    const help = new Map<string, string[]>();
    /** The subcommands of a command, from its --help; none for a command that takes arguments. */
    const children = (path: string[]): string[] => {
      const key = path.join(" ");
      if (!help.has(key)) {
        const section = tapdance([...path, "--help"]).stdout.split("Commands:")[1] ?? "";
        help.set(key, section.split("\n").flatMap((l) => /^\s{2}([a-z][a-z-]*)/.exec(l)?.[1] ?? []).filter((name) => name !== "help"));
      }
      return help.get(key)!;
    };
    const tools = new Set(TOOLS.map((t) => t.name));
    // A snake_case word that starts like a tool (get_logs, launch_app) is meant as a tool or a scenario step, so it must be one.
    const verbs = new Set(TOOLS.filter((t) => t.name.includes("_")).map((t) => t.name.split("_")[0]!));
    const bad: string[] = [];
    let commands = 0;
    let calls = 0;
    for (const type of await builtInTesterTypes()) {
      const briefs = [testerBrief(type), ...(type.platforms ?? (["android", "ios"] as const)).map((platform) => testerBrief(type, { appId: "dev.tapdance.demo", platform }))];
      // The same type on each device variant of the table: every way a brief can set a device.
      for (const variant of MATRIX_VARIANT_NAMES) briefs.push(testerBrief({ ...type, variant }, { appId: "dev.tapdance.demo", platform: "android" }));
      for (const brief of briefs) {
        for (const m of brief.matchAll(/(?<![\w@/.-])tapdance((?: [a-z][a-z-]*){1,3})/g)) {
          commands += 1;
          const path: string[] = [];
          for (const word of m[1]!.trim().split(" ")) {
            const kids = children(path);
            if (kids.length === 0) break; // the rest are arguments
            if (!kids.includes(word)) {
              bad.push(`${type.name}: tapdance ${[...path, word].join(" ")}`);
              break;
            }
            path.push(word);
          }
        }
        // A call is written as `tool {arguments}`.
        for (const m of brief.matchAll(/\b([a-z]+(?:_[a-z]+)*) \{/g)) {
          calls += 1;
          if (!tools.has(m[1]!)) bad.push(`${type.name}: no MCP tool ${m[1]}`);
        }
        for (const m of brief.matchAll(/\b([a-z]+)_[a-z_]+\b/g)) {
          if (verbs.has(m[1]!) && !tools.has(m[0]) && !(STEP_ACTIONS as string[]).includes(m[0])) bad.push(`${type.name}: no MCP tool ${m[0]}`);
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
    // The patterns above must see the commands and the calls, or the check proves nothing.
    expect(commands).toBeGreaterThan(500);
    expect(calls).toBeGreaterThan(200);
    expect(children(["device"])).toContain("setting");
    expect(tools.has("add_finding") && tools.has("set_device_setting")).toBe(true);
  }, 120_000);
});
