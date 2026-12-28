import { join } from "node:path";
import type { Command } from "commander";
import { ERROR_CODES, MATRIX_VARIANTS, MATRIX_VARIANT_NAMES, STEP_ACTIONS, TapdanceError, loadScenario, runMatrix, runScenario, type CheckStatus, type MatrixVariant, type StepReport, type VerdictStatus } from "@tapdance/sdk";
import { run, spawnKeepalive, type GlobalOptions } from "./context.js";
import { bold, dim, green, red, yellow } from "./output.js";

const MARK: Record<StepReport["status"], string> = { pass: green("✓"), fail: red("✗"), skipped: dim("–") };
const CHECK_MARK: Record<CheckStatus, string> = { pass: green("✓"), fail: red("✗"), unsure: yellow("?"), info: dim("·") };
const VERDICT: Record<VerdictStatus, string> = { pass: green(bold("PASS")), fail: red(bold("FAIL")), unsure: yellow(bold("UNSURE")) };

export function stepLine(s: StepReport): string {
  const head = `${MARK[s.status]} ${String(s.index).padStart(2)} ${s.name} ${dim(s.status === "skipped" ? "skipped" : `${s.durationMs} ms`)}`;
  if (!s.error) return head;
  return `${head}\n     ${red(s.error.code)} ${s.error.message}${s.error.hint ? `\n     ${bold("fix:")} ${s.error.hint}` : ""}`;
}

export function registerRunCommand(program: Command, globals: () => GlobalOptions): void {
  program
    .command("run <file>")
    .description("Replay a scenario file (.yaml or .json) on this session's device and report PASS, FAIL or UNSURE with evidence")
    .option("--keep-lease", "keep a device the scenario leased instead of releasing it at the end")
    .option("--continue-on-failure", "run every step even after one fails")
    .option("--out <folder>", "write the report and the evidence to this folder instead of the session's artifacts")
    .option("--baseline <folder>", "compare each checkpoint's UI tree and screenshot with the same checkpoint of an earlier run (its --out folder)")
    .option("--baseline-changes <verdict>", "with --baseline, what a checkpoint that differs is: `fail` (the default), or `unsure` when the baseline is an earlier state, such as a pull request's base commit, and the change may be meant")
    // The docs folder is not in the npm package, so the format is shown here. cli.test.ts parses the example.
    .addHelpText(
      "after",
      `
A scenario file is YAML or JSON, for example:

  name: Sign in
  device: { platform: android }   # leased when this session holds no device
  app: { path: build/app.apk, id: com.example.app }   # path: installed first, relative to this file
  steps:
    - clear_app_data: { app_id: com.example.app }
    - launch_app: { app_id: com.example.app }
    - type_text: { text: ada@example.com, into_text: Email }
    - tap: { text: Sign in }
    - expect_visible: { text: Welcome, timeout_ms: 10000 }

Step types: ${STEP_ACTIONS.join(", ")}
Their arguments and the report: https://github.com/mirzemehdi/tapdance/blob/main/docs/scenarios.md`,
    )
    .action(async (file: string, o: { keepLease?: boolean; continueOnFailure?: boolean; out?: string; baseline?: string; baselineChanges?: string }) =>
      run(globals(), async (t, out) => {
        if (o.baselineChanges !== undefined && o.baselineChanges !== "fail" && o.baselineChanges !== "unsure") throw new TapdanceError("USAGE", "--baseline-changes must be fail or unsure");
        if (o.baselineChanges !== undefined && !o.baseline) throw new TapdanceError("USAGE", "--baseline-changes needs --baseline: it says what a difference from the baseline is");
        const scenario = await loadScenario(file);
        // Installing app.path is step 1 of the run.
        out.progress(`Running "${scenario.name}" (${scenario.steps.length + (scenario.app?.path ? 1 : 0)} steps)`);
        const report = await runScenario(t, scenario, {
          file,
          ...(o.keepLease ? { keepLease: true } : {}),
          ...(o.continueOnFailure ? { continueOnFailure: true } : {}),
          ...(o.out ? { artifactsDir: o.out } : {}),
          ...(o.baseline ? { baseline: o.baseline } : {}),
          ...(o.baselineChanges ? { baselineChanges: o.baselineChanges } : {}),
          // Tapdance Cloud: a new machine takes several minutes to create, so the scenario's own lease waits for it as long as `device lease` does.
          machineWaitSeconds: 600,
          // A refusal that passes by itself (another run holds the account's device, no free machine) is tried again for 10 minutes.
          leaseRetry: {
            forMs: 600_000,
            onWait: (e, ms) => out.progress(`${e.message.replace(/\.$/, "")}. Trying the lease again in ${Math.ceil(ms / 1000)} s (for up to 10 minutes from the first try).`),
          },
          // Each step's line as it finishes: on stdout as part of the result, on stderr with --json.
          onStep: (s) => (out.jsonMode ? out.progress(stepLine(s)) : process.stdout.write(`${stepLine(s)}\n`)),
        });
        let keepalive: string | undefined;
        if (o.keepLease && report.leased && t.resolved.config.session.keepalive) {
          const pid = spawnKeepalive(t, globals());
          if (pid) await t.store.update(t.sessionId, (r) => ({ ...r, keepalivePid: pid }));
          keepalive = `the lease is kept and renewed in the background (pid ${pid ?? "?"}); release it with \`tapdance device release\``;
        }
        // What the verdict counts: steps, checks and compared checkpoints, as on the proof page.
        const count = (status: VerdictStatus) => report.verdict.criteria.filter((c) => c.status === status).length;
        out.result(report, () =>
          [
            "",
            ...report.checks.map((c) => `${CHECK_MARK[c.status]} check ${c.id}: ${c.status === "fail" ? red(c.summary) : dim(c.summary)}`),
            ...report.verdict.criteria
              .filter((c) => c.kind === "checkpoint")
              .flatMap((c) => [`${CHECK_MARK[c.status]} checkpoint "${c.name}": ${c.status === "fail" ? red(c.reason) : dim(c.reason)}`, ...(c.details ?? []).map((d) => `     ${d}`)]),
            "",
            `${VERDICT[report.verdict.status]} ${report.scenario} ${dim(`· ${count("fail")} failed, ${count("unsure")} unsure, ${count("pass")} passed · ${(report.durationMs / 1000).toFixed(1)} s`)}`,
            `${dim("device:")} ${report.device.model} (${report.device.platform} ${report.device.osVersion})${report.app ? `  ${dim("app:")} ${report.app.id}` : ""}`,
            `${dim("report:")} ${report.summaryPath}`,
            `${dim("proof:")} ${report.proofPath}`,
            ...(report.pairs ? [`${dim("pairs:")} ${report.pairs.path}`] : []),
            ...(keepalive ? [yellow(keepalive)] : []),
          ].join("\n"),
        );
        if (report.status === "fail") process.exitCode = ERROR_CODES.SCENARIO_FAILED;
      }),
    );
}

export function registerMatrixCommand(program: Command, globals: () => GlobalOptions): void {
  program
    .command("matrix <file>")
    .description("Run a scenario file once per variant (by default light and dark, each at the default and the largest text size) on one device and put the last screens side by side")
    .option("--keep-lease", "keep a device the scenario leased instead of releasing it at the end")
    .option("--out <folder>", "write the matrix to this folder instead of the session's artifacts")
    .option("--variants <names>", `the variants to run, separated by commas, in the order given (small-screen, tablet and oldest-os run last); the names: ${MATRIX_VARIANT_NAMES.join(", ")} (default: the first ${MATRIX_VARIANTS.length})`)
    .addHelpText(
      "after",
      `
Writes matrix.png (the last screens), matrix.html (the same as a page, with each run's verdict
and the texts that may be clipped) and matrix.json, and a run folder per variant. Appearance and text
size are put back at the end. The scenario should start with a fresh launch of the app
(launch_app with relaunch: true): a running app can keep its old text size.
landscape and reduced-motion (animations off: Android's animation scales, the iOS simulator's
Reduce Motion) are light at the default text size with that one setting more. When one is named,
the other variants run with the orientation and the animations the device had, and both are put
back at the end.
right-to-left (the app in Arabic) and long-words (the app in German) are light at the default text
size in that language, and need a launch_app step with relaunch: true: an app takes a new language
when it starts. iOS: the device's language is set, and put back at the end; an app with no Arabic
or German texts keeps its own language and direction. Android 13 or later: the app's own language
is set, which needs app.id in the scenario, and cleared at the end; an app that supports
right-to-left mirrors its layout even with no Arabic texts.
high-contrast is light at the default text size with the device's high-contrast setting on:
high contrast text on Android, Increase Contrast on the iOS simulator. When it is named, the
other variants run with the setting the device had, and it is put back at the end. It changes
what the system and the apps that honour it draw: an app that ignores it shows the same screen.
small-screen, tablet and oldest-os each run on a device of their own, light at the default text
size: a small phone, a tablet, and the scenario's model on the oldest OS version the host offers
that the app runs on (read from the .apk or simulator .app the scenario installs, when it can be).
The device is chosen by name from the models and OS versions the host lists (tapdance devices); a
host with no such model is refused before a device is leased, and so are --keep-lease, a device
the session already holds, a scenario with no device block and a list with no variant on the
scenario's device. They run after the other variants, each on one more lease, one after another;
one whose device cannot be leased is a failed variant. Screens of different devices are shown
side by side and are not compared.
The scenario format: tapdance run --help`,
    )
    .action(async (file: string, o: { keepLease?: boolean; out?: string; variants?: string }) =>
      run(globals(), async (t, out) => {
        const scenario = await loadScenario(file);
        const variants = o.variants?.split(",").map((name) => name.trim());
        out.progress(`Running "${scenario.name}" as a screen matrix (${(variants ?? MATRIX_VARIANTS).length} variants)`);
        // A variant that ran on a device of its own names it; one with no run says why instead of naming a proof page.
        const ownDevice = (v: MatrixVariant) =>
          v.device ? ` on ${v.device.model ?? "the host's own choice of model"}${v.device.osVersion ? ` (${scenario.device?.platform ?? ""} ${v.device.osVersion})` : ""}${v.device.leased && !v.device.released ? ", not released" : ""}${v.restored && !(v.restored.textSize.done && v.restored.appearance.done) ? ", its settings not put back" : ""}` : "";
        const variantLine = (v: MatrixVariant) =>
          `${CHECK_MARK[v.verdictStatus]} ${v.name} ${v.verdictStatus.toUpperCase()}${ownDevice(v)} ${v.error ? `${red(v.error.code)} ${v.error.message}${v.error.hint ? ` ${v.error.hint}` : ""}` : dim(join(v.runDir, "proof.html"))}${v.note ? ` ${v.note}` : ""}`;
        const report = await runMatrix(t, scenario, {
          file,
          ...(o.keepLease ? { keepLease: true } : {}),
          ...(o.out ? { artifactsDir: o.out } : {}),
          ...(variants ? { variants } : {}),
          // The same waits as `tapdance run`: for a Tapdance Cloud machine, and for a refusal that passes by itself.
          machineWaitSeconds: 600,
          leaseRetry: {
            forMs: 600_000,
            onWait: (e, ms) => out.progress(`${e.message.replace(/\.$/, "")}. Trying the lease again in ${Math.ceil(ms / 1000)} s (for up to 10 minutes from the first try).`),
          },
          // Each variant's line as its run finishes: on stdout as part of the result, on stderr with --json.
          onVariant: (v) => (out.jsonMode ? out.progress(variantLine(v)) : process.stdout.write(`${variantLine(v)}\n`)),
        });
        let keepalive: string | undefined;
        if (o.keepLease && report.leased && t.resolved.config.session.keepalive) {
          const pid = spawnKeepalive(t, globals());
          if (pid) await t.store.update(t.sessionId, (r) => ({ ...r, keepalivePid: pid }));
          keepalive = `the lease is kept and renewed in the background (pid ${pid ?? "?"}); release it with \`tapdance device release\``;
        }
        const count = (status: VerdictStatus) => report.variants.filter((v) => v.verdictStatus === status).length;
        const put = (s: { value: string; source: string; done: boolean }) => `${s.value} (${s.source}${s.done ? "" : ", not put back: the device refused"})`;
        out.result(report, () =>
          [
            "",
            ...report.flags.map((f) => `${CHECK_MARK.info} may be clipped: "${f.label}"${f.identifier ? ` (id ${f.identifier})` : ""}: ${f.reason} ${dim(`Seen in ${f.variants.join(", ")}.`)}`),
            ...(report.flags.length ? [""] : []),
            ...(report.error ? [`${red("✗")} stopped at ${report.error.variant}: ${red(report.error.code)} ${report.error.message}${report.error.hint ? `\n     ${bold("fix:")} ${report.error.hint}` : ""}${report.notRun?.length ? `\n     not run: ${report.notRun.join(", ")}` : ""}`] : []),
            `${VERDICT[report.status]} ${report.scenario} ${dim(`· ${count("fail")} failed, ${count("unsure")} unsure, ${count("pass")} passed · ${(report.durationMs / 1000).toFixed(1)} s`)}`,
            `${dim("device:")} ${report.device.model} (${report.device.platform} ${report.device.osVersion})`,
            `${dim("settings put back:")} text size ${put(report.restored.textSize)}, appearance ${put(report.restored.appearance)}${report.restored.orientation ? `, orientation ${put(report.restored.orientation)}` : ""}${report.restored.animations ? `, animations ${put(report.restored.animations)}` : ""}${report.restored.highContrast ? `, high contrast ${put(report.restored.highContrast)}` : ""}${report.restored.language ? (report.device.platform === "ios" ? `, language ${put(report.restored.language)}` : `, the app's own language ${report.restored.language.done ? "cleared" : "not cleared: the device refused"}`) : ""}`,
            `${dim("matrix:")} ${report.pagePath}`,
            `${dim("sheet:")} ${report.sheetPath}`,
            ...(keepalive ? [yellow(keepalive)] : []),
          ].join("\n"),
        );
        if (report.status === "fail") process.exitCode = ERROR_CODES.SCENARIO_FAILED;
      }),
    );
}
