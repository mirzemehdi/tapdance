import type { Command } from "commander";
import { TapdanceError, getPersona, getTesterType, listPersonas, listTesterTypes, loadConfig, personaBrief, personaSummary, personasDir, testerBrief, testerTypeSummary, testerTypesDir, type ListedTesterType, type Platform } from "@tapdance/sdk";
import { output, type GlobalOptions } from "./context.js";
import { dim, table } from "./output.js";

function platformArg(value: string): Platform {
  if (value === "android" || value === "ios") return value;
  throw new TapdanceError("USAGE", `--platform must be android or ios, not "${value}"`);
}

/** A path as the list prints it: a folder's name is the user's, so a line break, another control character or a character that reorders or hides text is not printed (the characters a tester type file's lines cannot hold). */
const plain = (path: string): string => path.replace(/[\p{Cc}\u2028\u2029\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C\uFEFF\u{E0000}-\u{E007F}]/gu, "?");

const from = (t: Pick<ListedTesterType, "source" | "path" | "replacesBuiltIn">, what = "type"): string => (t.source === "built-in" ? "built in" : `project: ${plain(t.path ?? "")}${t.replacesBuiltIn ? ` (replaces the built-in ${what})` : ""}`);

export function registerTesterCommands(program: Command, globals: () => GlobalOptions): void {
  const tester = program.command("tester").description("Tester types: one kind of person using an app, as a brief your agent follows. Tapdance runs no tester and calls no model");

  /** The project's own folder of tester types: beside the config file the command reads. */
  const folder = async (): Promise<string> => testerTypesDir(await loadConfig(globals().config ? { configPath: globals().config! } : {}));

  tester
    .command("list")
    .description("List the tester types: the built-in ones and the ones in the project's tapdance-testers folder, each with its title, its device variant, its platforms and where it comes from. Needs no device")
    .action(async () => {
      const out = output(globals());
      try {
        const dir = await folder();
        const types = await listTesterTypes(dir);
        out.result({ folder: dir, testerTypes: types.map(testerTypeSummary) }, () =>
          [table(types.map((t) => [t.name, t.title, t.variant ?? "–", t.platforms?.join(", ") ?? "both", from(t)])), dim(`The project's own types: ${plain(dir)}. A type's brief: tapdance tester show <name>`)].join("\n"),
        );
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });

  tester
    .command("show <name>")
    .description(
      "Print a tester type as a brief an agent follows: the mission, what counts as a finding, the device variant to set and to put back, the budget, how to record a finding and how to end. Tapdance enforces nothing of it but what the device commands in it set. Needs no device",
    )
    .option("--app <appId>", "the app under test (Android package or iOS bundle id), written into the brief's commands")
    .option("-p, --platform <platform>", "android or ios: written into the brief's commands, and picks that platform's way to set the device variant")
    .action(async (name: string, o: { app?: string; platform?: string }) => {
      const out = output(globals());
      try {
        const platform = o.platform === undefined ? undefined : platformArg(o.platform);
        const testerType = await getTesterType(await folder(), name);
        const brief = testerBrief(testerType, { ...(o.app !== undefined ? { appId: o.app } : {}), ...(platform ? { platform } : {}) });
        out.result({ testerType, ...(o.app !== undefined ? { app: o.app } : {}), ...(platform ? { platform } : {}), brief }, () => brief);
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });

  const persona = program.command("persona").description("Personas: a name, one line that says who this is, and the tester types it is made of, as one brief your agent follows. Tapdance runs no tester and calls no model");

  /** The project's two folders: its personas, and the tester types they are made of. */
  const folders = async (): Promise<{ dir: string; typesDir: string }> => {
    const resolved = await loadConfig(globals().config ? { configPath: globals().config! } : {});
    return { dir: personasDir(resolved), typesDir: testerTypesDir(resolved) };
  };

  persona
    .command("list")
    .description("List the personas: the built-in ones and the ones in the project's tapdance-personas folder, each with its title, the tester types it is made of in their order, the platforms all of them run on and where it comes from. Needs no device")
    .action(async () => {
      const out = output(globals());
      try {
        const { dir, typesDir } = await folders();
        const personas = await listPersonas(dir, typesDir);
        out.result({ folder: dir, personas: personas.map(personaSummary) }, () =>
          [table(personas.map((p) => [p.name, p.title, p.types.join(", "), p.noPlatform !== undefined ? "none" : (p.platforms?.join(", ") ?? "both"), from(p, "persona")])), ...personas.flatMap((p) => (p.noPlatform !== undefined ? [p.noPlatform] : [])), dim(`The project's own personas: ${plain(dir)}. A persona's brief: tapdance persona show <name>`)].join("\n"),
        );
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });

  persona
    .command("show <name>")
    .description(
      "Print a persona as one brief an agent follows: who this is, the task when the persona has one, then each of its tester types in order with its mission, what counts as a finding, its device variant to set before it and to put back after it and its budget, and one way to record a finding and to end for the whole session. A persona is only its types in a row: the session's budget is the sum of theirs. Needs no device",
    )
    .option("--app <appId>", "the app under test (Android package or iOS bundle id), written into the brief's commands")
    .option("-p, --platform <platform>", "android or ios: written into the brief's commands, and picks that platform's way to set a device variant")
    .action(async (name: string, o: { app?: string; platform?: string }) => {
      const out = output(globals());
      try {
        const platform = o.platform === undefined ? undefined : platformArg(o.platform);
        const { dir, typesDir } = await folders();
        const { persona: found, testerTypes } = await getPersona(dir, typesDir, name);
        const brief = personaBrief(found, testerTypes, { ...(o.app !== undefined ? { appId: o.app } : {}), ...(platform ? { platform } : {}) });
        out.result({ persona: found, ...(o.app !== undefined ? { app: o.app } : {}), ...(platform ? { platform } : {}), brief }, () => brief);
      } catch (error) {
        process.exitCode = out.error(error);
      }
    });
}
