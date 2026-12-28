// Pure functions on text: no device, no provider, no network. The reports are written here by hand, in the shape `tapdance run` and `tapdance matrix` write.
// The tests of `proofFindings` read run folders a test wrote to a temporary folder, by hand too.
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import * as fsPromises from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TapdanceError } from "@tapdance/core";
import { parseProofMatrix, parseProofReport } from "./proof-comment.js";
import { proofFindings, proofSummary, renderSummaryHtml, renderSummaryMessage } from "./proof-summary.js";

// The real functions, with `lstat` counted: what a folder is asked is how many times it is read.
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>();
  return { ...actual, lstat: vi.fn(actual.lstat) };
});

type Json = Record<string, unknown>;

/** A report.json of a run with this verdict; `steps` replaces its one passed step. */
function run(scenario: string, verdict: "pass" | "fail" | "unsure", steps?: Json[], model = "Pixel 8") {
  const report = {
    scenario,
    durationMs: 12340,
    device: { platform: "android", model, osVersion: "34" },
    summary: { passed: 1, failed: 0, skipped: 0 },
    steps: steps ?? [{ index: 1, name: "launch_app", status: "pass", durationMs: 900 }],
    checks: [],
    verdict: { status: verdict, criteria: [{ kind: "step", name: "1 launch_app", status: verdict, reason: "As the step says" }] },
  };
  return parseProofReport(JSON.stringify(report), "runs/x/report.json");
}

/** A matrix.json of a screen matrix with these variants. */
function matrix(scenario: string, status: "pass" | "fail" | "unsure", variants: string[], error?: Json) {
  const report = {
    scenario,
    status,
    ...(error ? { error } : {}),
    durationMs: 40000,
    device: { platform: "ios", model: "iPhone 16", osVersion: "18.2" },
    variants: variants.map((name) => ({ name, verdictStatus: "pass" })),
  };
  return parseProofMatrix(JSON.stringify(report), "runs/m/matrix.json");
}

const stoppedSteps = [
  { index: 1, name: "launch_app", status: "pass", durationMs: 900 },
  { index: 2, name: "tap Pay", status: "fail", durationMs: 400, error: { code: "TIMEOUT", message: "The step did not finish within 5000 ms" } },
  { index: 3, name: "checkpoint paid", status: "skipped", durationMs: 0 },
];

/** Five folders in the order a caller names them: a pass, a folder with no report, an unsure matrix, a failed run and a pass. */
const mixed = () =>
  proofSummary([
    { folder: "01", run: run("login", "pass") },
    { folder: "02" },
    { folder: "03", run: matrix("home", "unsure", ["light-default", "landscape"]) },
    { folder: "04", run: run("checkout", "fail", stoppedSteps) },
    { folder: "05", run: run("settings", "pass") },
  ]);

describe("proofSummary", () => {
  it("has a row per folder, the worst verdict first, and one verdict for all of them", () => {
    const s = mixed();
    expect(s.verdict).toBe("fail");
    // Failed, then no report, then unsure, then passed; the passed ones in the order they were named.
    expect(s.runs.map((r) => r.folder)).toEqual(["04", "02", "03", "01", "05"]);
    expect(s.runs[0]).toEqual({ folder: "04", name: "checkout", verdict: "fail", device: "Pixel 8 (Android API 34)", durationMs: 12340, ended: "timed-out", step: 2 });
    // A run that left no report is a row, by its folder's name, and says so.
    expect(s.runs[1]).toEqual({ folder: "02", name: "02", ended: "no-report" });
    // A screen matrix is one row: its variants are the settings it ran with.
    expect(s.runs[2]).toEqual({ folder: "03", name: "home", verdict: "unsure", device: "iPhone 16 (iOS 18.2)", durationMs: 40000, variants: ["light-default", "landscape"], ended: "finished" });
    expect(s.runs[3]).toMatchObject({ folder: "01", name: "login", verdict: "pass", ended: "finished" });
  });

  it("gives the verdict the pull request comment gives: a failure leads, and a run with no report is never a pass", () => {
    const pass = { folder: "01", run: run("login", "pass") };
    expect(proofSummary([pass, { folder: "02", run: run("settings", "pass") }]).verdict).toBe("pass");
    expect(proofSummary([pass, { folder: "02", run: run("settings", "unsure") }]).verdict).toBe("unsure");
    // A run with no report and none failed: the verdict the page and the message show as NO RESULT.
    expect(proofSummary([pass, { folder: "02" }]).verdict).toBe("no-result");
    expect(proofSummary([{ folder: "02" }]).verdict).toBe("no-result");
    expect(proofSummary([pass, { folder: "02" }, { folder: "03", run: run("settings", "unsure") }]).verdict).toBe("no-result");
    expect(proofSummary([pass, { folder: "02" }, { folder: "03", run: matrix("home", "fail", ["light-default"], { code: "NO_CAPACITY", message: "No free device", variant: "dark-default" }) }])).toMatchObject({
      verdict: "fail",
      runs: [{ folder: "03", ended: "no-device", variant: "dark-default" }, { folder: "02" }, { folder: "01" }],
    });
  });

  it("keeps a text from a report on one line, without its secrets, and refuses no folder at all", () => {
    // Made here, so no file holds a string shaped like a real token.
    const token = `${"gh"}${"p_"}${"a1B2".repeat(9)}`;
    const s = proofSummary([{ folder: "01\n02", run: run(`pay\nwith ${token} \u202e${"x".repeat(400)}`, "pass") }]);
    expect(s.runs[0]!.folder).toBe("01 02");
    expect(s.runs[0]!.name).not.toContain(token);
    expect(s.runs[0]!.name).not.toMatch(/[\n\u202e]/);
    expect(s.runs[0]!.name.length).toBeLessThanOrEqual(300);
    // A cut inside an emoji leaves no half of it.
    const cut = proofSummary([{ folder: "01", run: run(`${"x".repeat(298)}\u{1F600}\u{1F600}`, "pass") }]).runs[0]!.name;
    expect(cut).toBe(`${"x".repeat(298)}…`);
    try {
      proofSummary([]);
      throw new Error("expected a USAGE error");
    } catch (error) {
      expect(error).toBeInstanceOf(TapdanceError);
      expect((error as TapdanceError).code).toBe("USAGE");
    }
  });
});

describe("renderSummaryHtml", () => {
  it("is one page with the verdict, the counts and a row per run in the summary's order", () => {
    const page = renderSummaryHtml(mixed());
    expect(page.startsWith("<!doctype html>")).toBe(true);
    expect(page).toContain("<title>FAIL: 5 runs</title>");
    expect(page).toContain('<span class="badge b-fail">');
    expect(page).toContain("5 runs: 1 failed, 1 no report, 1 unsure, 2 passed.");
    const rows = page.split("<tbody>")[1]!.split("</tbody>")[0]!.split("<tr>").slice(1);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toContain("checkout");
    expect(rows[0]).toContain("<code>04</code>");
    expect(rows[0]).toContain("Pixel 8 (Android API 34)");
    expect(rows[0]).toContain("timed out at step 2");
    expect(rows[0]).toContain("chip s-fail");
    // The run that left no report is a row that says so, never a gap.
    expect(rows[1]).toContain("<code>02</code>");
    expect(rows[1]).toContain("No result");
    expect(rows[1]).toContain("no report");
    // The matrix names its variants; a run's folder records no settings.
    expect(rows[2]).toContain("<code>light-default</code>, <code>landscape</code>");
    expect(rows[2]).toContain("finished");
    expect(rows[3]).toContain("not recorded");
    // Nothing is loaded from a network, and the two files beside the page are linked.
    expect(page).not.toMatch(/(src|href)="https?:/);
    expect(page).toContain('<a href="summary.json">summary.json</a>');
    expect(page).toContain('<a href="summary-message.txt">summary-message.txt</a>');
  });

  it("says NO RESULT when a run left no report and none failed, and PASS only when every run passed", () => {
    const none = renderSummaryHtml(proofSummary([{ folder: "01", run: run("login", "pass") }, { folder: "02" }]));
    expect(none).toContain("<title>NO RESULT: 2 runs</title>");
    expect(none).toContain('<span class="badge b-unsure">');
    const pass = renderSummaryHtml(proofSummary([{ folder: "01", run: run("login", "pass") }]));
    expect(pass).toContain("<title>PASS: 1 run</title>");
    expect(pass).toContain("1 run: 0 failed, 0 unsure, 1 passed.");
  });

  it("escapes every text from a report", () => {
    const page = renderSummaryHtml(
      proofSummary([
        { folder: '<img src=x onerror="alert(1)">', run: run("<script>alert(1)</script>", "pass", undefined, "<u>Pixel</u>") },
        { folder: "02", run: matrix("home", "fail", ["<b>bold</b>"], { code: "TIMEOUT", message: "Late", variant: "<i>dark</i>" }) },
      ]),
    );
    expect(page).not.toContain("<script>alert");
    expect(page).not.toContain("<img src=x");
    expect(page).not.toContain("<b>bold</b>");
    expect(page).not.toContain("<i>dark</i>");
    expect(page).not.toContain("<u>Pixel</u>");
    expect(page).toContain("&lt;u&gt;Pixel&lt;/u&gt; (Android API 34)");
    expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(page).toContain("timed out at variant <code>&lt;i&gt;dark&lt;/i&gt;</code>");
  });
});

describe("renderSummaryMessage", () => {
  it("is plain text: the verdict word, the counts, and the runs that did not pass, worst first", () => {
    expect(renderSummaryMessage(mixed())).toBe(
      [
        "FAIL",
        "5 runs: 1 failed, 1 no report, 1 unsure, 2 passed",
        "FAIL: checkout, Pixel 8 (Android API 34), timed out at step 2",
        "NO RESULT: 02, no report",
        "UNSURE: home, iPhone 16 (iOS 18.2), finished",
        "",
      ].join("\n"),
    );
    expect(renderSummaryMessage(proofSummary([{ folder: "01", run: run("login", "pass") }]))).toBe("PASS\n1 run: 0 failed, 0 unsure, 1 passed\n");
    expect(renderSummaryMessage(proofSummary([{ folder: "01" }])).startsWith("NO RESULT\n1 run: 0 failed, 1 no report, 0 unsure, 0 passed\n")).toBe(true);
  });

  it("stays short with many runs and keeps a name from adding markup", () => {
    const many = proofSummary(Array.from({ length: 40 }, (_, i) => ({ folder: String(i), run: run(`**bold** [x](https://evil.example) ${"n".repeat(200)} ${i}`, "fail") })));
    const message = renderSummaryMessage(many);
    expect(message.length).toBeLessThan(700);
    expect(message).toContain("and 36 more that did not pass");
    expect(message).not.toContain("**");
    expect(message).not.toContain("](");
  });
});

/** A run folder written by hand: a report.json with two steps and a checkpoint at the second, and what the test adds. */
function runFolder(files: Record<string, unknown> = {}, checks: Json[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), "td-summary-findings-"));
  const report = {
    scenario: "Shop",
    durationMs: 1500,
    device: { platform: "android", model: "Pixel 8", osVersion: "34" },
    summary: { passed: 2, failed: 0, skipped: 0 },
    steps: [
      { index: 1, action: "launch_app", name: "launch_app", status: "pass", durationMs: 900 },
      { index: 2, action: "checkpoint", name: "checkpoint cart", status: "pass", durationMs: 100, checkpoint: { name: "cart" }, evidence: { screenshot: "step-02.png" } },
    ],
    checks,
    verdict: { status: "pass", criteria: [{ kind: "step", name: "1 launch_app", status: "pass", reason: "As the step says" }] },
    evidenceDir: dir,
  };
  for (const [name, content] of Object.entries({ "report.json": report, ...files })) {
    mkdirSync(join(dir, name, ".."), { recursive: true });
    writeFileSync(join(dir, name), typeof content === "string" ? content : JSON.stringify(content));
  }
  return dir;
}

const cart = { name: "cart", step: 2, screenshot: "step-02.png" };
const claim = (title: string, more: Json = {}) => ({ title, source: "agent", evidence: "none", ...more });
const seen = (title: string, more: Json = {}) => claim(title, { evidence: "screenshot", checkpoint: cart, ...more });
const crash = { title: "dev.tapdance.demo crashed during the run", source: "tapdance", check: "crashes", evidence: "crash" };
const failedCrashes = [{ id: "crashes", status: "fail", summary: "dev.tapdance.demo crashed during the run" }];
/** The report of a replay of the finding `title` at the checkpoint cart: the run's two steps, then one expectation that ended as `status`. */
const replayReport = (title: string, status: "pass" | "fail") => ({
  scenario: `Replay: ${title}`,
  durationMs: 900,
  device: { platform: "android", model: "Pixel 8", osVersion: "34" },
  summary: { passed: status === "pass" ? 3 : 2, failed: status === "pass" ? 0 : 1, skipped: 0 },
  steps: [
    { index: 1, action: "launch_app", name: "launch_app", status: "pass", durationMs: 900 },
    { index: 2, action: "checkpoint", name: "checkpoint cart", status: "pass", durationMs: 100 },
    { index: 3, action: "expect_visible", name: "expect_visible Total 21.00", status, durationMs: 100, ...(status === "fail" ? { error: { code: "ASSERTION_FAILED", message: "Not on the screen" } } : {}) },
  ],
  checks: [],
  verdict: { status, criteria: [{ kind: "step", name: "3 expect_visible", status, reason: "As the step says" }] },
  evidenceDir: "/elsewhere",
});
const replayed = (run: string, status = "reproduced") => ({ replay: { status, scenario: "shop.replay-1.scenario.yaml", run, at: "2026-12-27T10:00:00.000Z" } });

describe("proofFindings: a run folder's findings.json, counted (folders written by hand)", () => {
  it("is nothing for a run with no findings.json, and zeros only for a file that lists none", async () => {
    expect(await proofFindings(runFolder())).toBeUndefined();
    expect(await proofFindings(runFolder({ "findings.json": { version: 1, findings: [] } }))).toEqual({ tapdance: 0, agentWithEvidence: 0, agentWithoutEvidence: 0, reproduced: 0 });
  });

  it("counts what Tapdance decided and what the agent claims, with evidence and without", async () => {
    const dir = runFolder({ "findings.json": { version: 1, findings: [crash, seen("The total is wrong"), seen("The button is cut off"), claim("The list feels slow")] } }, failedCrashes);
    expect(await proofFindings(dir)).toEqual({ tapdance: 1, agentWithEvidence: 2, agentWithoutEvidence: 1, reproduced: 0 });
  });

  it("counts a finding as reproduced only by the report of the replay's own run in the folder, never by the file's word", async () => {
    const dir = runFolder({
      "findings.json": {
        version: 1,
        findings: [
          seen("The total is wrong", replayed("replay-1")),
          // The file says reproduced: the replay's run passed, its folder is not there, or it is another finding's.
          seen("The button is cut off", replayed("replay-2")),
          seen("The title is missing", replayed("replay-3")),
          seen("The price is wrong", replayed("replay-1")),
          seen("The badge is stale", replayed("replay-5", "not-reproduced")),
        ],
      },
      "replay-1/report.json": replayReport("The total is wrong", "fail"),
      "replay-2/report.json": replayReport("The button is cut off", "pass"),
      "replay-5/report.json": replayReport("The badge is stale", "pass"),
    });
    expect(await proofFindings(dir)).toEqual({ tapdance: 0, agentWithEvidence: 5, agentWithoutEvidence: 0, reproduced: 1 });
  });

  it("says why a file is not counted: one the parser refuses, one over 2 MB, and a finding marked as Tapdance's with no failed check of the run behind it", async () => {
    const refused = async (files: Record<string, unknown>, checks?: Json[]) => {
      const counted = await proofFindings(runFolder(files, checks));
      expect(Object.keys(counted ?? {})).toEqual(["refused"]);
      return (counted as { refused: string }).refused;
    };
    expect(await refused({ "findings.json": "not json" })).toMatch(/^Cannot read the findings file findings\.json: /);
    expect(await refused({ "findings.json": { version: 2, findings: [] } })).toBe("Invalid findings file findings.json: version: version must be 1");
    // Who says so is checked, not believed: a claim cannot be counted as decided by Tapdance.
    expect(await refused({ "findings.json": { version: 1, findings: [{ ...claim("Slow"), check: "crashes" }] } })).toContain("A claimed finding has no check");
    expect(await refused({ "findings.json": { version: 1, findings: [crash] } })).toBe("findings.json holds a finding decided by Tapdance for the check crashes, and that check did not fail in this run's report.json");
    expect(await refused({ "findings.json": { version: 1, findings: [crash] } }, [{ id: "crashes", status: "pass", summary: "No crash" }])).toContain("did not fail");
    expect(await refused({ "findings.json": `{"version":1,"findings":[]}${" ".repeat(2_000_001)}` })).toBe("findings.json is over 2 MB, so it is not read");
    // The folder's path on the machine that read it is not in the reason.
    expect(await refused({ "findings.json": "{" })).not.toContain(tmpdir());
  });

  it("follows no link: the run's report.json and the run's folder are read only when they are a file in a folder, and a replay's folder only when it is a folder", async () => {
    const noReport = "report.json of the run is not a file in a folder, or is over 2 MB, so findings.json is not counted";
    const claims = { "findings.json": { version: 1, findings: [claim("Slow")] } };
    const whole = runFolder(claims);
    expect(await proofFindings(whole)).toMatchObject({ agentWithoutEvidence: 1 });
    // The run's report.json is a link to a report elsewhere.
    const linkedReport = mkdtempSync(join(tmpdir(), "td-sum-"));
    writeFileSync(join(linkedReport, "findings.json"), JSON.stringify(claims["findings.json"]));
    symlinkSync(join(whole, "report.json"), join(linkedReport, "report.json"));
    expect(await proofFindings(linkedReport)).toEqual({ refused: noReport });
    // The run's folder is a link to a run's folder.
    const linkedRun = join(mkdtempSync(join(tmpdir(), "td-sum-")), "run");
    symlinkSync(whole, linkedRun);
    expect(await proofFindings(linkedRun)).toEqual({ refused: noReport });
    // A folder with a findings file and no report of a run: the same, and no path of this machine.
    const bare = mkdtempSync(join(tmpdir(), "td-sum-"));
    writeFileSync(join(bare, "findings.json"), JSON.stringify({ version: 1, findings: [] }));
    expect(await proofFindings(bare)).toEqual({ refused: noReport });
    // A replay's folder that is a link to the folder of a run that reproduces the finding.
    const file = { "findings.json": { version: 1, findings: [seen("The total is wrong", replayed("replay-1"))] } };
    const replay = runFolder({ "report.json": replayReport("The total is wrong", "fail") });
    const linkedReplay = runFolder(file);
    symlinkSync(replay, join(linkedReplay, "replay-1"));
    expect(await proofFindings(linkedReplay)).toMatchObject({ agentWithEvidence: 1, reproduced: 0 });
  });

  it("reads each replay's folder once, however many findings name it", async () => {
    const dir = runFolder({
      "findings.json": { version: 1, findings: [seen("The total is wrong", replayed("replay-1")), seen("The price is wrong", replayed("replay-1")), seen("The badge is stale", replayed("replay-1"))] },
      "replay-1/report.json": replayReport("The total is wrong", "fail"),
    });
    const lstat = vi.mocked(fsPromises.lstat);
    lstat.mockClear();
    expect(await proofFindings(dir)).toMatchObject({ reproduced: 1 });
    expect(lstat.mock.calls.filter(([path]) => path === join(dir, "replay-1", "report.json"))).toHaveLength(1);
  });

  it("reads only a file: a findings.json that is a link is not followed, and a replay's report over 2 MB, or one that is a link, counts for nothing", async () => {
    const big = runFolder({ "big.json": `${JSON.stringify(replayReport("The total is wrong", "fail"))}${" ".repeat(2_000_001)}` });
    const elsewhere = runFolder({ "findings.json": { version: 1, findings: [claim("Slow")] }, "replay.json": replayReport("The total is wrong", "fail") });
    const linked = runFolder();
    symlinkSync(join(elsewhere, "findings.json"), join(linked, "findings.json"));
    expect(await proofFindings(linked)).toEqual({ refused: "findings.json is not a file, so it is not read" });
    const file = { "findings.json": { version: 1, findings: [seen("The total is wrong", replayed("replay-1"))] } };
    expect(await proofFindings(runFolder({ ...file, "replay-1/report.json": replayReport("The total is wrong", "fail") }))).toMatchObject({ reproduced: 1 });
    for (const target of [join(big, "big.json"), join(elsewhere, "replay.json")]) {
      const dir = runFolder(file);
      mkdirSync(join(dir, "replay-1"));
      symlinkSync(target, join(dir, "replay-1", "report.json"));
      expect(await proofFindings(dir)).toEqual({ tapdance: 0, agentWithEvidence: 1, agentWithoutEvidence: 0, reproduced: 0 });
    }
    const over = runFolder({ ...file, "replay-1/report.json": `${JSON.stringify(replayReport("The total is wrong", "fail"))}${" ".repeat(2_000_001)}` });
    expect(await proofFindings(over)).toMatchObject({ reproduced: 0 });
  });
});

const counted = { tapdance: 1, agentWithEvidence: 2, agentWithoutEvidence: 1, reproduced: 1 };
/** Four folders: a pass with findings, a failed run whose findings file was refused, a pass with no findings file, and a folder with no report. */
const found = () =>
  proofSummary([
    { folder: "persona-new-and-in-a-hurry", run: run("New and in a hurry", "pass"), findings: counted },
    { folder: "persona-on-the-move", run: run("On the move", "fail"), findings: { refused: "Invalid findings file findings.json: version: version must be 1" } },
    { folder: "persona-reads-and-goes-back", run: run("Reads and goes back", "pass") },
    { folder: "persona-new-and-says-no" },
    { folder: "tester-reads-everything", run: run("Reads everything", "pass"), findings: { tapdance: 0, agentWithEvidence: 0, agentWithoutEvidence: 3, reproduced: 0 } },
  ]);

describe("the summary of runs with findings", () => {
  it("has the counts in the run's row and their sum for all runs; a refused file is said in its row, and a run with no findings.json has no numbers", () => {
    const s = found();
    // A finding changes no verdict: the rule is the one of a summary without findings.
    expect(s.verdict).toBe("fail");
    expect(s.runs.map((r) => [r.folder, r.findings, r.findingsRefused])).toEqual([
      ["persona-on-the-move", undefined, "Invalid findings file findings.json: version: version must be 1"],
      ["persona-new-and-says-no", undefined, undefined],
      ["persona-new-and-in-a-hurry", counted, undefined],
      ["persona-reads-and-goes-back", undefined, undefined],
      ["tester-reads-everything", { tapdance: 0, agentWithEvidence: 0, agentWithoutEvidence: 3, reproduced: 0 }, undefined],
    ]);
    expect(Object.keys(s.runs[3]!)).not.toContain("findings");
    expect(s.findings).toEqual({ tapdance: 1, agentWithEvidence: 2, agentWithoutEvidence: 4, reproduced: 1 });
    // No run with a findings file: the summary is the one of before, with no key for findings.
    expect(Object.keys(mixed())).toEqual(["verdict", "runs"]);
    expect(Object.keys(proofSummary([{ folder: "01", run: run("login", "pass"), findings: { refused: "not JSON" } }]))).toEqual(["verdict", "runs"]);
    // A findings file with the worst in it does not make a passed run anything else.
    expect(proofSummary([{ folder: "01", run: run("login", "pass"), findings: { tapdance: 9, agentWithEvidence: 9, agentWithoutEvidence: 9, reproduced: 9 } }]).verdict).toBe("pass");
  });

  it("the page says the counts in each row and for all runs, and a refusal as text of a file", () => {
    const page = renderSummaryHtml(found());
    const rows = page.split("<tbody>")[1]!.split("</tbody>")[0]!.split("<tr>").slice(1);
    expect(rows[2]).toContain("Findings: 1 decided by Tapdance, 3 claimed by the agent (2 with evidence, 1 without), 1 reproduced by replay");
    expect(rows[4]).toContain("Findings: 0 decided by Tapdance, 3 claimed by the agent (0 with evidence, 3 without)");
    expect(rows[4]).not.toContain("reproduced");
    expect(rows[0]).toContain("Findings not counted: <code>Invalid findings file findings.json: version: version must be 1</code>");
    for (const n of [1, 3]) expect(rows[n]).not.toContain("inding");
    expect(page).toContain("In 2 of the 5 runs: 1 decided by Tapdance, 6 claimed by the agent (2 with evidence, 4 without), 1 reproduced by replay. 1 findings.json was not counted.");
    expect(page).toContain("it changes no verdict");
    // A summary of runs without findings files says nothing of findings.
    expect(renderSummaryHtml(mixed())).not.toMatch(/[Ff]inding/);
    // The reason comes from a file the run wrote: it is escaped.
    const marked = renderSummaryHtml(proofSummary([{ folder: "01", run: run("login", "pass"), findings: { refused: "<script>alert(1)</script>" } }]));
    expect(marked).not.toContain("<script>alert");
    expect(marked).toContain("Findings not counted: <code>&lt;script&gt;alert(1)&lt;/script&gt;</code>");
    expect(marked).toContain("No run's findings were counted. 1 findings.json was not counted.");
  });

  it("the message has one line with the totals, after the counts of the runs, and stays short", () => {
    expect(renderSummaryMessage(found()).split("\n").slice(0, 4)).toEqual([
      "FAIL",
      "5 runs: 1 failed, 1 no report, 0 unsure, 3 passed",
      "Findings: 1 decided by Tapdance, 6 claimed by the agent (2 with evidence, 4 without), 1 reproduced by replay; 1 findings.json not counted",
      "FAIL: On the move, Pixel 8 (Android API 34), finished",
    ]);
    expect(renderSummaryMessage(proofSummary([{ folder: "01", run: run("login", "pass"), findings: { refused: "not JSON" } }])).split("\n")[2]).toBe("Findings: 1 findings.json not counted");
    expect(renderSummaryMessage(mixed())).not.toContain("Findings");
    const big = { tapdance: 1000, agentWithEvidence: 1000, agentWithoutEvidence: 1000, reproduced: 1000 };
    const many = proofSummary([
      ...Array.from({ length: 40 }, (_, i) => ({ folder: String(i), run: run(`${"n".repeat(200)} ${i}`, "fail" as const, stoppedSteps, "m".repeat(60)), findings: big })),
      ...Array.from({ length: 40 }, (_, i) => ({ folder: `r${i}`, run: run(`refused ${i}`, "pass" as const), findings: { refused: "not JSON" } })),
    ]);
    expect(renderSummaryMessage(many).length).toBeLessThan(900);
    expect(renderSummaryMessage(many)).toContain("Findings: 40000 decided by Tapdance, 80000 claimed by the agent (40000 with evidence, 40000 without), 40000 reproduced by replay; 40 findings.json not counted");
  });
});
