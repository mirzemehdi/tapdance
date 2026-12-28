// Reads the GitHub action files, the example workflow and the guide as text and as YAML, and asks the built
// CLI for `--help`. No runner, no GitHub, no device: what these files do in a real workflow is not tested here.
// Some tests run a step's script with bash on this machine: with FAKE `tapdance` and `sdkmanager` executables
// that only write down their arguments, or with the built CLI on reports written by hand.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { PROOF_COMMENT_MARKER, PROOF_MEDIA_MARKER } from "@tapdance/sdk";

const cli = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const root = fileURLToPath(new URL("../../..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

const VERIFY = "actions/verify/action.yml";
const COMMENT = "actions/comment/action.yml";
const EMULATOR = "actions/android-emulator/action.yml";
const COMMAND = "actions/command/action.yml";
const WORKFLOW = "examples/workflows/pull-request-proof.yml";
const COMMAND_WORKFLOW = "examples/workflows/tapdance-command.yml";
const TESTERS_WORKFLOW = "examples/workflows/testers-at-once.yml";
const GUIDE = "docs/guides/pull-request-proof.md";
const FILES = [VERIFY, COMMENT, EMULATOR, COMMAND, WORKFLOW, COMMAND_WORKFLOW, TESTERS_WORKFLOW];

interface Step {
  name?: string;
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
  "continue-on-error"?: boolean;
}
interface Job {
  if?: string;
  needs?: string | string[];
  "runs-on"?: string;
  permissions?: Record<string, string>;
  strategy?: { "fail-fast"?: boolean; matrix: Record<string, string[]> };
  steps: Step[];
}

const action = (path: string) => parse(read(path)) as { inputs: Record<string, { default?: string }>; runs: { using: string; steps: Step[] } };
const workflow = (path = WORKFLOW) => parse(read(path)) as { on: Record<string, unknown>; permissions: Record<string, string>; concurrency?: { group: string }; jobs: Record<string, Job> };
const steps = (path: string): Step[] => (path.startsWith("examples/workflows/") ? Object.values(workflow(path).jobs).flatMap((j) => j.steps) : action(path).runs.steps);
const version = (JSON.parse(read("packages/cli/package.json")) as { version: string }).version;

describe("the pull request proof workflow and its actions", () => {
  it("the workflow starts with no permission and runs on pull_request, or when it is started for a pull request and a commit", () => {
    const w = workflow();
    expect(w.permissions).toEqual({});
    expect(Object.keys(w.on)).toEqual(["pull_request", "workflow_dispatch"]);
    // What a comment's command hands over: which pull request, the commit it read, and the commit to compare with.
    const inputs = (w.on["workflow_dispatch"] as { inputs: Record<string, { required?: boolean }> }).inputs;
    expect(Object.keys(inputs)).toEqual(["pr", "sha", "base"]);
    for (const input of Object.values(inputs)) expect(input.required).toBe(true);
    for (const event of ["pull_request_target", "issue_comment", "workflow_run"]) expect(read(WORKFLOW)).not.toContain(event);
    expect(w.concurrency!.group).toBe("tapdance-proof-${{ github.event.pull_request.number || inputs.pr }}");
    // A started run has no pull request event: it is not taken for a fork's, and the fork job stays out of it.
    expect(w.jobs["verify"]!.if).toContain("github.event_name == 'workflow_dispatch' ||");
    expect(w.jobs["fork"]!.if).toContain("github.event_name == 'pull_request' &&");
  });

  it("a run started for a commit stops before the build when the branch is no longer at that commit (real git, a repository made for the test)", () => {
    const job = workflow().jobs["verify"]!;
    const at = job.steps.findIndex((x) => x.if === "github.event_name == 'workflow_dispatch'");
    const check = job.steps[at]!;
    // Right after the checkout, before anything of the pull request is built or run.
    expect(job.steps[at - 1]!.uses).toMatch(/^actions\/checkout@/);
    expect(check.env).toEqual({ SHA: "${{ inputs.sha }}" });
    const repo = mkdtempSync(join(tmpdir(), "td-act-git-"));
    const git = (...args: string[]) => spawnSync("git", ["-C", repo, "-c", "user.name=test", "-c", "user.email=test@example.com", ...args], { encoding: "utf8" }).stdout.trim();
    git("init", "-q");
    git("commit", "-q", "--allow-empty", "-m", "one");
    const head = git("rev-parse", "HEAD");
    expect(head).toMatch(/^[0-9a-f]{40}$/);
    const run = (sha: string) => runStep(`cd "$REPO"\n${check.run!}`, "", { REPO: repo, SHA: sha }, "unused");
    expect([run(head).code, run(head).stdout]).toEqual([0, ""]);
    const moved = run("0".repeat(40));
    expect(moved.code).toBe(1);
    expect(moved.stdout).toContain("::error::");
  });

  it("the job that runs the pull request's code can only read, skips forks and leaves no credentials in the checkout", () => {
    const job = workflow().jobs["verify"]!;
    expect(job.permissions).toEqual({ contents: "read" });
    expect(job.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
    const checkouts = job.steps.filter((s) => s.uses?.startsWith("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]!.with?.["persist-credentials"]).toBe(false);
    // The only secret it gets is the device service's key; nothing that can write to GitHub.
    const text = JSON.stringify(job);
    expect([...text.matchAll(/secrets\.([A-Za-z_]+)/g)].map((m) => m[1])).toEqual(["TAPDANCE_API_KEY"]);
    expect(text).not.toContain("github.token");
    expect(job.steps.some((s) => s.uses === `mirzemehdi/tapdance/actions/verify@v${version}`)).toBe(true);
  });

  it("the job that posts runs none of the pull request's code: no checkout, a GitHub-hosted runner, one write permission", () => {
    const job = workflow().jobs["comment"]!;
    expect(job.permissions).toEqual({ "pull-requests": "write" });
    expect(job["runs-on"]).toBe("ubuntu-latest");
    expect(job.needs).toBe("verify");
    // It runs when the first job failed (a FAIL verdict fails it), and not when that job was skipped (a fork).
    expect(job.if).toContain("!cancelled()");
    expect(job.if).toContain("needs.verify.result != 'skipped'");
    expect(job.steps.map((s) => s.uses)).toEqual([`mirzemehdi/tapdance/actions/comment@v${version}`]);
    // Nothing the first job says is passed on: the posting job reads the runs' folders itself.
    expect(JSON.stringify(job)).not.toContain("needs.verify.outputs");
    expect(steps(COMMENT).some((s) => s.uses?.startsWith("actions/checkout"))).toBe(false);
  });

  it("every action that is not Tapdance's is pinned to a full commit", () => {
    const used = FILES.flatMap((f) => steps(f).flatMap((s) => (s.uses ? [s.uses] : [])));
    const outside = used.filter((u) => !u.startsWith("mirzemehdi/tapdance/"));
    expect(outside.length).toBeGreaterThanOrEqual(4);
    for (const u of outside) expect(u).toMatch(/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/);
    // The same action is at the same commit everywhere.
    const pins = new Map<string, Set<string>>();
    for (const u of outside) pins.set(u.split("@")[0]!, (pins.get(u.split("@")[0]!) ?? new Set()).add(u));
    for (const [name, set] of pins) expect([name, set.size]).toEqual([name, 1]);
  });

  it("no script has an expression in it: values reach a script through env", () => {
    const scripts = FILES.flatMap((f) => steps(f).flatMap((s) => (s.run ? [s.run] : [])));
    expect(scripts.length).toBeGreaterThanOrEqual(5);
    for (const script of scripts) expect(script).not.toContain("${{");
    for (const f of [VERIFY, COMMENT, EMULATOR]) for (const s of steps(f)) if (s.run) expect(s).toHaveProperty("shell", "bash");
  });

  it("every tapdance command and flag in the scripts exists", () => {
    const scripts = FILES.flatMap((f) => steps(f).flatMap((s) => (s.run ? [s.run] : [])));
    const calls = scripts.flatMap((s) => [...s.replace(/\\\n/g, " ").matchAll(/(?:^|[\s"(])tapdance ((?:--json )?[a-z][^\n|>;]*)/gm)].map((m) => m[1]!));
    const help = (args: string[]) => spawnSync(process.execPath, [cli, ...args, "--help"], { encoding: "utf8" });
    const seen: string[] = [];
    for (const call of calls) {
      const words = call.replace(/^--json /, "").split(/\s+/);
      const two = help(words.slice(0, 2));
      const found = /^[a-z-]+$/.test(words[1] ?? "") && two.status === 0 && two.stdout.includes(`tapdance ${words[0]} ${words[1]}`) ? two : help(words.slice(0, 1));
      expect([call, found.status]).toEqual([call, 0]);
      // What follows ` -- ` goes to the bundled worker's own command line, not to Tapdance.
      for (const flag of call.split(" -- ")[0]!.match(/--[a-z][a-z-]*/g) ?? []) if (flag !== "--json") expect([call, found.stdout.includes(flag)]).toEqual([call, true]);
      seen.push(words.slice(0, 2).join(" "));
    }
    expect(seen).toEqual(expect.arrayContaining(["run \"$file\"", "proof comment", "device release"]));
  });

  it("the verify action releases the device and uploads the runs whatever happened before", () => {
    const s = steps(VERIFY);
    const release = s.find((x) => x.run?.includes("tapdance device release"))!;
    const upload = s.find((x) => x.uses?.startsWith("actions/upload-artifact@"))!;
    expect(release.if).toBe("always()");
    // A run on the base commit uploads nothing: the call after it uploads both. A leg's runs have a step of their own.
    expect(upload.if).toBe("always() && inputs.baseline-run != 'true' && inputs.leg == ''");
    // Every scenario gets its folder before it runs, so one that left no report is shown as no result, not left out.
    const run = s.find((x) => x.run?.includes("tapdance run"))!.run!;
    expect(run.indexOf("mkdir -p")).toBeLessThan(run.indexOf("tapdance run"));
    expect(run).toContain("--keep-lease");
    expect(action(VERIFY).inputs["fail-on"]!.default).toBe("fail");
    expect(s.find((x) => x.run?.includes("--fail-on"))!.env).toMatchObject({ FAIL_ON: "${{ inputs.fail-on }}" });
  });

  it("the comment action reads only numbered folders, finds its comment by the marker and its own author, and posts from a file", () => {
    const s = steps(COMMENT);
    const write = s.find((x) => x.run?.includes("tapdance proof comment"))!.run!;
    expect(write).toContain("/runs/[0-9][0-9]");
    expect(write).not.toMatch(/runs\/\*/);
    const post = s.find((x) => x.run?.includes("gh api"))!;
    expect(post.run).toContain(`startswith("${PROOF_COMMENT_MARKER}")`);
    expect(post.run).toContain('.user.login == "github-actions[bot]"');
    expect(post.run).toMatch(/-F "body=@/);
    expect(post.run).toMatch(/\*\[!0-9\]\*/);
    expect(post.env).toEqual({ GH_TOKEN: "${{ inputs.github-token }}", PULL_REQUEST: "${{ inputs.pull-request }}" });
  });

  it("every action installs the CLI of the release it comes from", () => {
    for (const f of [VERIFY, COMMENT, EMULATOR]) {
      const install = steps(f).find((x) => x.run?.includes("npm install"))!;
      expect(install.env).toMatchObject({ ACTION_PATH: "${{ github.action_path }}", TAPDANCE_VERSION: "${{ inputs.version }}" });
      expect(install.run).toContain("$ACTION_PATH/../../packages/cli/package.json");
      expect(install.run).toContain('"tapdance-cli@$version"');
      expect(action(f).inputs["version"]!.default).toBe("");
      expect(action(f).runs.using).toBe("composite");
    }
  });

  /** Runs one step's script the way a runner does (`bash -eo pipefail`), with `tapdance` (or the command named) being the file given. */
  function runStep(script: string, tapdance: string, env: Record<string, string>, name = "tapdance") {
    const bin = mkdtempSync(join(tmpdir(), "td-act-bin-"));
    writeFileSync(join(bin, name), tapdance);
    chmodSync(join(bin, name), 0o755);
    const temp = env["RUNNER_TEMP"] ?? mkdtempSync(join(tmpdir(), "td-act-"));
    const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], {
      encoding: "utf8",
      env: { PATH: `${bin}:${process.env["PATH"] ?? ""}`, RUNNER_TEMP: temp, GITHUB_OUTPUT: join(temp, "output"), ...env },
    });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, temp };
  }

  it("every script is valid bash", () => {
    for (const script of FILES.flatMap((f) => steps(f).flatMap((s) => (s.run ? [s.run] : [])))) {
      const r = spawnSync("bash", ["-n"], { input: script, encoding: "utf8" });
      expect([script.slice(0, 60), r.status, r.stderr]).toEqual([script.slice(0, 60), 0, ""]);
    }
  });

  it("the run step gives every scenario a numbered folder, goes on after a failed run, and refuses an empty list (fake tapdance)", () => {
    const script = steps(VERIFY).find((x) => x.run?.includes("tapdance run"))!.run!;
    // FAKE executable: writes its arguments to a file, and how many folders hold a no-report.txt when it is called;
    // it fails for one scenario and leaves an empty report.json for the others. No device.
    const fake =
      '#!/bin/bash\necho "$*" >> "$RUNNER_TEMP/calls"\nls "$RUNNER_TEMP"/tapdance-proof/runs/*/no-report.txt | wc -l | tr -d " " >> "$RUNNER_TEMP/markers"\ncase "$2" in *broken*) exit 12 ;; esac\ntouch "$5/report.json"\n';
    const r = runStep(script, fake, { SCENARIOS: "a/one.scenario.yaml\n\n  \nb/broken.scenario.yaml\nc/three with space.yaml\n" });
    expect(r.code).toBe(0);
    const runs = join(r.temp, "tapdance-proof", "runs");
    expect(readdirSync(runs).sort()).toEqual(["01", "02", "03"]);
    expect(readFileSync(join(r.temp, "calls"), "utf8").trimEnd().split("\n")).toEqual([
      `run a/one.scenario.yaml --keep-lease --out ${runs}/01`,
      `run b/broken.scenario.yaml --keep-lease --out ${runs}/02`,
      `run c/three with space.yaml --keep-lease --out ${runs}/03`,
    ]);
    expect(r.stdout).toContain("Exit code 12 from the run of b/broken.scenario.yaml");
    // An artifact holds no empty folder, so a run with no report has a file that keeps its folder. Every folder has
    // it before the first scenario runs: a job stopped half-way still shows the scenarios it did not reach.
    expect(readFileSync(join(r.temp, "markers"), "utf8").trim().split("\n")).toEqual(["3", "2", "2"]);
    expect(["01", "02", "03"].map((n) => readdirSync(join(runs, n)))).toEqual([["report.json"], ["no-report.txt"], ["report.json"]]);
    expect(readFileSync(join(runs, "02", "no-report.txt"), "utf8")).toBe("No report from the run of b/broken.scenario.yaml\n");
    expect(runStep(script, fake, { SCENARIOS: "\n" }).code).toBe(1);
    // Only folders 01 to 99 are read, so a longer list is refused before anything runs.
    const many = runStep(script, fake, { SCENARIOS: "a.yaml\n".repeat(100) });
    expect([many.code, existsSync(join(many.temp, "calls"))]).toEqual([1, false]);
  });

  it("a run on the base commit is a call of the verify action that keeps its runs as the baseline: no verdict, no upload, the machine left running (fake tapdance)", () => {
    const s = steps(VERIFY);
    expect(action(VERIFY).inputs["baseline-run"]!.default).toBe("false");
    const run = s.find((x) => x.run?.includes("tapdance run"))!;
    expect(run.env).toEqual({ SCENARIOS: "${{ inputs.scenarios }}", BASELINE_RUN: "${{ inputs.baseline-run }}", LEG: "${{ inputs.leg }}" });
    expect(s.find((x) => x.run?.includes("--fail-on"))!.if).toBe("inputs.baseline-run != 'true'");
    // FAKE executable: writes down its arguments, fails for one scenario and leaves an empty report.json for the others. No device.
    const fake = '#!/bin/bash\necho "$*" >> "$RUNNER_TEMP/calls"\ncase "$2" in *broken*) exit 12 ;; esac\nif [ "$1" = run ]; then touch "$5/report.json"; fi\n';
    const temp = mkdtempSync(join(tmpdir(), "td-act-"));
    const runs = join(temp, "tapdance-proof", "runs");
    const calls = () => {
      const lines = readFileSync(join(temp, "calls"), "utf8").trimEnd().split("\n");
      writeFileSync(join(temp, "calls"), "");
      return lines;
    };
    const SCENARIOS = "a.yaml\nb/broken.yaml\nc.yaml\n";
    expect(runStep(run.run!, fake, { RUNNER_TEMP: temp, SCENARIOS, BASELINE_RUN: "true" }).code).toBe(0);
    // Under a name that is no number: the verdict and the comment read only the numbered folders.
    expect(readdirSync(runs)).toEqual(["base"]);
    expect(calls()).toEqual([`run a.yaml --keep-lease --out ${runs}/base/01`, `run b/broken.yaml --keep-lease --out ${runs}/base/02`, `run c.yaml --keep-lease --out ${runs}/base/03`]);
    // The call after it compares each scenario with the run of the same number, where that run left a report.
    // A difference from the base commit is not a failure: the pull request may have meant it.
    expect(runStep(run.run!, fake, { RUNNER_TEMP: temp, SCENARIOS, BASELINE_RUN: "false" }).code).toBe(0);
    expect(readdirSync(runs).sort()).toEqual(["01", "02", "03", "base"]);
    expect(calls()).toEqual([
      `run a.yaml --keep-lease --out ${runs}/01 --baseline ${runs}/base/01 --baseline-changes unsure`,
      `run b/broken.yaml --keep-lease --out ${runs}/02`,
      `run c.yaml --keep-lease --out ${runs}/03 --baseline ${runs}/base/03 --baseline-changes unsure`,
    ]);
    // The base commit's call releases the device and never stops the Cloud machine: the next call leases it again.
    const release = s.find((x) => x.run?.includes("tapdance device release"))!;
    expect(release.env).toEqual({ STOP_MACHINE: "${{ inputs.stop-machine }}", BASELINE_RUN: "${{ inputs.baseline-run }}", LEG: "${{ inputs.leg }}" });
    const released = (BASELINE_RUN: string) => {
      expect(runStep(release.run!, fake, { RUNNER_TEMP: temp, TAPDANCE_PROVIDER: "cloud", STOP_MACHINE: "true", BASELINE_RUN }).code).toBe(0);
      return calls();
    };
    expect([released("true"), released("false")]).toEqual([["device release"], ["device release --stop-machine"]]);
  });

  it("after the runs on the base commit a device of the worker on a GitHub-hosted runner's own machine stays leased for the call after it, without the apps those runs installed; any other device is released as before (fake tapdance, reports written by hand)", () => {
    const release = steps(VERIFY).find((x) => x.run?.includes("tapdance device release"))!;
    // FAKE executable: writes down its arguments, and fails for one app. No device.
    const fake = '#!/bin/bash\necho "$*" >> "$RUNNER_TEMP/calls"\ncase "$3" in *broken*) exit 12 ;; esac\n';
    // What a run's report says about its device and its app; `installed` is a run whose first step installed the app.
    const baseReport = (location: string, app?: string, installed = true, actions = [installed ? "install_app" : "launch_app"]) =>
      JSON.stringify({ device: { location }, ...(app === undefined ? {} : { app: { id: app } }), steps: actions.map((action, i) => ({ index: i + 1, action, status: "pass" })) });
    // `hosted` is a runner GitHub hosts, which is thrown away with its job; without it the runner says nothing of itself.
    const step = (reports: Record<string, string>, env: Record<string, string>, hosted = true) => {
      const temp = mkdtempSync(join(tmpdir(), "td-act-"));
      for (const [folder, text] of Object.entries(reports)) {
        mkdirSync(join(temp, "tapdance-proof", "runs", folder), { recursive: true });
        writeFileSync(join(temp, "tapdance-proof", "runs", folder, "report.json"), text);
      }
      const r = runStep(release.run!, fake, { RUNNER_TEMP: temp, STOP_MACHINE: "true", BASELINE_RUN: "true", ...(hosted ? { RUNNER_ENVIRONMENT: "github-hosted" } : {}), ...env });
      return { code: r.code, stdout: r.stdout, calls: existsSync(join(temp, "calls")) ? readFileSync(join(temp, "calls"), "utf8").trimEnd().split("\n") : [] };
    };
    // Nothing is released: the call after it finds the session's device. An app two runs installed is removed once,
    // and an app a run only started stays.
    const local = { "base/01": baseReport("local", "dev.tapdance.demo"), "base/02": baseReport("local", "dev.tapdance.demo"), "base/03": baseReport("local", "com.android.settings", false) };
    expect(step(local, {})).toEqual({ code: 0, stdout: "", calls: ["app uninstall dev.tapdance.demo"] });
    // The call on the pull request releases it, with the base commit's reports still there.
    expect(step(local, { BASELINE_RUN: "false" }).calls).toEqual(["device release"]);
    // A runner that stays after its job, and one that does not say what it is: released as in 0.15.0. If the call
    // after it never runs, a kept lease would hold the device from that machine's other jobs.
    expect(step(local, { RUNNER_ENVIRONMENT: "self-hosted" }).calls).toEqual(["device release"]);
    expect(step(local, {}, false).calls).toEqual(["device release"]);
    // A run with no app, and one that left no report beside it: the device still stays.
    expect(step({ "base/01": baseReport("local"), "base/02": "" }, {}).calls).toEqual([]);
    // A removal that fails is a warning, and the other apps are still removed.
    const failed = step({ "base/01": baseReport("local", "dev.broken.app"), "base/02": baseReport("local", "dev.tapdance.demo") }, {});
    expect([failed.code, failed.calls]).toEqual([0, ["app uninstall dev.broken.app", "app uninstall dev.tapdance.demo"]]);
    expect(failed.stdout).toBe("::warning::Exit code 12 from the removal of dev.broken.app from the device\n");
    // What is no app id is never handed to the command.
    for (const id of ["--help", "a b", "$(touch x)", "*", "é", ".a", "a\nb", "a".repeat(256)]) expect([id, step({ "base/01": baseReport("local", id) }, {}).calls]).toEqual([id, []]);
    expect(step({ "base/01": baseReport("local", "a".repeat(255)) }, {}).calls).toEqual([`app uninstall ${"a".repeat(255)}`]);
    // Also where the shell's own language counts an accented letter among a to z, as bash 3.2 does: the step
    // reads its patterns as ASCII.
    expect(release.run).toMatch(/^LC_ALL=C$/m);
    for (const id of ["é.x", "aé.x"]) expect([id, step({ "base/01": baseReport("local", id) }, { LC_ALL: "en_US.UTF-8" }).calls]).toEqual([id, []]);
    // An app a run started before it installed one may be an app that was there before: it stays.
    expect(step({ "base/01": baseReport("local", "com.android.settings", true, ["launch_app", "install_app"]) }, {}).calls).toEqual([]);
    expect(step({ "base/01": baseReport("local", "dev.tapdance.demo", true, ["tap", "install_app", "launch_app"]) }, {}).calls).toEqual(["app uninstall dev.tapdance.demo"]);
    // The place and the app are read apart: neither is taken for the other.
    expect(step({ "base/01": baseReport("", "local") }, {}).calls).toEqual(["device release"]);
    expect(step({ "base/01": baseReport("local evil.app") }, {}).calls).toEqual(["device release"]);
    expect(step({ "base/01": baseReport("local\nevil.app") }, {}).calls).toEqual(["device release"]);
    expect(step({ "base/01": baseReport("remote", "x\ntrue") }, {}).calls).toEqual(["device release"]);
    // A device of another machine, a Tapdance Cloud device, and runs that left no report: released, as before.
    expect(step({ "base/01": baseReport("remote", "dev.tapdance.demo") }, {}).calls).toEqual(["device release"]);
    expect(step({ "base/01": baseReport("cloud", "dev.tapdance.demo") }, { TAPDANCE_PROVIDER: "cloud" }).calls).toEqual(["device release"]);
    expect(step({ "base/01": "", "base/02": "not a report" }, {}).calls).toEqual(["device release"]);
    expect(step({}, {}).calls).toEqual(["device release"]);
    // A leg reads the reports of its own folder: another leg's, and runs with no leg, are not its runs.
    expect(step({ "on-the-move/base/01": baseReport("local", "dev.tapdance.demo") }, { LEG: "on-the-move" }).calls).toEqual(["app uninstall dev.tapdance.demo"]);
    expect(step({ "base/01": baseReport("local", "dev.tapdance.demo"), "reads-everything/base/01": baseReport("local", "dev.tapdance.demo") }, { LEG: "on-the-move" }).calls).toEqual(["device release"]);
    // The numbered folders are the pull request's runs, not the base commit's.
    expect(step({ "01": baseReport("local", "dev.tapdance.demo") }, {}).calls).toEqual(["device release"]);
  });

  it("the guide's job with a run on the base commit checks out twice without credentials and runs the same scenarios twice", () => {
    const block = [...read(GUIDE).matchAll(/```yaml\n([\s\S]*?)```/g)].map((m) => m[1]!).find((b) => b.includes("baseline-run: true"))!;
    const s = parse(block) as Step[];
    const checkout = workflow().jobs["verify"]!.steps.find((x) => x.uses?.startsWith("actions/checkout@"))!.uses;
    expect(s.map((x) => x.uses)).toEqual([checkout, `mirzemehdi/tapdance/actions/verify@v${version}`, checkout, undefined, `mirzemehdi/tapdance/actions/verify@v${version}`]);
    // A run started by a comment has no pull request event: the command handed the base commit over.
    expect(s[0]!.with).toEqual({ ref: "${{ github.event.pull_request.base.sha || inputs.base }}", "persist-credentials": false });
    expect(s[2]!.with).toEqual({ "persist-credentials": false });
    // The same check of the commit as in the workflow, after the checkout of the pull request.
    expect(s[3]).toEqual(workflow().jobs["verify"]!.steps.find((x) => x.if === "github.event_name == 'workflow_dispatch'"));
    expect(s[1]!.with).toEqual({ "baseline-run": true, scenarios: s[4]!.with!["scenarios"] });
    expect(Object.keys(s[4]!.with!)).toEqual(["scenarios"]);
    expect(s[1]!.env).toEqual(s[4]!.env);
  });

  it("the emulator action switches KVM on, brings the emulator package before the system image, and starts a worker, not a host (fake tapdance and sdkmanager)", () => {
    const s = steps(EMULATOR);
    expect(action(EMULATOR).inputs["api-level"]!.default).toBe("34");
    const kvm = s.findIndex((x) => x.run?.includes("/etc/udev/rules.d/"));
    const image = s.findIndex((x) => x.run?.includes("tapdance devices install"));
    const worker = s.findIndex((x) => x.run?.includes("tapdance worker install"));
    expect(kvm).toBeGreaterThan(-1);
    expect([kvm < image, image < worker]).toEqual([true, true]);
    // The worker is refused before it starts on a runner where KVM cannot be used.
    expect(s[worker]!.run!.indexOf("tapdance worker check --android-only")).toBeLessThan(s[worker]!.run!.indexOf("tapdance worker install"));
    // `tapdance host up` and scripts/host-setup.sh are for a machine that stays: they install a service and
    // Tailscale, and power a cloud machine off when it is idle.
    for (const x of s) expect(x.run ?? "").not.toMatch(/host up|host-setup|--service|tailscale/i);
    expect(s[image]!.env).toEqual({ API_LEVEL: "${{ inputs.api-level }}" });
    // FAKE executables: both only write down their arguments. Nothing is downloaded and no device starts.
    const fake = '#!/bin/bash\necho "$(basename "$0") $*" >> "$RUNNER_TEMP/calls"\n';
    const sdk = mkdtempSync(join(tmpdir(), "td-act-sdk-"));
    mkdirSync(join(sdk, "cmdline-tools", "latest", "bin"), { recursive: true });
    writeFileSync(join(sdk, "cmdline-tools", "latest", "bin", "sdkmanager"), fake);
    chmodSync(join(sdk, "cmdline-tools", "latest", "bin", "sdkmanager"), 0o755);
    const r = runStep(s[image]!.run!, fake, { ANDROID_HOME: sdk, API_LEVEL: "34" });
    expect([r.code, r.stderr]).toEqual([0, ""]);
    // Without the emulator package the image's installer knows no Android: the package comes first.
    expect(readFileSync(join(r.temp, "calls"), "utf8").trimEnd().split("\n")).toEqual(["sdkmanager --install emulator", "tapdance devices install android 34"]);
    // A runner with no Android SDK is told so, and nothing is installed.
    const none = runStep(s[image]!.run!, fake, { ANDROID_HOME: mkdtempSync(join(tmpdir(), "td-act-sdk-")), API_LEVEL: "34" });
    expect([none.code, existsSync(join(none.temp, "calls"))]).toEqual([1, false]);
    expect(none.stdout).toContain("::error::");
  });

  it("the emulator action counts for an emulator the memory it gets, on a runner where the worker's own count leaves room for none (fake tapdance and free)", () => {
    const worker = steps(EMULATOR).find((x) => x.run?.includes("tapdance worker install"))!;
    // FAKE executables: `tapdance` only writes down its arguments, `free` answers with the memory the test names.
    const run = (totalKb: number) => {
      const bin = mkdtempSync(join(tmpdir(), "td-act-mem-"));
      writeFileSync(join(bin, "free"), `#!/bin/bash\nprintf '               total        used        free\\nMem:        ${totalKb}     1000000     2000000\\nSwap:             0           0           0\\n'\n`);
      chmodSync(join(bin, "free"), 0o755);
      const fake = '#!/bin/bash\necho "tapdance $*" >> "$RUNNER_TEMP/calls"\n';
      writeFileSync(join(bin, "tapdance"), fake);
      chmodSync(join(bin, "tapdance"), 0o755);
      const r = runStep(worker.run!, fake, { PATH: `${bin}:${process.env["PATH"] ?? ""}` });
      expect([r.code, r.stderr]).toEqual([0, ""]);
      return readFileSync(join(r.temp, "calls"), "utf8").trimEnd().split("\n");
    };
    // A private repository's runner: 7,931 MB. The worker keeps 4 GiB and counts 4 GiB for an emulator,
    // so none would start; the emulator is given 2 GiB, and that is what is counted, before the worker starts.
    expect(run(8121344)).toEqual([
      "tapdance worker check --android-only",
      "tapdance simlock -- --local config set capacity.config.ramBudget.androidBytesPerDevice 2147483648",
      "tapdance worker install",
    ]);
    // A public repository's runner: the worker's own count is left alone.
    expect(run(16373248)).toEqual(["tapdance worker check --android-only", "tapdance worker install"]);
    expect(run(8388608)).toEqual(["tapdance worker check --android-only", "tapdance worker install"]);
  });

  it("the emulator action removes tools the job does not use when the disk is too small for an emulator and a build, on a GitHub-hosted runner only, and `free-disk: false` switches that off (fake df and sudo)", () => {
    const name = "Free disk for the emulator";
    const step = steps(EMULATOR).find((x) => x.name === name)!;
    expect(action(EMULATOR).inputs["free-disk"]!.default).toBe("true");
    expect(step.env).toMatchObject({ FREE_DISK: "${{ inputs.free-disk }}" });
    // Before the step that fills the disk first.
    const names = steps(EMULATOR).map((x) => x.name);
    expect(names.indexOf(name)).toBeLessThan(names.indexOf("Install the emulator and the system image"));
    // FAKE executables: `df` answers with the free disk the test names (14 GiB more once `sudo` has run),
    // `sudo` only writes down its arguments. Nothing is removed on this machine.
    const run = (freeKb: number, env: Record<string, string>) => {
      const bin = mkdtempSync(join(tmpdir(), "td-act-disk-"));
      writeFileSync(
        join(bin, "df"),
        `#!/bin/bash\nfree=${freeKb}\n[ -f "$RUNNER_TEMP/calls" ] && free=$((free + 14680064))\nprintf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/root 75000000 1 %s 50%% /\\n' "$free"\n`,
      );
      chmodSync(join(bin, "df"), 0o755);
      const sudo = '#!/bin/bash\necho "sudo $*" >> "$RUNNER_TEMP/calls"\n';
      writeFileSync(join(bin, "sudo"), sudo);
      chmodSync(join(bin, "sudo"), 0o755);
      const r = runStep(step.run!, sudo, { PATH: `${bin}:${process.env["PATH"] ?? ""}`, ...env }, "sudo");
      expect([r.code, r.stderr]).toEqual([0, ""]);
      const calls = join(r.temp, "calls");
      return { calls: existsSync(calls) ? readFileSync(calls, "utf8").trimEnd().split("\n") : [], stdout: r.stdout };
    };
    const hosted = { FREE_DISK: "true", RUNNER_ENVIRONMENT: "github-hosted" };
    // A private repository's runner starts with about 14 GB free: the folders that ran there by hand go.
    const small = run(14680064, hosted);
    expect(small.calls).toEqual(["sudo rm -rf /usr/share/dotnet /opt/ghc /usr/local/.ghcup /opt/hostedtoolcache/CodeQL /usr/share/swift"]);
    expect(small.stdout).toMatch(/14 GB.*28 GB/);
    // Enough room: nothing is touched and nothing is said.
    expect(run(20971520, hosted)).toEqual({ calls: [], stdout: "" });
    // Switched off, or a runner whose tools are someone's own: only a line that says so.
    for (const env of [{ ...hosted, FREE_DISK: "false" }, { ...hosted, RUNNER_ENVIRONMENT: "self-hosted" }]) {
      const kept = run(14680064, env);
      expect(kept.calls).toEqual([]);
      expect(kept.stdout).toMatch(/nothing is removed/i);
    }
  });

  /** A report.json written by hand, with this verdict. */
  const report = (verdict: string) =>
    JSON.stringify({
      scenario: "signin",
      durationMs: 1500,
      device: { platform: "android", model: "Pixel 8", osVersion: "34" },
      summary: { passed: 1, failed: 0, skipped: 0 },
      steps: [{ index: 1, name: "launch_app", status: "pass", durationMs: 1500 }],
      checks: [],
      verdict: { status: verdict, criteria: [{ kind: "step", name: "1 launch_app", status: verdict, reason: "as written" }] },
    });

  it("the verdict step fails the job by fail-on, and a scenario that left no report is never a pass (built CLI, reports written by hand)", () => {
    const script = steps(VERIFY).find((x) => x.run?.includes("--fail-on"))!.run!;
    const real = `#!/bin/bash\nexec "${process.execPath}" "${cli}" "$@"\n`;
    const verdictStep = (failOn: string, verdicts: Array<string | undefined>) => {
      const temp = mkdtempSync(join(tmpdir(), "td-act-"));
      verdicts.forEach((v, i) => {
        const dir = join(temp, "tapdance-proof", "runs", String(i + 1).padStart(2, "0"));
        mkdirSync(dir, { recursive: true });
        if (v) writeFileSync(join(dir, "report.json"), report(v));
      });
      // A folder the action did not number is not read.
      mkdirSync(join(temp, "tapdance-proof", "runs", "extra"));
      const r = runStep(script, real, { RUNNER_TEMP: temp, FAIL_ON: failOn, TAPDANCE_HOME: join(temp, "home") });
      return [r.code, existsSync(join(temp, "output")) ? readFileSync(join(temp, "output"), "utf8").trim() : ""];
    };
    expect(verdictStep("fail", ["pass", "pass"])).toEqual([0, "verdict=pass"]);
    expect(verdictStep("fail", ["pass", "fail"])).toEqual([12, "verdict=fail"]);
    expect(verdictStep("fail", ["pass", "unsure"])).toEqual([0, "verdict=unsure"]);
    expect(verdictStep("unsure", ["pass", "unsure"])).toEqual([12, "verdict=unsure"]);
    expect(verdictStep("never", ["fail"])).toEqual([0, "verdict=fail"]);
    expect(verdictStep("fail", ["pass", undefined])).toEqual([12, "verdict=unsure"]);
    expect(verdictStep("never", ["pass", undefined])).toEqual([0, "verdict=unsure"]);
  });

  it("the comment action writes a comment that says no result when a run, or the whole artifact, is missing (built CLI)", () => {
    const s = steps(COMMENT);
    // A download that fails (the first job uploaded nothing) does not stop the comment.
    const download = s.find((x) => x.uses?.startsWith("actions/download-artifact@"))!;
    expect([download.id, download["continue-on-error"]]).toEqual(["download", true]);
    const step = s.find((x) => x.run?.includes("tapdance proof comment"))!;
    expect(step.env).toMatchObject({ DOWNLOAD: "${{ steps.download.outcome }}" });
    const script = step.run!;
    const real = `#!/bin/bash\nexec "${process.execPath}" "${cli}" "$@"\n`;
    const write = (download: string, folders: Record<string, string | undefined>) => {
      const temp = mkdtempSync(join(tmpdir(), "td-act-"));
      for (const [name, report] of Object.entries(folders)) {
        mkdirSync(join(temp, "tapdance-proof", "runs", name), { recursive: true });
        if (report) writeFileSync(join(temp, "tapdance-proof", "runs", name, "report.json"), report);
      }
      const r = runStep(script, real, {
        RUNNER_TEMP: temp,
        TAPDANCE_HOME: join(temp, "home"),
        DOWNLOAD: download,
        COMMIT: "0123abc",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_RUN_ID: "7",
        GITHUB_STEP_SUMMARY: join(temp, "summary"),
      });
      const file = join(temp, "tapdance-proof", "comment.md");
      return [r.code, existsSync(file) ? readFileSync(file, "utf8") : r.stderr] as const;
    };
    const none = write("failure", {});
    expect(none[0]).toBe(0);
    expect(none[1]).toContain("## Tapdance proof: NO RESULT");
    expect(none[1]).toContain("commit 0123abc");
    expect(none[1]).toContain("https://github.com/owner/repo/actions/runs/7");
    const half = write("success", { "01": report("pass"), "02": undefined, extra: undefined });
    expect(half[0]).toBe(0);
    expect(half[1]).toContain("| `02` | NO RESULT |");
    expect(half[1]).not.toContain("extra");
    // A download that failed half-way may have left some of the runs: none of them is read.
    const partial = write("failure", { "01": report("pass") });
    expect(partial[0]).toBe(0);
    expect(partial[1]).toContain("## Tapdance proof: NO RESULT");
    expect(partial[1]).not.toContain("signin");
    expect(write("success", { "01": report("pass") })[1]).toContain("## Tapdance proof: PASS");
  });

  it("with pictures switched on, the last steps show the pictures and link the recordings with the workflow's own token", () => {
    const s = steps(COMMENT);
    expect(action(COMMENT).inputs["pictures"]!.default).toBe("false");
    const on = "inputs.pictures == 'true'";
    const collect = s.find((x) => x.id === "pictures")!;
    const uploads = s.filter((x) => x.uses?.startsWith("actions/upload-artifact@") && x.id?.startsWith("recording-"));
    const show = s.find((x) => x.run?.includes("git/blobs"))!;
    expect(s.slice(-7)).toEqual([collect, ...uploads, show]);
    // After the verdict comment, which is posted whatever happens to the pictures.
    expect(s.findIndex((x) => x.run?.includes(`startswith("${PROOF_COMMENT_MARKER}")`))).toBeLessThan(s.indexOf(collect));
    // The step that reads the runs holds no token; the one that holds it runs no tapdance command.
    expect([collect.if, collect.env]).toEqual([on, { COMMIT: "${{ inputs.commit }}", DOWNLOAD: "${{ steps.download.outcome }}" }]);
    expect(collect.run).toContain("tapdance proof media");
    // A recording is an artifact of its own that is not zipped, and a step uploads one file: five steps, five links.
    expect(uploads.map((x) => [x.id, x.if, x.with])).toEqual(
      [1, 2, 3, 4, 5].map((n) => [
        `recording-${n}`,
        `${on} && steps.pictures.outputs.recording-${n} != ''`,
        { path: `\${{ steps.pictures.outputs.recording-${n} }}`, archive: false, overwrite: true },
      ]),
    );
    expect(uploads[0]!.uses).toBe(steps(VERIFY).find((x) => x.uses?.startsWith("actions/upload-artifact@"))!.uses);
    expect([show.if, show.env]).toEqual([
      on,
      {
        GH_TOKEN: "${{ inputs.github-token }}",
        PULL_REQUEST: "${{ inputs.pull-request }}",
        ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`RECORDING_${n}`, `\${{ steps.recording-${n}.outputs.artifact-url }}`])),
      },
    ]);
    expect(show.run).not.toMatch(/tapdance [a-z]/);
    expect(show.run).toContain(`startswith("${PROOF_MEDIA_MARKER}")`);
    expect(show.run).toContain('.user.login == "github-actions[bot]"');
    expect(show.run).toMatch(/\*\[!0-9\]\*/);
    // The pictures go under a ref that is no branch and no tag, one for each pull request.
    expect(show.run).toContain('ref="tapdance/proof/pr-$PULL_REQUEST"');
    expect(show.run).not.toMatch(/refs\/(heads|tags)/);
  });

  it("the picture steps keep the pictures in one commit under the pull request's ref, and the comment links each picture and each recording's artifact (built CLI, FAKE gh)", () => {
    const s = steps(COMMENT);
    const collect = s.find((x) => x.id === "pictures")!.run!;
    const show = s.find((x) => x.run?.includes("git/blobs"))!.run!;
    const real = `#!/bin/bash\nexec "${process.execPath}" "${cli}" "$@"\n`;
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(8)]);
    const collected = (files: Record<string, Buffer>, download = "success") => {
      const temp = mkdtempSync(join(tmpdir(), "td-act-"));
      const run = join(temp, "tapdance-proof", "runs", "01");
      mkdirSync(run, { recursive: true });
      writeFileSync(join(run, "report.json"), report("pass"));
      for (const [name, bytes] of Object.entries(files)) writeFileSync(join(run, name), bytes);
      // A run that left no report has no result, and a folder the verify action did not number is not read: nothing of either is shown.
      for (const name of ["02", "extra"]) {
        mkdirSync(join(temp, "tapdance-proof", "runs", name));
        writeFileSync(join(temp, "tapdance-proof", "runs", name, "recording.mp4"), mp4);
      }
      writeFileSync(join(temp, "tapdance-proof", "runs", "extra", "report.json"), report("pass"));
      const r = runStep(collect, real, { RUNNER_TEMP: temp, TAPDANCE_HOME: join(temp, "home"), DOWNLOAD: download, COMMIT: "0123abc" });
      expect([r.code, r.stderr]).toEqual([0, ""]);
      const output = join(temp, "output");
      return { dir: join(temp, "tapdance-proof"), outputs: existsSync(output) ? readFileSync(output, "utf8").trimEnd().split("\n") : [] };
    };
    const both = collected({ "proof-pairs.png": png, "recording.mp4": mp4 });
    const dir = both.dir;
    expect(readdirSync(join(dir, "pictures")).sort()).toEqual(["01-proof-pairs.png", "02-recording.mp4", "media.md"]);
    // The step says where each recording is, for the upload step of its number.
    expect(both.outputs).toEqual([`recording-1=${dir}/pictures/02-recording.mp4`]);
    // Six recordings: five get an upload step, and so a link.
    const six = collected(Object.fromEntries(["", "-2", "-3", "-4", "-5", "-6"].map((n) => [`recording${n}.mp4`, mp4])));
    expect(six.outputs).toEqual([1, 2, 3, 4, 5].map((n) => `recording-${n}=${six.dir}/pictures/0${n}-recording${n === 1 ? "" : `-${n}`}.mp4`));
    const none = collected({});
    expect([none.outputs, existsSync(join(none.dir, "pictures", "media.md"))]).toEqual([[], false]);
    // A download that failed may have left only some of the runs: nothing is shown.
    const failed = collected({ "proof-pairs.png": png, "recording.mp4": mp4 }, "failure");
    expect([failed.outputs, existsSync(join(failed.dir, "pictures"))]).toEqual([[], false]);

    // FAKE gh: writes down its arguments and answers with ids it is told to answer with. It calls nothing.
    const [blob, tree, commit] = ["1", "2", "3"].map((c) => c.repeat(40)) as [string, string, string];
    const gh = `#!/bin/bash\necho "$*" >> "$RUNNER_TEMP/gh-calls"\ncase "$*" in\n*--paginate*) [ -z "$FAKE_OLD" ] || printf "%s\\n" $FAKE_OLD ;;\n*git/blobs*) echo "\${FAKE_BLOB-${blob}}" ;;\n*git/trees*) echo ${tree} ;;\n*git/commits*) echo ${commit} ;;\n*git/ref/*) exit "\${FAKE_REF:-0}" ;;\nesac\n`;
    const link = (id: number) => `https://github.com/owner/repo/actions/runs/9/artifacts/${id}`;
    const shown = (proof: string, env: Record<string, string> = {}) => {
      const temp = join(proof, "..");
      const r = runStep(show, gh, { RUNNER_TEMP: temp, GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "owner/repo", PULL_REQUEST: "7", FAKE_OLD: "11", RECORDING_1: link(51), ...env }, "gh");
      const file = join(temp, "gh-calls");
      const calls = existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n") : [];
      writeFileSync(file, "");
      return { code: r.code, calls: calls.filter(Boolean) };
    };
    const list = `api --paginate repos/owner/repo/issues/7/comments?per_page=100 --jq .[] | select(.user.login == "github-actions[bot]" and (.body | startswith("${PROOF_MEDIA_MARKER}"))) | .id`;
    const objects = [
      `api repos/owner/repo/git/blobs -f encoding=base64 -F content=@${dir}/picture.b64 --jq .sha`,
      `api repos/owner/repo/git/trees -f tree[][path]=01-proof-pairs.png -f tree[][mode]=100644 -f tree[][type]=blob -f tree[][sha]=${blob} --jq .sha`,
      `api repos/owner/repo/git/commits -f message=Tapdance proof pictures of pull request 7 -f tree=${tree} --jq .sha`,
      "api --silent repos/owner/repo/git/ref/tapdance/proof/pr-7",
    ];
    // A pull request that had pictures before: its ref moves to the new commit and its comment is written again.
    const again = shown(dir);
    expect(again.code).toBe(0);
    expect(again.calls).toEqual([
      list,
      ...objects,
      `api --silent --method PATCH repos/owner/repo/git/refs/tapdance/proof/pr-7 -f sha=${commit} -F force=true`,
      `api --silent --method PATCH repos/owner/repo/issues/comments/11 -F body=@${dir}/pictures.md`,
    ]);
    expect(readFileSync(join(dir, "picture.b64"), "utf8")).toBe(png.toString("base64"));
    const body = readFileSync(join(dir, "pictures.md"), "utf8");
    expect(body.startsWith(`${PROOF_MEDIA_MARKER}\n`)).toBe(true);
    expect(body).toContain("2. `signin`: screen recording");
    // Under the text, in its order: the picture by its file in that commit, the recording by its artifact.
    expect(body.trimEnd().split("\n").filter(Boolean).slice(-2)).toEqual([
      `![01-proof-pairs.png](https://github.com/owner/repo/blob/${commit}/01-proof-pairs.png?raw=true)`,
      `[02-recording.mp4](${link(51)}): a download, for a reader signed in to GitHub`,
    ]);
    // The first time: the ref and the comment are made.
    expect(shown(dir, { FAKE_REF: "1", FAKE_OLD: "" }).calls).toEqual([
      list,
      ...objects,
      `api --silent --method POST repos/owner/repo/git/refs -f ref=refs/tapdance/proof/pr-7 -f sha=${commit}`,
      `api --silent --method POST repos/owner/repo/issues/7/comments -F body=@${dir}/pictures.md`,
    ]);
    // Recordings and no picture: nothing is written to the repository. The sixth recording has no artifact of its own.
    const links = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`RECORDING_${n}`, link(50 + n)]));
    expect(shown(six.dir, links)).toEqual({ code: 0, calls: [list, `api --silent --method PATCH repos/owner/repo/issues/comments/11 -F body=@${six.dir}/pictures.md`] });
    const lines = readFileSync(join(six.dir, "pictures.md"), "utf8").trimEnd().split("\n").filter(Boolean).slice(-2);
    expect(lines).toEqual([`[05-recording-5.mp4](${link(55)}): a download, for a reader signed in to GitHub`, "`06-recording-6.mp4`: in the runs' files"]);
    // Nothing to show: the comment of the run before goes.
    expect(shown(none.dir)).toEqual({ code: 0, calls: [list, "api --silent --method DELETE repos/owner/repo/issues/comments/11"] });
    // A pull request that is no number, or a link that is not an artifact of this repository, stops the step before any call;
    // an answer that is no object id stops it before the id is used.
    expect(shown(dir, { PULL_REQUEST: "7 --repo other/repo" })).toEqual({ code: 1, calls: [] });
    expect(shown(dir, { RECORDING_1: "https://example.com/x) [more](https://example.com" })).toEqual({ code: 1, calls: [] });
    expect(shown(dir, { FAKE_BLOB: "x -f ref=refs/heads/main" })).toEqual({ code: 1, calls: [list, objects[0]] });
  });

  it("the comment action takes the pull request and the commit from the event, or from the inputs of a started run", () => {
    expect(action(COMMENT).inputs["pull-request"]!.default).toBe("${{ github.event.pull_request.number || github.event.inputs.pr }}");
    expect(action(COMMENT).inputs["commit"]!.default).toBe("${{ github.event.pull_request.head.sha || github.event.inputs.sha }}");
  });

  it("the command workflow starts on a new comment, with no permission of its own, and its one job checks nothing out, gets no secret and can only start a workflow and answer", () => {
    const w = workflow(COMMAND_WORKFLOW);
    expect(w.permissions).toEqual({});
    expect(w.on).toEqual({ issue_comment: { types: ["created"] } });
    expect(Object.keys(w.jobs)).toEqual(["command"]);
    const job = w.jobs["command"]!;
    expect(job.permissions).toEqual({ actions: "write", "pull-requests": "write" });
    expect(job["runs-on"]).toBe("ubuntu-latest");
    // Only a pull request's comment that starts with the command reaches a runner.
    expect(job.if).toBe("github.event.issue.pull_request && startsWith(github.event.comment.body, '/tapdance')");
    expect(job.steps).toEqual([{ uses: `mirzemehdi/tapdance/actions/command@v${version}`, with: { workflow: "tapdance-proof.yml" } }]);
    // The action is one script: it installs nothing, checks nothing out, and every value of the event reaches it through env.
    const s = steps(COMMAND);
    expect(s).toHaveLength(1);
    expect([s[0]!.uses, s[0]!.shell]).toEqual([undefined, "bash"]);
    expect(s[0]!.env).toEqual({
      GH_TOKEN: "${{ inputs.github-token }}",
      WORKFLOW: "${{ inputs.workflow }}",
      COMMENT_BODY: "${{ github.event.comment.body }}",
      COMMENT_ID: "${{ github.event.comment.id }}",
      COMMENTER: "${{ github.event.comment.user.login }}",
      ISSUE: "${{ github.event.issue.number }}",
      IS_PULL_REQUEST: "${{ github.event.issue.pull_request != null }}",
    });
    expect(action(COMMAND).inputs["github-token"]!.default).toBe("${{ github.token }}");
    const text = read(COMMAND_WORKFLOW) + read(COMMAND);
    // `workflow_run:` is the event; the word without the colon is in the name of a field of GitHub's answer.
    for (const word of ["actions/checkout", "secrets.", "pull_request_target", "workflow_run:", "npm install", "git "]) expect(text).not.toContain(word);
  });

  it("the command starts the proof workflow only for `/tapdance verify` on a pull request of this repository by someone who can write to it, on the commit GitHub named; everything else gets one fixed line or nothing (FAKE gh)", () => {
    const script = steps(COMMAND)[0]!.run!;
    const sha = "a".repeat(40);
    const base = "b".repeat(40);
    // FAKE gh: writes down its arguments and answers with what the test names. It calls nothing.
    const gh = `#!/bin/bash\necho "$*" >> "$RUNNER_TEMP/gh-calls"\ncase "$*" in\n*collaborators/*) echo "\${FAKE_PERMISSION-write}" ;;\n*pulls/*) printf "%s\\n" "\${FAKE_STATE-open}" "\${FAKE_HEAD_REPO-owner/repo}" "\${FAKE_REF-feature/x}" "\${FAKE_SHA-${sha}}" "\${FAKE_BASE-${base}}" ;;\n*/runs\\?*) echo "\${FAKE_RUN-}" ;;\n*/rerun) exit "\${FAKE_RERUN:-0}" ;;\n*dispatches*) exit "\${FAKE_DISPATCH:-0}" ;;\nesac\n`;
    const run = (env: Record<string, string> = {}) => {
      const temp = mkdtempSync(join(tmpdir(), "td-act-cmd-"));
      const r = runStep(script, gh, { RUNNER_TEMP: temp, GITHUB_REPOSITORY: "owner/repo", WORKFLOW: "tapdance-proof.yml", COMMENT_BODY: "/tapdance verify", COMMENT_ID: "99", COMMENTER: "alice", ISSUE: "7", IS_PULL_REQUEST: "true", ...env }, "gh");
      const file = join(temp, "gh-calls");
      return { code: r.code, calls: existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n") : [], temp };
    };
    const permission = "api repos/owner/repo/collaborators/alice/permission --jq .permission";
    const pull = "api repos/owner/repo/pulls/7 --jq .state, .head.repo.full_name, .head.ref, .head.sha, .base.sha";
    const runs = `api repos/owner/repo/actions/workflows/tapdance-proof.yml/runs?event=pull_request&head_sha=${sha}&per_page=1 --jq .workflow_runs[0] // empty | "\\(.id) \\(.status)"`;
    const rerun = "api --silent --method POST repos/owner/repo/actions/runs/123/rerun";
    const dispatch = `api --silent --method POST repos/owner/repo/actions/workflows/tapdance-proof.yml/dispatches -f ref=feature/x -f inputs[pr]=7 -f inputs[sha]=${sha} -f inputs[base]=${base}`;
    const seen = "api --silent --method POST repos/owner/repo/issues/comments/99/reactions -f content=rocket";
    const answer = (line: string) => `api --silent --method POST repos/owner/repo/issues/7/comments -f body=${line}`;
    const noWrite = answer("Tapdance did not start: `/tapdance verify` needs write access to this repository.");
    // No run of a push for this commit: the workflow is started by `workflow_dispatch`.
    const started = { code: 0, calls: [permission, pull, runs, dispatch, seen] };

    // The command, by someone who can write: the workflow is started on the branch, for the commit GitHub named.
    expect(run()).toMatchObject(started);
    expect(run({ FAKE_PERMISSION: "admin" })).toMatchObject(started);
    // Only the first line counts. What follows it is text: none of it runs, none of it is passed on.
    const more = run({ COMMENT_BODY: '/tapdance verify\r\n$(touch "$RUNNER_TEMP/ran"); touch "$RUNNER_TEMP/ran" `touch ran`\n-f ref=main' });
    expect(more).toMatchObject(started);
    expect(existsSync(join(more.temp, "ran"))).toBe(false);
    expect(run({ COMMENT_BODY: "/tapdance verify  " })).toMatchObject(started);

    // The run a push started for this commit is started again: it is the one the pull request's list of checks shows.
    expect(run({ FAKE_RUN: "123 completed" })).toMatchObject({ code: 0, calls: [permission, pull, runs, rerun, seen] });
    // While that run is still going, nothing is started and nothing is cancelled.
    const going = answer("Tapdance did not start: a proof run for this commit is already going.");
    for (const status of ["queued", "in_progress", "waiting"]) expect([status, run({ FAKE_RUN: `123 ${status}` })]).toMatchObject([status, { code: 0, calls: [permission, pull, runs, going] }]);
    // A run that cannot be started again (too old), and an answer that names no run: the workflow is started as when there is none.
    expect(run({ FAKE_RUN: "123 completed", FAKE_RERUN: "1" })).toMatchObject({ code: 0, calls: [permission, pull, runs, rerun, dispatch, seen] });
    expect(run({ FAKE_RUN: "1/../../x completed" })).toMatchObject(started);

    // A comment on an issue, and a comment that only looks like the command: nothing, not even a call.
    expect(run({ IS_PULL_REQUEST: "false" })).toMatchObject({ code: 0, calls: [] });
    for (const body of ["/tapdancer verify", " /tapdance verify", "please /tapdance verify", "/tapdanceverify"]) expect([body, run({ COMMENT_BODY: body }).calls]).toEqual([body, []]);
    // Another word after `/tapdance`: one line that names the command, and nothing started.
    const unknown = answer("Tapdance knows one command: `/tapdance verify`, alone on the first line of a comment.");
    for (const body of ["/tapdance", "/tapdance verify now", "/tapdance screenshot home", "/tapdance verify; echo x"]) expect([body, run({ COMMENT_BODY: body })]).toMatchObject([body, { code: 0, calls: [unknown] }]);

    // Someone who can only read, or not even that: refused before the pull request is looked at.
    for (const level of ["read", "none", ""]) expect([level, run({ FAKE_PERMISSION: level })]).toMatchObject([level, { code: 0, calls: [permission, noWrite] }]);
    // A name that is no user's login (a bot's, or text shaped like a path) is not put into a call.
    for (const name of ["dependabot[bot]", "alice/../../actions", "alice --jq .", ""]) expect([name, run({ COMMENTER: name })]).toMatchObject([name, { code: 0, calls: [noWrite] }]);
    // A fork's pull request (or one whose repository is gone), and a closed one.
    const fork = answer("Tapdance did not start: this pull request comes from a fork, and a fork's code is not run.");
    for (const repo of ["mallory/repo", "null"]) expect([repo, run({ FAKE_HEAD_REPO: repo })]).toMatchObject([repo, { code: 0, calls: [permission, pull, fork] }]);
    expect(run({ FAKE_STATE: "closed" })).toMatchObject({ code: 0, calls: [permission, pull, answer("Tapdance did not start: this pull request is not open.")] });
    // The branch's workflow file cannot be started (it has no `workflow_dispatch`, or is not there): said, and the job fails.
    expect(run({ FAKE_DISPATCH: "1" })).toMatchObject({
      code: 1,
      calls: [permission, pull, runs, dispatch, answer("Tapdance did not start: the workflow `tapdance-proof.yml` on this pull request's branch could not be started. It needs `workflow_dispatch` with the inputs `pr`, `sha` and `base`.")],
    });

    // A value that is not what it should be stops the step before it is used in a call.
    expect(run({ ISSUE: "7 --repo other/repo" })).toMatchObject({ code: 1, calls: [] });
    expect(run({ COMMENT_ID: "99/../x" })).toMatchObject({ code: 1, calls: [] });
    expect(run({ WORKFLOW: "../../dispatches -f x" })).toMatchObject({ code: 1, calls: [] });
    expect(run({ FAKE_SHA: "x -f ref=main" })).toMatchObject({ code: 1, calls: [permission, pull] });
    expect(run({ FAKE_REF: "" })).toMatchObject({ code: 1, calls: [permission, pull] });
    expect(run({ FAKE_BASE: "main -f ref=main" })).toMatchObject({ code: 1, calls: [permission, pull] });
  });

  it("a leg of a job matrix gets a session and an artifact of its own, and its runs a folder of its name; a name that is not letters, digits and - is refused; with no leg all is as before (FAKE npm, fake tapdance)", () => {
    const s = steps(VERIFY);
    expect(action(VERIFY).inputs["leg"]!.default).toBe("");
    const install = s.find((x) => x.run?.includes("npm install"))!;
    expect(install.id).toBe("install");
    expect(install.env).toEqual({ ACTION_PATH: "${{ github.action_path }}", TAPDANCE_VERSION: "${{ inputs.version }}", LEG: "${{ inputs.leg }}" });
    // FAKE npm: writes down its arguments and installs nothing. `node` is the real one and reads this repository's package.json.
    const npm = '#!/bin/bash\necho "npm $*" >> "$RUNNER_TEMP/calls"\n';
    const installed = (env: Record<string, string>) => {
      const temp = mkdtempSync(join(tmpdir(), "td-act-"));
      const r = runStep(install.run!, npm, { RUNNER_TEMP: temp, GITHUB_ENV: join(temp, "env"), ACTION_PATH: join(root, "actions", "verify"), TAPDANCE_VERSION: "", GITHUB_RUN_ID: "7", GITHUB_RUN_ATTEMPT: "2", GITHUB_JOB: "testers", ...env }, "npm");
      const file = (name: string) => (existsSync(join(temp, name)) ? readFileSync(join(temp, name), "utf8").trimEnd() : "");
      return { code: r.code, stdout: r.stdout, calls: file("calls"), env: file("env") };
    };
    const npmCall = `npm install --global tapdance-cli@${version}`;
    // No leg: the session of before. Every leg of a job matrix has the same $GITHUB_JOB, so a leg's name tells the sessions apart.
    expect(installed({ LEG: "" })).toEqual({ code: 0, stdout: "", calls: npmCall, env: "TAPDANCE_SESSION_ID=gha-7-2-testers" });
    expect(installed({})).toMatchObject({ code: 0, env: "TAPDANCE_SESSION_ID=gha-7-2-testers" });
    expect(installed({ LEG: "reads-everything" })).toEqual({ code: 0, stdout: "", calls: npmCall, env: "TAPDANCE_SESSION_ID=gha-7-2-testers-reads-everything" });
    expect(installed({ LEG: "Persona-2" }).env).toBe("TAPDANCE_SESSION_ID=gha-7-2-testers-Persona-2");
    // A session the job set itself is kept, with a leg too.
    expect(installed({ LEG: "reads-everything", TAPDANCE_SESSION_ID: "mine" })).toMatchObject({ code: 0, env: "" });
    // The name goes into a folder's name and an artifact's name: anything else is refused before Tapdance is installed.
    for (const leg of ["a b", "a/b", "..", "a_b", "a.b", "é", "a\nb", "$(touch x)", "*", "a".repeat(65)]) {
      const refused = installed({ LEG: leg });
      expect([leg, refused.code, refused.calls, refused.env]).toEqual([leg, 1, "", ""]);
      expect(refused.stdout).toContain("::error::The leg input");
    }
    expect(installed({ LEG: "a".repeat(65) }).stdout).toContain("::error::The leg input may hold 64 characters at most");
    expect(installed({ LEG: "a".repeat(64) }).code).toBe(0);

    // The runs of a leg are in a folder of its name, so the folders of two legs can be put side by side.
    const run = s.find((x) => x.run?.includes("tapdance run"))!;
    // FAKE executable: writes down its arguments and leaves an empty report.json. No device.
    const fake = '#!/bin/bash\necho "$*" >> "$RUNNER_TEMP/calls"\nif [ "$1" = run ]; then touch "$5/report.json"; fi\n';
    const temp = mkdtempSync(join(tmpdir(), "td-act-"));
    const runs = join(temp, "tapdance-proof", "runs");
    const SCENARIOS = "scenarios/persona-on-the-move.scenario.yaml\n";
    expect(runStep(run.run!, fake, { RUNNER_TEMP: temp, SCENARIOS, BASELINE_RUN: "true", LEG: "on-the-move" }).code).toBe(0);
    expect(runStep(run.run!, fake, { RUNNER_TEMP: temp, SCENARIOS, BASELINE_RUN: "false", LEG: "on-the-move" }).code).toBe(0);
    expect(readdirSync(runs)).toEqual(["on-the-move"]);
    expect(readdirSync(join(runs, "on-the-move")).sort()).toEqual(["01", "base"]);
    expect(readFileSync(join(temp, "calls"), "utf8").trimEnd().split("\n")).toEqual([
      `run scenarios/persona-on-the-move.scenario.yaml --keep-lease --out ${runs}/on-the-move/base/01`,
      `run scenarios/persona-on-the-move.scenario.yaml --keep-lease --out ${runs}/on-the-move/01 --baseline ${runs}/on-the-move/base/01 --baseline-changes unsure`,
    ]);

    // The verdict is read from the leg's folders (built CLI, reports written by hand).
    const verdict = s.find((x) => x.run?.includes("--fail-on"))!;
    expect(verdict.env).toEqual({ FAIL_ON: "${{ inputs.fail-on }}", LEG: "${{ inputs.leg }}" });
    const real = `#!/bin/bash\nexec "${process.execPath}" "${cli}" "$@"\n`;
    const verdictOf = (leg: string, folders: Record<string, string>) => {
      const t = mkdtempSync(join(tmpdir(), "td-act-"));
      for (const [folder, v] of Object.entries(folders)) {
        mkdirSync(join(t, "tapdance-proof", "runs", folder), { recursive: true });
        writeFileSync(join(t, "tapdance-proof", "runs", folder, "report.json"), report(v));
      }
      const r = runStep(verdict.run!, real, { RUNNER_TEMP: t, FAIL_ON: "fail", TAPDANCE_HOME: join(t, "home"), LEG: leg });
      return [r.code, readFileSync(join(t, "output"), "utf8").trim()];
    };
    // A numbered folder beside the leg's, and another leg's folder, are not this leg's runs.
    expect(verdictOf("on-the-move", { "on-the-move/01": "pass", "01": "fail", "reads-everything/01": "fail" })).toEqual([0, "verdict=pass"]);
    expect(verdictOf("on-the-move", { "on-the-move/01": "fail", "01": "pass" })).toEqual([12, "verdict=fail"]);
    expect(verdictOf("", { "01": "pass", "on-the-move/01": "fail" })).toEqual([0, "verdict=pass"]);

    // The artifact: the step of before with no leg, and with one a step that puts the leg's name after the artifact's.
    const uploads = s.filter((x) => x.uses?.startsWith("actions/upload-artifact@"));
    const files = { path: "${{ runner.temp }}/tapdance-proof/runs", "if-no-files-found": "warn" };
    expect(uploads.map((x) => [x.id, x.if, x.uses, x.with])).toEqual([
      ["upload", "always() && inputs.baseline-run != 'true' && inputs.leg == ''", uploads[0]!.uses, { name: "${{ inputs.artifact-name }}", ...files }],
      // Not after a leg's name was refused: that name does not become an artifact's.
      ["upload-leg", "always() && steps.install.outcome == 'success' && inputs.baseline-run != 'true' && inputs.leg != ''", uploads[0]!.uses, { name: "${{ inputs.artifact-name }}-${{ inputs.leg }}", ...files }],
    ]);
    expect(parse(read(VERIFY)).outputs["artifact-url"].value).toBe("${{ steps.upload.outputs.artifact-url || steps.upload-leg.outputs.artifact-url }}");
  });

  it("with legs, the comment action downloads every leg's artifact by a pattern into one folder; with none, the one artifact of before", () => {
    expect(action(COMMENT).inputs["legs"]!.default).toBe("");
    const downloads = steps(COMMENT).filter((x) => x.uses?.startsWith("actions/download-artifact@"));
    const path = "${{ runner.temp }}/tapdance-proof/runs";
    // With a name the pinned action downloads that one artifact into the path. With no name it downloads the
    // artifacts whose names fit the pattern, and with merge-multiple all of them into the path.
    expect(downloads.map((x) => [x.id, x.if, x["continue-on-error"], x.uses, x.with])).toEqual([
      ["download", "inputs.legs == ''", true, downloads[0]!.uses, { name: "${{ inputs.artifact-name }}", path }],
      ["download-legs", "inputs.legs != ''", true, downloads[0]!.uses, { pattern: "${{ inputs.artifact-name }}-*", "merge-multiple": true, path }],
    ]);
    // The one result of the legs is written and kept as an artifact after the comment is posted: what the
    // artifacts hold cannot keep the comment back.
    const s = steps(COMMENT);
    const result = s.find((x) => x.name === "Upload the one result")!;
    const post = s.findIndex((x) => x.run?.includes(`startswith("${PROOF_COMMENT_MARKER}")`));
    expect(s.slice(post + 1, post + 3).map((x) => [x.name, x.if])).toEqual([
      ["Write the one result", "inputs.legs != ''"],
      ["Upload the one result", "inputs.legs != ''"],
    ]);
    expect(s[post + 1]!.run).toContain("tapdance proof summary");
    expect(s.find((x) => x.run?.includes("tapdance proof comment"))!.run).not.toContain("proof summary");
    expect([result.if, result.uses, result.with]).toEqual([
      "inputs.legs != ''",
      steps(VERIFY).find((x) => x.uses?.startsWith("actions/upload-artifact@"))!.uses,
      { name: "tapdance-summary", path: "${{ runner.temp }}/tapdance-proof/summary", overwrite: true },
    ]);
  });

  it("with legs, one comment and one result for all of them: every leg is a row, a leg that left no report or uploaded nothing is no result and never a pass, and no leg's folder takes another's place (built CLI, folders written by hand)", () => {
    const step = steps(COMMENT).find((x) => x.run?.includes("tapdance proof comment"))!;
    const summary = steps(COMMENT).find((x) => x.name === "Write the one result")!;
    expect(summary.env).toBeUndefined();
    expect(step.env).toEqual({ COMMIT: "${{ inputs.commit }}", DOWNLOAD: "${{ steps.download.outcome }}", LEGS: "${{ inputs.legs }}", LEGS_DOWNLOAD: "${{ steps.download-legs.outcome }}" });
    const real = `#!/bin/bash\nexec "${process.execPath}" "${cli}" "$@"\n`;
    // A report as a run writes it has the folder it was written to, on the machine that ran it.
    const named = (scenario: string, verdict = "pass") => JSON.stringify({ ...JSON.parse(report(verdict)), scenario, evidenceDir: "/runner/temp/tapdance-proof/runs/01" });
    const write = (legs: string, files: Record<string, string>, download = "success", more?: (runs: string) => void) => {
      const temp = mkdtempSync(join(tmpdir(), "td-act-"));
      // What the download leaves: each leg's artifact holds a folder of the leg's name.
      for (const [path, content] of Object.entries(files)) {
        mkdirSync(join(temp, "tapdance-proof", "runs", path, ".."), { recursive: true });
        writeFileSync(join(temp, "tapdance-proof", "runs", path), content);
      }
      more?.(join(temp, "tapdance-proof", "runs"));
      // The step of the one mode ran, and the step of the other was skipped.
      const r = runStep(step.run!, real, {
        RUNNER_TEMP: temp,
        TAPDANCE_HOME: join(temp, "home"),
        DOWNLOAD: legs ? "skipped" : download,
        LEGS_DOWNLOAD: legs ? download : "skipped",
        LEGS: legs,
        COMMIT: "0123abc",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_RUN_ID: "7",
        GITHUB_STEP_SUMMARY: join(temp, "summary.md"),
      });
      const dir = join(temp, "tapdance-proof");
      // The step after the comment is posted: the one result, from the same folders.
      const result = legs && r.code === 0 ? runStep(summary.run!, real, { RUNNER_TEMP: temp, TAPDANCE_HOME: join(temp, "home") }) : undefined;
      const text = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : "");
      return { code: r.code, stdout: r.stdout, result: result?.code, dir, comment: text("comment.md"), summary: text("summary/summary.json") ? JSON.parse(text("summary/summary.json")) : undefined };
    };
    const LEGS = "new-and-in-a-hurry\n\non-the-move\nreads-and-goes-back\n";
    const claims = JSON.stringify({ version: 1, findings: [{ title: "The list feels slow", source: "agent", evidence: "none" }] });

    // Three legs: one with a run that passed and one that left no report, one whose only run left no report, one that uploaded nothing.
    const three = write(LEGS, {
      "new-and-in-a-hurry/01/report.json": named("New and in a hurry"),
      "new-and-in-a-hurry/01/findings.json": claims,
      "new-and-in-a-hurry/02/no-report.txt": "No report from the run of b.yaml\n",
      "on-the-move/01/no-report.txt": "No report from the run of a.yaml\n",
      // A leg's runs on the base commit are no runs of their own.
      "new-and-in-a-hurry/base/01/report.json": named("New and in a hurry"),
    });
    expect([three.code, three.result]).toEqual([0, 0]);
    expect(three.stdout).not.toContain("::warning::");
    expect(three.comment).toContain("## Tapdance proof: NO RESULT");
    expect(three.comment).toContain("4 scenarios: 3 no result · 0 failed · 0 unsure · 1 passed");
    for (const row of ["| `New and in a hurry` | PASS |", "| `new-and-in-a-hurry-02` | NO RESULT |", "| `on-the-move-01` | NO RESULT |", "| `reads-and-goes-back` | NO RESULT |"]) expect(three.comment).toContain(row);
    // Side by side, each under its leg's name: the first run of one leg does not take the place of another's.
    expect(readdirSync(join(three.dir, "legs")).sort()).toEqual(["new-and-in-a-hurry-01", "new-and-in-a-hurry-02", "on-the-move-01"]);
    expect(readdirSync(join(three.dir, "legs", "new-and-in-a-hurry-01")).sort()).toEqual(["findings.json", "report.json"]);
    expect(readdirSync(join(three.dir, "legs", "on-the-move-01"))).toEqual(["no-report.txt"]);
    // The one result: a row per run, the legs with no report too, and what a leg found counted in its row.
    expect(readdirSync(join(three.dir, "summary")).sort()).toEqual(["summary-message.txt", "summary.html", "summary.json"]);
    expect(three.summary.verdict).toBe("no-result");
    expect(three.summary.runs.map((r: { folder: string; verdict?: string; findings?: unknown }) => [r.folder, r.verdict, r.findings])).toEqual([
      ["new-and-in-a-hurry-02", undefined, undefined],
      ["on-the-move-01", undefined, undefined],
      ["reads-and-goes-back", undefined, undefined],
      ["new-and-in-a-hurry-01", "pass", { tapdance: 0, agentWithEvidence: 0, agentWithoutEvidence: 1, reproduced: 0 }],
    ]);
    expect(readFileSync(join(three.dir, "..", "summary.md"), "utf8")).toBe(three.comment);

    // Every leg passed: a pass, with three rows.
    const all = write(LEGS, Object.fromEntries(["new-and-in-a-hurry", "on-the-move", "reads-and-goes-back"].map((leg) => [`${leg}/01/report.json`, named(leg)])));
    expect(all.comment).toContain("## Tapdance proof: PASS");
    expect(all.comment).toContain("3 scenarios: 0 failed · 0 unsure · 3 passed");
    expect(all.summary).toMatchObject({ verdict: "pass", runs: [{ folder: "new-and-in-a-hurry-01" }, { folder: "on-the-move-01" }, { folder: "reads-and-goes-back-01" }] });
    // One leg failed and one uploaded nothing: the failure leads, and both are rows.
    const failed = write(LEGS, { "new-and-in-a-hurry/01/report.json": named("New and in a hurry"), "on-the-move/01/report.json": named("On the move", "fail") });
    expect(failed.comment).toContain("## Tapdance proof: FAIL");
    expect(failed.comment).toContain("| `reads-and-goes-back` | NO RESULT |");
    // No leg uploaded anything, and a download that failed half-way (it may have left some of the runs): every leg is no result.
    for (const none of [write(LEGS, {}), write(LEGS, { "new-and-in-a-hurry/01/report.json": named("New and in a hurry") }, "failure")]) {
      expect(none.code).toBe(0);
      expect(none.comment).toContain("## Tapdance proof: NO RESULT");
      expect(none.comment).toContain("3 scenarios: 3 no result · 0 failed · 0 unsure · 0 passed");
      expect(none.comment).not.toContain("PASS |");
      expect(none.summary.runs.map((r: { folder: string }) => r.folder)).toEqual(["new-and-in-a-hurry", "on-the-move", "reads-and-goes-back"]);
    }
    // Runs that were downloaded and that no named leg owns are not read, and they are not passed over either: a leg
    // that ran and failed, and whose name is not in `legs`, does not leave a pass. One run with no result stands for
    // them, and the log has their number and no name from an artifact.
    const drift = write("new-and-in-a-hurry\n", {
      "new-and-in-a-hurry/01/report.json": named("New and in a hurry"),
      "on-the-move/01/report.json": named("On the move", "fail"),
      "on-the-move/02/report.json": named("On the move again"),
      "01/report.json": named("Beside the legs", "fail"),
    });
    expect([drift.code, drift.result]).toEqual([0, 0]);
    expect(drift.comment).toContain("## Tapdance proof: NO RESULT");
    expect(drift.comment).toContain("2 scenarios: 1 no result · 0 failed · 0 unsure · 1 passed");
    expect(drift.comment).toContain("| `runs of legs not named` | NO RESULT |");
    expect(drift.comment).not.toMatch(/On the move|Beside the legs/);
    expect(drift.stdout).toContain("::warning::3 run folders were downloaded that belong to no leg the legs input names");
    expect(drift.stdout).not.toContain("on-the-move");
    expect(drift.summary).toMatchObject({ verdict: "no-result", runs: [{ folder: "runs of legs not named" }, { folder: "new-and-in-a-hurry-01" }] });
    // A line's spaces and tabs at its ends are not part of a leg's name.
    const spaced = write("  new-and-in-a-hurry \n\ton-the-move\t\r\n \t \n", { "new-and-in-a-hurry/01/report.json": named("New and in a hurry"), "on-the-move/01/report.json": named("On the move") });
    expect(spaced.code).toBe(0);
    expect(spaced.comment).toContain("2 scenarios: 0 failed · 0 unsure · 2 passed");
    // A leg's name that is not letters, digits and -, or is longer than 64, stops the step before a folder of that name is looked for.
    for (const legs of ["on-the-move\n../01\n", "a b\n", "*\n", `${"a".repeat(65)}\n`]) {
      const refused = write(legs, { "01/report.json": named("Beside the legs") });
      expect([legs, refused.code, refused.comment]).toEqual([legs, 1, ""]);
      expect(refused.stdout).toContain("::error::The legs input");
    }
    // A leg can be named `base`: left out of `legs`, its failed run leaves no pass either.
    const base = write("new-and-in-a-hurry\n", { "new-and-in-a-hurry/01/report.json": named("New and in a hurry"), "base/01/report.json": named("Base", "fail") });
    expect(base.comment).toContain("## Tapdance proof: NO RESULT");
    expect(base.comment).toContain("| `runs of legs not named` | NO RESULT |");
    expect(base.stdout).toContain("::warning::1 run folders were downloaded");
    // A link named as a run's folder in a leg's folder is not followed: what it points at is not read.
    const linked = write("on-the-move\n", { "on-the-move/01/report.json": named("On the move") }, "success", (runs) => {
      mkdirSync(join(runs, "..", "elsewhere"));
      writeFileSync(join(runs, "..", "elsewhere", "report.json"), named("Elsewhere", "fail"));
      symlinkSync(join(runs, "..", "elsewhere"), join(runs, "on-the-move", "02"));
    });
    expect([linked.code, linked.result]).toEqual([0, 0]);
    expect(linked.comment).toContain("## Tapdance proof: PASS");
    expect(linked.comment).not.toContain("Elsewhere");
    expect(readdirSync(join(linked.dir, "legs"))).toEqual(["on-the-move-01"]);
    // A `legs` of spaces and empty lines names no leg: the comment is the one of no legs, and the step after it
    // has no result to write and does not fail the job.
    const blank = write("  \n\t\n", { "on-the-move/01/report.json": named("On the move") });
    expect([blank.code, blank.result, blank.summary]).toEqual([0, 0, undefined]);
    expect(blank.comment).toContain("## Tapdance proof: NO RESULT");
    // A leg named twice would be a second row with no result: it is refused.
    const twice = write("on-the-move\nnew-and-in-a-hurry\non-the-move\n", { "on-the-move/01/report.json": named("On the move") });
    expect([twice.code, twice.comment]).toEqual([1, ""]);
    expect(twice.stdout).toContain("::error::The legs input names a leg twice");
    // With no legs: the numbered folders of the one artifact, as before, and no result of several runs is written.
    const one = write("", { "01/report.json": named("Signin"), "on-the-move/01/report.json": named("On the move", "fail") });
    expect(one.comment).toContain("## Tapdance proof: PASS");
    expect([existsSync(join(one.dir, "summary")), existsSync(join(one.dir, "legs"))]).toEqual([false, false]);
  });

  it("the testers workflow runs one leg per tester on the runner's own emulator, lets every leg finish, and its last job reads every leg and runs none of the pull request's code", () => {
    const w = workflow(TESTERS_WORKFLOW);
    expect(w.permissions).toEqual({});
    expect(Object.keys(w.on)).toEqual(["pull_request"]);
    for (const event of ["pull_request_target", "issue_comment", "workflow_run", "secrets."]) expect(read(TESTERS_WORKFLOW)).not.toContain(event);
    expect(Object.keys(w.jobs)).toEqual(["testers", "result"]);

    // The legs run the pull request's code: they can only read, get no secret and no token, and skip forks.
    const legs = w.jobs["testers"]!;
    expect(legs.permissions).toEqual({ contents: "read" });
    expect(legs.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
    expect(JSON.stringify(legs)).not.toContain("github.token");
    // A leg that fails does not cancel the others: each is a row of the one result.
    expect(legs.strategy!["fail-fast"]).toBe(false);
    const names = legs.strategy!.matrix["tester"]!;
    expect(names).toHaveLength(3);
    for (const name of names) expect(name).toMatch(/^[A-Za-z0-9-]+$/);
    const checkouts = legs.steps.filter((x) => x.uses?.startsWith("actions/checkout@"));
    expect(checkouts).toHaveLength(1);
    expect(checkouts[0]!.with?.["persist-credentials"]).toBe(false);
    expect(checkouts[0]!.uses).toBe(workflow().jobs["verify"]!.steps.find((x) => x.uses?.startsWith("actions/checkout@"))!.uses);
    // Each leg: the runner's own emulator, then the verify action with the leg's name and the scenario file of its tester.
    expect(legs.steps.slice(1).map((x) => x.uses)).toEqual([`mirzemehdi/tapdance/actions/android-emulator@v${version}`, `mirzemehdi/tapdance/actions/verify@v${version}`]);
    const verify = legs.steps.at(-1)!;
    expect(verify.with).toEqual({ leg: "${{ matrix.tester }}", scenarios: "persona-${{ matrix.tester }}.scenario.yaml\n" });
    expect(verify.env).toBeUndefined();
    expect(Object.keys(action(VERIFY).inputs)).toEqual(expect.arrayContaining(Object.keys(verify.with!)));

    // The last job: no checkout, a GitHub-hosted runner, one write permission, and the same legs by name.
    const last = w.jobs["result"]!;
    expect(last.permissions).toEqual({ "pull-requests": "write" });
    expect(last["runs-on"]).toBe("ubuntu-latest");
    expect(last.needs).toBe("testers");
    expect(last.if).toContain("!cancelled()");
    expect(last.if).toContain("needs.testers.result != 'skipped'");
    expect(JSON.stringify(last)).not.toContain("needs.testers.outputs");
    expect(last.steps).toEqual([{ uses: `mirzemehdi/tapdance/actions/comment@v${version}`, with: { legs: `${names.join("\n")}\n` } }]);
    // Where a live session would go is a comment: the file has no step that runs an agent and names no key.
    expect(read(TESTERS_WORKFLOW)).toContain("tapdance persona show");
    expect(read(TESTERS_WORKFLOW)).not.toMatch(/api[-_ ]?key|token/i);
  });

  it("the guide holds the workflow file as it is, and the release steps name the files that carry the version", () => {
    expect(read(GUIDE)).toContain(read(WORKFLOW).trimEnd());
    expect(read(GUIDE)).toContain(read(COMMAND_WORKFLOW).trimEnd());
    expect(read(GUIDE)).toContain(read(TESTERS_WORKFLOW).trimEnd());
    expect(read("docs/releasing.md")).toContain(TESTERS_WORKFLOW);
    expect(read("docs/releasing.md")).toContain(COMMAND_WORKFLOW);
    expect(read("docs/releasing.md")).toContain(WORKFLOW);
    expect(read("docs/releasing.md")).toContain(GUIDE);
    // The guide's own snippets name the actions at the same release as the workflow file.
    const refs = [...read(GUIDE).matchAll(/mirzemehdi\/tapdance\/actions\/([a-z-]+)@(\S+)/g)].map((m) => [m[1], m[2]]);
    expect(refs).toContainEqual(["android-emulator", `v${version}`]);
    for (const [name, ref] of refs) expect([name, ref]).toEqual([name, `v${version}`]);
  });
});
