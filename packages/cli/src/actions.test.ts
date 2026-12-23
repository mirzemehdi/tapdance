// Reads the GitHub action files, the example workflow and the guide as text and as YAML, and asks the built
// CLI for `--help`. No runner, no GitHub, no device: what these files do in a real workflow is not tested here.
// Some tests run a step's script with bash on this machine: with FAKE `tapdance` and `sdkmanager` executables
// that only write down their arguments, or with the built CLI on reports written by hand.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { PROOF_COMMENT_MARKER } from "@tapdance/sdk";

const cli = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const root = fileURLToPath(new URL("../../..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");

const VERIFY = "actions/verify/action.yml";
const COMMENT = "actions/comment/action.yml";
const EMULATOR = "actions/android-emulator/action.yml";
const WORKFLOW = "examples/workflows/pull-request-proof.yml";
const GUIDE = "docs/guides/pull-request-proof.md";
const FILES = [VERIFY, COMMENT, EMULATOR, WORKFLOW];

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
  steps: Step[];
}

const action = (path: string) => parse(read(path)) as { inputs: Record<string, { default?: string }>; runs: { using: string; steps: Step[] } };
const workflow = () => parse(read(WORKFLOW)) as { on: Record<string, unknown>; permissions: Record<string, string>; jobs: Record<string, Job> };
const steps = (path: string): Step[] => (path === WORKFLOW ? Object.values(workflow().jobs).flatMap((j) => j.steps) : action(path).runs.steps);
const version = (JSON.parse(read("packages/cli/package.json")) as { version: string }).version;

describe("the pull request proof workflow and its actions", () => {
  it("the workflow starts with no permission and runs on pull_request only", () => {
    const w = workflow();
    expect(w.permissions).toEqual({});
    expect(Object.keys(w.on)).toEqual(["pull_request"]);
    for (const event of ["pull_request_target", "issue_comment", "workflow_run"]) expect(read(WORKFLOW)).not.toContain(event);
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
      for (const flag of call.match(/--[a-z][a-z-]*/g) ?? []) if (flag !== "--json") expect([call, found.stdout.includes(flag)]).toEqual([call, true]);
      seen.push(words.slice(0, 2).join(" "));
    }
    expect(seen).toEqual(expect.arrayContaining(["run \"$file\"", "proof comment", "device release"]));
  });

  it("the verify action releases the device and uploads the runs whatever happened before", () => {
    const s = steps(VERIFY);
    const release = s.find((x) => x.run?.includes("tapdance device release"))!;
    const upload = s.find((x) => x.uses?.startsWith("actions/upload-artifact@"))!;
    expect(release.if).toBe("always()");
    expect(upload.if).toBe("always()");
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

  /** Runs one step's script the way a runner does (`bash -eo pipefail`), with `tapdance` being the file given. */
  function runStep(script: string, tapdance: string, env: Record<string, string>) {
    const bin = mkdtempSync(join(tmpdir(), "td-act-bin-"));
    writeFileSync(join(bin, "tapdance"), tapdance);
    chmodSync(join(bin, "tapdance"), 0o755);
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

  it("the guide holds the workflow file as it is, and the release steps name the files that carry the version", () => {
    expect(read(GUIDE)).toContain(read(WORKFLOW).trimEnd());
    expect(read("docs/releasing.md")).toContain(WORKFLOW);
    expect(read("docs/releasing.md")).toContain(GUIDE);
    // The guide's own snippets name the actions at the same release as the workflow file.
    const refs = [...read(GUIDE).matchAll(/mirzemehdi\/tapdance\/actions\/([a-z-]+)@(\S+)/g)].map((m) => [m[1], m[2]]);
    expect(refs).toContainEqual(["android-emulator", `v${version}`]);
    for (const [name, ref] of refs) expect([name, ref]).toEqual([name, `v${version}`]);
  });
});
