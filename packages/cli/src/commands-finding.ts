import { join } from "node:path";
import type { Command } from "commander";
import { ERROR_CODES, REPLAY_LIMITS, REPLAY_WORDS, TapdanceError, addFinding, latestRunDir, recordFindingReplay, replayFinding, writeFindingReplay, type FindingReplayResult } from "@tapdance/sdk";
import { stepLine } from "./commands-run.js";
import { run, type GlobalOptions } from "./context.js";
import { bold, dim, red, yellow } from "./output.js";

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

  finding
    .command("replay <finding>")
    .description(
      "Write the scenario that proves a finding of a run, beside the scenario file the run came from: that file's steps up to the finding's checkpoint, then one expectation that holds once the finding is fixed. With --run-now, run it on this session's device and record on the finding whether it was reproduced. Never changes the run's verdict",
    )
    .option("--run <folder>", "the folder of the run (default: this session's latest run that is not a replay)")
    .option("--scenario <file>", "the scenario file the run came from (default: the one the run's report names)")
    .option("--expect-visible <text>", "the expectation: this text is on screen")
    .option("--expect-visible-id <id>", "the expectation: an element with this id is on screen")
    .option("--expect-not-visible <text>", "the expectation: this text is not on screen")
    .option("--expect-not-visible-id <id>", "the expectation: no element with this id is on screen")
    .option("--expect-app <app-id>", "the expectation: this app is in the foreground")
    .option("--out <file>", "where to write the scenario file, a .yaml or .yml file outside the run's folder (default: <run folder>-finding-<number>-replay.scenario.yaml beside the run's scenario file)")
    .option("--run-now", "run the scenario on this session's device, into the folder replay-<number> of the run's folder, and record the outcome on the finding")
    .option("--record <folder>", "write no scenario: record on the finding the outcome of a replay that `tapdance run` wrote into this folder, a folder of the run's folder")
    .addHelpText(
      "after",
      `
<finding> is the finding's number in the run's findings.json (1 is the first; the proof page shows
it), or its exact title. Digits alone are always a number: a finding with the title "2" is named by
its number. Give exactly one expectation: what the screen shows once the finding is fixed.
Without --run-now nothing is leased or run: the scenario file is written, and \`tapdance run\`
replays it like any other.

The steps come from the scenario file the run came from, which has to be as the run ran it. The
file that is written has that file's typed text, passwords too: it is written beside it, never
into the run's folder, which is shared whole.

The outcome, recorded on the finding as replay.status:
  reproduced      every step before the expectation passed and the expectation failed
  not-reproduced  every step passed, the expectation too: it is fixed, or the claim was wrong
  not-replayed    a step before the expectation failed, or the replay could not start

${REPLAY_LIMITS.join("\n")}`,
    )
    .action(
      async (
        selector: string,
        o: { run?: string; scenario?: string; expectVisible?: string; expectVisibleId?: string; expectNotVisible?: string; expectNotVisibleId?: string; expectApp?: string; out?: string; runNow?: boolean; record?: string },
      ) =>
        run(globals(), async (t, out) => {
          const dir = o.run ?? (await latestRunDir(t));
          if (dir === undefined) throw new TapdanceError("USAGE", "This session has run no scenario, so there is no run with a finding to replay", { hint: "Name the run's folder with --run." });
          const expectations = [
            ...(o.expectVisible !== undefined ? [{ expect_visible: { text: o.expectVisible } }] : []),
            ...(o.expectVisibleId !== undefined ? [{ expect_visible: { id: o.expectVisibleId } }] : []),
            ...(o.expectNotVisible !== undefined ? [{ expect_not_visible: { text: o.expectNotVisible } }] : []),
            ...(o.expectNotVisibleId !== undefined ? [{ expect_not_visible: { id: o.expectNotVisibleId } }] : []),
            ...(o.expectApp !== undefined ? [{ expect_app: { app_id: o.expectApp } }] : []),
          ];
          const outcome = (r: FindingReplayResult) =>
            [
              `Finding ${r.number}: ${bold(REPLAY_WORDS[r.status])} ${dim(`· ${r.finding.title}`)}`,
              ...(r.error ? [`${red(r.error.code)} ${r.error.message}${r.error.hint ? `\n${bold("fix:")} ${r.error.hint}` : ""}`] : []),
              ...(r.replayProofPath ? [`${dim("replay:")} ${r.replayProofPath}`] : []),
              `${dim("findings:")} ${r.findingsPath}`,
              `${dim("proof:")} ${r.proofPath}`,
              ...(r.notes ?? []).map((n) => `${yellow("note:")} ${n}`),
              ...r.limits.map((l) => dim(l)),
            ].join("\n");
          if (o.record !== undefined) {
            if (expectations.length || o.scenario !== undefined || o.out !== undefined || o.runNow) throw new TapdanceError("USAGE", "--record takes no expectation, no --scenario, no --out and no --run-now: it reads a replay that has run");
            const recorded = await recordFindingReplay(dir, { finding: selector, replay: o.record });
            out.result(recorded, () => outcome(recorded));
            return;
          }
          if (expectations.length !== 1) {
            throw new TapdanceError("USAGE", `Give exactly one expectation, not ${expectations.length}: --expect-visible, --expect-visible-id, --expect-not-visible, --expect-not-visible-id or --expect-app`, {
              hint: "Say what the screen shows once the finding is fixed, for example --expect-visible \"Total 21.00\".",
            });
          }
          const input = { finding: selector, expect: expectations[0], ...(o.scenario !== undefined ? { scenario: o.scenario } : {}), ...(o.out !== undefined ? { out: o.out } : {}) };
          if (!o.runNow) {
            const written = await writeFindingReplay(dir, input);
            const replayDir = join(dir, `replay-${written.number}`);
            out.result(written, () =>
              [
                `Wrote: ${written.scenarioPath} ${dim(`· finding ${written.number}: ${written.finding.title} · ${written.steps} steps of the run, then ${written.expectation}`)}`,
                `${dim("replay it:")} add --run-now to this command, or run \`tapdance run ${written.scenarioPath} --out ${replayDir}\` and then \`tapdance finding replay ${written.number} --run ${dir} --record ${replayDir}\``,
                ...written.notes.map((n) => `${yellow("note:")} ${n}`),
                ...written.limits.map((l) => dim(l)),
              ].join("\n"),
            );
            return;
          }
          out.progress(`Replaying finding ${selector} of ${dir}`);
          const replayed = await replayFinding(t, dir, input, {
            run: {
              // The same waits as `tapdance run`: for a Tapdance Cloud machine, and for a refusal that passes by itself.
              machineWaitSeconds: 600,
              leaseRetry: {
                forMs: 600_000,
                onWait: (e, ms) => out.progress(`${e.message.replace(/\.$/, "")}. Trying the lease again in ${Math.ceil(ms / 1000)} s (for up to 10 minutes from the first try).`),
              },
              onStep: (s) => out.progress(stepLine(s)),
            },
          });
          out.result(replayed, () => outcome(replayed));
          // A replay that could not start is recorded, and is still the error it was.
          if (replayed.error) process.exitCode = ERROR_CODES[replayed.error.code];
        }),
    );
}
