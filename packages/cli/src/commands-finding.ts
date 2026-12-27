import type { Command } from "commander";
import { TapdanceError, addFinding, latestRunDir } from "@tapdance/sdk";
import { run, type GlobalOptions } from "./context.js";
import { dim, yellow } from "./output.js";

export function registerFindingCommands(program: Command, globals: () => GlobalOptions): void {
  const finding = program.command("finding").description("The findings of a scenario run (findings.json in the run's folder)");

  finding
    .command("add <title>")
    .description(
      "Add a finding to a scenario run, marked as claimed by the agent and pointing at a checkpoint of that run, and write the run's proof.html and proof-message.txt again with it. Never changes the run's verdict. Needs no device",
    )
    .option("--detail <text>", "what was seen and what was expected")
    .option("--checkpoint <name>", "the checkpoint of the run that shows it (default: the last checkpoint the run passed)")
    .option("--run <folder>", "the folder of the run (default: this session's latest run)")
    .action(async (title: string, o: { detail?: string; checkpoint?: string; run?: string }) =>
      run(globals(), async (t, out) => {
        const dir = o.run ?? (await latestRunDir(t));
        if (dir === undefined) throw new TapdanceError("USAGE", "This session has run no scenario, so there is no run to add a finding to", { hint: "Name the run's folder with --run, or run a scenario first with `tapdance run <file>`." });
        const added = await addFinding(dir, { title, ...(o.detail !== undefined ? { detail: o.detail } : {}), ...(o.checkpoint !== undefined ? { checkpoint: o.checkpoint } : {}) });
        const f = added.finding;
        out.result(added, () =>
          [
            `Added: ${f.title} ${dim(`· claimed by the agent · evidence ${f.evidence}${f.checkpoint ? ` · checkpoint "${f.checkpoint.name}" (step ${f.checkpoint.step})` : " · no checkpoint"}`)}`,
            `${dim("findings:")} ${added.findingsPath} ${dim(`(${added.count})`)}`,
            `${dim("proof:")} ${added.proofPath}`,
            ...(added.notes ?? []).map((n) => `${yellow("note:")} ${n}`),
          ].join("\n"),
        );
      }),
    );
}
