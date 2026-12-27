// Every test here runs against FakeProvider (an in-memory stand-in, not a device), or reads files a test wrote.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FINDINGS_FILE,
  Tapdance,
  TapdanceError,
  addFinding,
  latestRunDir,
  mergeFindings,
  parseFindings,
  readFindings,
  runScenario,
  scenarioFromToolCalls,
  validateScenario,
  type DeviceOperation,
  type DeviceOperationResult,
  type Finding,
  type LeaseHandle,
  type ScreenInspection,
} from "./index.js";
import { findingsOfChecks, writeFindings } from "./findings.js";
import { proofData, renderProofHtml, renderProofMessage } from "./proof-page.js";
import { FakeProvider } from "./testing.js";

/** Still not a device: crash lines a test adds after a tap, and frame data, so a clean run's checks all decide. */
class FakeRunProvider extends FakeProvider {
  crashLines: string[] = [];
  crashOnTap = false;
  /** More lines of the crash a tap causes. */
  crashTrace: string[] = [];
  async tap(...args: Parameters<FakeProvider["tap"]>) {
    const r = await super.tap(...args);
    if (this.crashOnTap) this.crashLines.push("12-12 10:00:01.000  4242  4242 E AndroidRuntime: FATAL EXCEPTION: main", "12-12 10:00:01.000  4242  4242 E AndroidRuntime: Process: dev.tapdance.demo, PID: 4242", ...this.crashTrace);
    return r;
  }
  async crashLogs() {
    return { source: "fake crash", lines: [...this.crashLines], truncated: false };
  }
  async device(_handle: LeaseHandle, _operation: DeviceOperation): Promise<DeviceOperationResult> {
    return { ok: true, message: "done", data: {} };
  }
}

async function setup(provider = new FakeRunProvider()) {
  const home = await mkdtemp(join(tmpdir(), "td-find-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-find-proj-"));
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "findings-test", source: "test" }, provider });
  await t.lease({ platform: "android" });
  return { t, provider, cwd };
}

const screen = (elements: ScreenInspection["elements"]): ScreenInspection => ({ app: "dev.tapdance.demo", elements, truncated: false, warnings: [] });
const HOME = screen([{ ref: "@e1", role: "text", label: "Welcome" }, { ref: "@e2", role: "button", label: "Sign out" }]);
const CART = screen([{ ref: "@e1", role: "text", label: "Your cart" }, { ref: "@e2", role: "button", label: "Pay" }]);
/** A screen the accessibility audit fails: a button with nothing to announce. */
const UNLABELLED = screen([{ ref: "@e1", role: "text", label: "Welcome" }, { ref: "@e2", role: "button" }]);

const twoCheckpoints = validateScenario({ name: "Shop", app: { id: "dev.tapdance.demo" }, steps: [{ checkpoint: { name: "home" } }, { tap: { text: "Cart" } }, { checkpoint: { name: "cart" } }] });

const file = (findings: unknown[], version: unknown = 1) => JSON.stringify({ version, findings });
const claimed: Finding = { title: "The total is wrong", source: "agent", evidence: "none" };

describe("findings.json: the format", () => {
  it("reads a valid file", () => {
    const decided = { title: "dev.tapdance.demo crashed during the run", source: "tapdance", check: "crashes", evidence: "crash", files: ["checks-crashes.txt"] };
    const pointed = { ...claimed, detail: "12.00 where 21.00 is due", evidence: "screenshot", checkpoint: { name: "cart", step: 3, screenshot: "step-03-checkpoint.png", tree: "step-03-tree.json", fingerprint: "a".repeat(64) } };
    expect(parseFindings(file([decided, pointed, claimed]))).toEqual({ version: 1, findings: [decided, pointed, claimed] });
    expect(parseFindings(file([]))).toEqual({ version: 1, findings: [] });
  });

  it("refuses a malformed file with what is wrong in it", () => {
    const refused = (text: string, what: RegExp) => {
      let error: unknown;
      try {
        parseFindings(text, "runs/a/findings.json");
      } catch (e) {
        error = e;
      }
      expect(error, text).toBeInstanceOf(TapdanceError);
      expect((error as TapdanceError).code).toBe("USAGE");
      expect((error as TapdanceError).message, text).toMatch(what);
      expect((error as TapdanceError).message).toContain("runs/a/findings.json");
    };
    refused("{ not json", /Cannot read/);
    refused("[]", /Invalid/);
    refused(file([claimed], 2), /version/);
    refused(JSON.stringify({ findings: [claimed] }), /version/);
    refused(file([{ ...claimed, severity: "high" }]), /severity/);
    refused(file([{ source: "agent", evidence: "none" }]), /title/);
    refused(file([{ ...claimed, source: "someone" }]), /source/);
    refused(file([{ ...claimed, evidence: "hunch" }]), /evidence/);
    // Who says so is never mixed: a check belongs to a finding Tapdance decided, and only to one.
    refused(file([{ ...claimed, check: "crashes" }]), /check/);
    refused(file([{ title: "x", source: "tapdance", evidence: "crash" }]), /check/);
    // The labels of a check's evidence are not the agent's to give.
    refused(file([{ ...claimed, evidence: "crash" }]), /evidence/);
    // A check is one of the three the run writes findings for, and its evidence is that check's.
    const decided = { title: "x", source: "tapdance", check: "crashes", evidence: "crash" };
    refused(file([{ ...decided, check: "made_up" }]), /check/);
    refused(file([{ ...decided, check: "frames" }]), /check/);
    refused(file([{ ...decided, evidence: "log" }]), /evidence/);
    refused(file([{ ...decided, check: "accessibility", evidence: "crash" }]), /evidence/);
    refused(file([{ ...decided, evidence: "none" }]), /evidence/);
    refused(file([{ ...decided, evidence: "screenshot", checkpoint: { name: "cart", step: 3, screenshot: "step-03-checkpoint.png" } }]), /evidence/);
    // A screenshot is evidence only with the checkpoint that holds it.
    refused(file([{ ...claimed, evidence: "screenshot" }]), /checkpoint/);
    // A file is a name in the run's folder: no path, no address.
    for (const name of ["../secret.txt", "/etc/passwd", "javascript:alert(1)", ".."]) refused(file([{ ...claimed, files: [name] }]), /files/);
    refused(file([{ ...claimed, checkpoint: { name: "cart", step: 3, screenshot: "a/b.png" } }]), /screenshot/);
  });

  it("readFindings: nothing for a folder with no file, the file's findings otherwise, and a refusal for a malformed one", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-find-read-"));
    expect(await readFindings(dir)).toBeUndefined();
    await writeFile(join(dir, FINDINGS_FILE), file([claimed]));
    expect(await readFindings(dir)).toEqual([claimed]);
    await writeFile(join(dir, FINDINGS_FILE), "{");
    await expect(readFindings(dir)).rejects.toMatchObject({ code: "USAGE" });
  });
});

describe("the findings of a run (MOCKED: FakeProvider)", () => {
  it("a run whose checks pass writes no findings file, and its page and its message are what they were without findings", async () => {
    const { t, provider } = await setup();
    provider.screen = HOME;
    const report = await runScenario(t, twoCheckpoints);
    expect(report.verdict.status).toBe("pass");
    expect(existsSync(join(report.evidenceDir, FINDINGS_FILE))).toBe(false);
    const html = await readFile(report.proofPath, "utf8");
    const message = await readFile(report.proofMessagePath, "utf8");
    // The renderers as they were called before there were findings.
    expect(html).toBe(renderProofHtml(await proofData(report)));
    expect(message).toBe(renderProofMessage(report));
    // Nothing of the findings is in them: no section, no link, no style. (A branch name may hold the word in small letters.)
    expect(html).not.toMatch(/Findings|#findings|\.fd\b|Decided by|Claimed by/);
    expect(message).not.toMatch(/Findings|Decided by|Claimed by/);
    expect((await t.listArtifacts()).some((a) => a.path.endsWith(FINDINGS_FILE))).toBe(false);
  });

  it("a failed check becomes a finding decided by Tapdance, with the evidence the check captured, and the verdict is the check's", async () => {
    const { t, provider } = await setup();
    provider.screen = UNLABELLED;
    provider.crashOnTap = true;
    const report = await runScenario(t, twoCheckpoints);
    // What the checks decided, as before.
    expect(report.checks.map((c) => [c.id, c.status])).toEqual([["crashes", "fail"], ["fault_logs", "pass"], ["accessibility", "fail"], ["frames", "info"], ["log_secrets", "info"], ["password_fields", "info"], ["build_declarations", "info"]]);
    expect(report.verdict.status).toBe("fail");
    expect(report.verdict.criteria.map((c) => c.kind)).not.toContain("finding");

    const findings = (await readFindings(report.evidenceDir))!;
    expect(JSON.parse(readFileSync(join(report.evidenceDir, FINDINGS_FILE), "utf8"))).toEqual({ version: 1, findings });
    expect(findings.map((f) => [f.source, f.check, f.evidence, f.checkpoint?.name])).toEqual([
      ["tapdance", "crashes", "crash", undefined],
      ["tapdance", "accessibility", "audit", "home"],
      ["tapdance", "accessibility", "audit", "cart"],
    ]);
    expect(findings[0]).toMatchObject({ title: "dev.tapdance.demo crashed during the run", detail: expect.stringContaining("FATAL EXCEPTION"), files: ["checks-crashes.txt"] });
    // A finding at a checkpoint points at it the way the run stored it: its name, its step and its files in the run's folder.
    expect(findings[1]).toMatchObject({
      title: '1 accessibility error at checkpoint "home"',
      detail: expect.stringContaining("nothing to announce"),
      checkpoint: { name: "home", step: 1, screenshot: "step-01-checkpoint.png", tree: "step-01-tree.json", fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) },
      files: ["step-01-audit.json"],
    });
    expect(findings[2]!.checkpoint).toMatchObject({ name: "cart", step: 3, screenshot: "step-03-checkpoint.png" });
    // The same screen at both checkpoints: the same fingerprint.
    expect(findings[2]!.checkpoint!.fingerprint).toBe(findings[1]!.checkpoint!.fingerprint);
    expect((await t.listArtifacts()).some((a) => a.path === join(report.evidenceDir, FINDINGS_FILE))).toBe(true);

    const html = await readFile(report.proofPath, "utf8");
    expect(html).toContain('<section id="findings">');
    expect(html).toContain('<a href="#findings">Findings</a>');
    expect(html.match(/Decided by Tapdance/g)).toHaveLength(3);
    expect(html).not.toContain("Claimed by the agent");
    expect(html).not.toContain("Without evidence");
    expect(html).toContain('<a href="checks-crashes.txt">checks-crashes.txt</a>');
    expect(html).toContain('<a href="step-01-checkpoint.png">screenshot</a>');
    const message = await readFile(report.proofMessagePath, "utf8");
    expect(message).toContain("Findings: 3 with evidence, 0 without");
    expect(message).toContain("Decided by Tapdance (crash): dev.tapdance.demo crashed during the run");
  });

  it("takes secrets out of a check's lines before it cuts them: the file the run writes is one the parser reads", async () => {
    const { t, provider } = await setup();
    provider.screen = HOME;
    provider.crashOnTap = true;
    // Each line grows when its secret is taken out (a made-up password, not a real one).
    provider.crashTrace = Array.from({ length: 40 }, (_, i) => `12-12 10:00:01.000  4242  4242 E AndroidRuntime: line ${i} of the trace, password: hunter2`);
    const report = await runScenario(t, twoCheckpoints);
    const text = readFileSync(join(report.evidenceDir, FINDINGS_FILE), "utf8");
    expect(text).not.toContain("hunter2");
    const findings = parseFindings(text).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]!.detail!.length).toBeLessThanOrEqual(2000);
    expect(findings[0]!.detail).toContain("[REDACTED]");
    // And a claim can be added to it.
    await expect(addFinding(report.evidenceDir, { title: "Seen too" })).resolves.toMatchObject({ count: 2 });
  });

  it("a failed check with no summary and blank lines still gives a finding the file can hold: a title from the check, and no detail", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-find-blank-"));
    const decided = await findingsOfChecks(dir, [], [{ id: "crashes", status: "fail", summary: " ", details: ["", "  "] }, { id: "fault_logs", status: "fail", summary: "" }], []);
    expect(await writeFindings(dir, decided)).toEqual([
      { title: "The check crashes failed", source: "tapdance", check: "crashes", evidence: "crash" },
      { title: "The check fault_logs failed", source: "tapdance", check: "fault_logs", evidence: "log" },
    ]);
    expect(await readFindings(dir)).toHaveLength(2);
  });

  it("a findings file that cannot be written or taken away does not stop the run: its proof page and its message are written", async () => {
    const { t, provider, cwd } = await setup();
    // A folder where the file would be: nothing can be written over it, and it is not a file to remove.
    const bad = join(cwd, "bad");
    await mkdir(join(bad, FINDINGS_FILE), { recursive: true });
    provider.screen = UNLABELLED;
    const failed = await runScenario(t, twoCheckpoints, { artifactsDir: bad });
    expect(failed.checks.find((c) => c.id === "accessibility")!.status).toBe("fail");
    expect(readFileSync(failed.proofPath, "utf8")).toContain("<h2>Checks</h2>");
    expect(readFileSync(failed.proofPath, "utf8")).not.toContain('<section id="findings">');
    expect(readFileSync(failed.proofMessagePath, "utf8")).toMatch(/^FAIL\n/);
    expect(readdirSync(bad).filter((f) => f.includes(".tmp"))).toEqual([]);

    const good = join(cwd, "good");
    await mkdir(join(good, FINDINGS_FILE), { recursive: true });
    provider.screen = HOME;
    const passed = await runScenario(t, twoCheckpoints, { artifactsDir: good });
    expect(passed.verdict.status).toBe("pass");
    expect(existsSync(passed.proofPath)).toBe(true);
    expect(readFileSync(passed.proofMessagePath, "utf8")).toMatch(/^PASS\n/);
  });

  it("a security check that reports something writes no finding: it is info, not a failed check, and the file takes no finding in its name", async () => {
    const { t, provider } = await setup();
    provider.screen = screen([{ ref: "@e1", role: "text-field", label: "Password", secure: false }, { ref: "@e2", role: "button", label: "Sign in" }]);
    const report = await runScenario(t, twoCheckpoints);
    expect(report.checks.find((c) => c.id === "password_fields")).toMatchObject({ status: "info", details: [expect.stringContaining("not marked as a password field"), expect.any(String)] });
    expect(report.verdict.status).toBe("pass");
    expect(existsSync(join(report.evidenceDir, FINDINGS_FILE))).toBe(false);
    expect(readFileSync(report.proofPath, "utf8")).not.toContain('<section id="findings">');
    expect(readFileSync(report.proofMessagePath, "utf8")).not.toContain("Findings:");
    expect(() => parseFindings(file([{ title: "A password field is not marked", source: "tapdance", check: "password_fields", evidence: "audit" }]))).toThrow(/check/);
  });

  it("a run written into a folder again takes the earlier run's findings file away", async () => {
    const { t, provider, cwd } = await setup();
    const out = join(cwd, "proof");
    provider.screen = UNLABELLED;
    const bad = await runScenario(t, twoCheckpoints, { artifactsDir: out });
    expect(await readFindings(bad.evidenceDir)).toHaveLength(2);
    provider.screen = HOME;
    const good = await runScenario(t, twoCheckpoints, { artifactsDir: out });
    expect(good.verdict.status).toBe("pass");
    expect(existsSync(join(out, FINDINGS_FILE))).toBe(false);
    expect(await readFile(good.proofPath, "utf8")).not.toMatch(/Findings|#findings/);
  });
});

describe("addFinding: a finding the agent claims (MOCKED: FakeProvider)", () => {
  async function cleanRun() {
    const { t, provider, cwd } = await setup();
    provider.screen = HOME;
    const report = await runScenario(t, twoCheckpoints, { artifactsDir: join(cwd, "proof") });
    return { t, provider, cwd, report, dir: report.evidenceDir };
  }

  it("points at the checkpoint named, or at the last one the run passed, and is marked as claimed by the agent", async () => {
    const { report, dir } = await cleanRun();
    const before = readFileSync(report.reportPath, "utf8");
    const named = await addFinding(dir, { title: "The greeting has no name", detail: "It says Welcome and nothing else", checkpoint: "home" });
    expect(named).toMatchObject({ findingsPath: join(dir, FINDINGS_FILE), count: 1, proofPath: report.proofPath, proofMessagePath: report.proofMessagePath });
    expect(named.finding).toEqual({
      title: "The greeting has no name",
      detail: "It says Welcome and nothing else",
      source: "agent",
      evidence: "screenshot",
      checkpoint: { name: "home", step: 1, screenshot: "step-01-checkpoint.png", tree: "step-01-tree.json", fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/) },
    });
    const latest = await addFinding(dir, { title: "Pay is too easy to hit" });
    expect(latest.finding.checkpoint).toMatchObject({ name: "cart", step: 3 });
    expect(latest.count).toBe(2);
    expect(await readFindings(dir)).toEqual([named.finding, latest.finding]);
    // A claim is a claim: the run's report and its verdict are untouched.
    expect(readFileSync(report.reportPath, "utf8")).toBe(before);

    const html = await readFile(report.proofPath, "utf8");
    expect(html).toContain("<title>PASS: Shop</title>");
    expect(html.match(/Claimed by the agent/g)).toHaveLength(2);
    expect(html).not.toContain("Decided by Tapdance");
    expect(html).toContain("The greeting has no name");
    expect(html).toContain("It says Welcome and nothing else");
    // The rest of the page is still there, with the checkpoints' pictures inside it.
    expect(html.match(/src="data:image\/png;base64,/g)).toHaveLength(2);
    const message = await readFile(report.proofMessagePath, "utf8");
    expect(message.split("\n")[0]).toBe("PASS");
    expect(message).toContain("Findings: 2 with evidence, 0 without");
    expect(message).toContain("Claimed by the agent (screenshot): The greeting has no name");
  });

  it("refuses a checkpoint the run does not have, and names the ones it has", async () => {
    const { dir } = await cleanRun();
    await expect(addFinding(dir, { title: "x", checkpoint: "checkout" })).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/"checkout".*home, cart/) });
    expect(await readFindings(dir)).toBeUndefined();
  });

  it("keeps a finding with no checkpoint or no screenshot behind it, labels it none and lists it after the ones with evidence", async () => {
    const { t, provider } = await setup();
    provider.crashOnTap = true;
    // No checkpoint in this run: nothing a claim could point at.
    const report = await runScenario(t, validateScenario({ name: "No checkpoint", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Cart" } }] }));
    const added = await addFinding(report.evidenceDir, { title: "The app feels slow" });
    expect(added.finding).toEqual({ title: "The app feels slow", source: "agent", evidence: "none" });
    expect(await readFindings(report.evidenceDir)).toMatchObject([{ source: "tapdance", evidence: "crash" }, { source: "agent", evidence: "none" }]);
    const html = await readFile(report.proofPath, "utf8");
    expect(html.indexOf("With evidence")).toBeGreaterThan(0);
    expect(html.indexOf("Without evidence")).toBeGreaterThan(html.indexOf("With evidence"));
    expect(html.indexOf("The app feels slow")).toBeGreaterThan(html.indexOf("Without evidence"));
    expect(html.indexOf("crashed during the run</b>")).toBeLessThan(html.indexOf("Without evidence"));
    const lines = (await readFile(report.proofMessagePath, "utf8")).trimEnd().split("\n");
    const at = lines.indexOf("Findings: 1 with evidence, 1 without");
    expect(lines.slice(at + 1, at + 3)).toEqual(["Decided by Tapdance (crash): dev.tapdance.demo crashed during the run", "Claimed by the agent (no evidence): The app feels slow"]);
    // The verdict was the crash's before the claim and is the crash's after it.
    expect(lines[0]).toBe("FAIL");

    // A checkpoint whose screenshot is gone is still pointed at, with no evidence behind the claim.
    const { dir } = await cleanRun();
    await rm(join(dir, "step-03-checkpoint.png"));
    const gone = await addFinding(dir, { title: "Pay is too easy to hit" });
    expect(gone.finding).toMatchObject({ evidence: "none", checkpoint: { name: "cart", step: 3, tree: "step-03-tree.json" } });
    expect(gone.finding.checkpoint).not.toHaveProperty("screenshot");
  });

  it("keeps both of two findings added at once, and takes secrets out of what the agent wrote", async () => {
    const { dir } = await cleanRun();
    // A fake token, built from parts so no secret scanner flags this file.
    const secret = ["slk", "d2FybS1wb29sLWFnZW50"].join("_");
    await Promise.all([addFinding(dir, { title: "First" }), addFinding(dir, { title: "Second", detail: `the log shows ${secret}` })]);
    const findings = (await readFindings(dir))!;
    expect(findings.map((f) => f.title).sort()).toEqual(["First", "Second"]);
    expect(readFileSync(join(dir, FINDINGS_FILE), "utf8")).not.toContain("slk_");
    expect(await readFile(join(dir, "proof.html"), "utf8")).not.toContain("slk_");
  });

  it("a title or detail that grows when its secret is taken out is cut to the limit: the next finding can still be added", async () => {
    const { dir } = await cleanRun();
    const title = `${"t".repeat(181)} password: hunter2`;
    const detail = `${"d".repeat(1981)} password: hunter2`;
    expect([title.length, detail.length]).toEqual([199, 1999]);
    const added = await addFinding(dir, { title, detail });
    expect(added.finding.title).toHaveLength(200);
    expect(added.finding.title.endsWith("…")).toBe(true);
    expect(added.finding.detail).toHaveLength(2000);
    const text = readFileSync(join(dir, FINDINGS_FILE), "utf8");
    expect(text).not.toContain("hunter2");
    expect(parseFindings(text).findings).toEqual([added.finding]);
    await expect(addFinding(dir, { title: "The next one" })).resolves.toMatchObject({ count: 2 });
  });

  it("cuts on a whole character: a title cut inside an emoji leaves no half of it", async () => {
    const { dir } = await cleanRun();
    // The word that replaces the secret is three characters longer, which puts the cut inside the emoji.
    const title = `password: hunter2 ${"a".repeat(177)}😀z`;
    expect(title.length).toBe(198);
    const { finding } = await addFinding(dir, { title });
    expect(finding.title).toBe(`password: [REDACTED] ${"a".repeat(177)}…`);
    expect(readFileSync(join(dir, FINDINGS_FILE), "utf8")).not.toMatch(/\\ud83d/i);
    expect(readFileSync(join(dir, "proof.html"), "utf8")).not.toContain("\uFFFD");
  });

  it("a checkpoint whose name is over the limit once its secret is taken out can still be pointed at", async () => {
    const { t, provider, cwd } = await setup();
    provider.screen = HOME;
    const name = `password: hunter2 ${"n".repeat(80)}`;
    expect(name.length).toBe(98);
    const report = await runScenario(t, validateScenario({ name: "Shop", app: { id: "dev.tapdance.demo" }, steps: [{ checkpoint: { name } }] }), { artifactsDir: join(cwd, "proof") });
    const stored = (JSON.parse(readFileSync(report.reportPath, "utf8")) as { steps: Array<{ checkpoint: { name: string } }> }).steps[0]!.checkpoint.name;
    const added = await addFinding(report.evidenceDir, { title: "Seen there" });
    expect(added.finding.checkpoint).toMatchObject({ step: 1, screenshot: "step-01-checkpoint.png" });
    expect(added.finding.checkpoint!.name.length).toBeLessThanOrEqual(100);
    expect(JSON.stringify(added.finding)).not.toContain("hunter2");
    expect(await addFinding(report.evidenceDir, { title: "And again", checkpoint: stored })).toMatchObject({ count: 2 });
  });

  it("a write that fails leaves the findings file as it was: the finding is not kept for a page that was not written, and is added once when the call is made again", async () => {
    const { report, dir } = await cleanRun();
    const page = readFileSync(report.proofPath, "utf8");
    // The page cannot be written: a folder is where it goes.
    await rm(report.proofPath);
    await mkdir(report.proofPath);
    await expect(addFinding(dir, { title: "x" })).rejects.toBeDefined();
    expect(existsSync(join(dir, FINDINGS_FILE))).toBe(false);
    await rm(report.proofPath, { recursive: true });
    await writeFile(report.proofPath, page);
    await expect(addFinding(dir, { title: "x" })).resolves.toMatchObject({ count: 1 });
  });

  it("a report it cannot make the page from is refused, and nothing is written: no finding is kept for a page that was not written", async () => {
    const { report, dir } = await cleanRun();
    const page = readFileSync(report.proofPath, "utf8");
    const message = readFileSync(report.proofMessagePath, "utf8");
    const whole = JSON.parse(readFileSync(report.reportPath, "utf8")) as Record<string, unknown>;
    for (const broken of [{ ...whole, device: undefined }, { ...whole, environment: undefined }, { ...whole, durationMs: "<b>long</b>" }, { ...whole, steps: "none" }]) {
      await writeFile(report.reportPath, JSON.stringify(broken));
      await expect(addFinding(dir, { title: "x" })).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("report.json") });
      expect(existsSync(join(dir, FINDINGS_FILE))).toBe(false);
    }
    expect(readFileSync(report.proofPath, "utf8")).toBe(page);
    expect(readFileSync(report.proofMessagePath, "utf8")).toBe(message);
    // With the report as the run wrote it, the finding is added once.
    await writeFile(report.reportPath, JSON.stringify(whole));
    await expect(addFinding(dir, { title: "x" })).resolves.toMatchObject({ count: 1 });
    // Only the three files are in the folder for it: no part of a file that was being written.
    expect(readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
  });

  it("refuses a file that says Tapdance decided what no failed check of the run decided", async () => {
    const { report, dir } = await cleanRun();
    expect(report.checks.find((c) => c.id === "crashes")!.status).toBe("pass");
    const forged = file([{ title: "The app crashed", source: "tapdance", check: "crashes", evidence: "crash" }]);
    await writeFile(join(dir, FINDINGS_FILE), forged);
    const page = readFileSync(report.proofPath, "utf8");
    await expect(addFinding(dir, { title: "x" })).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("crashes"), hint: expect.stringMatching(/source: agent.*no check.*evidence: none/) });
    expect(readFileSync(join(dir, FINDINGS_FILE), "utf8")).toBe(forged);
    expect(readFileSync(report.proofPath, "utf8")).toBe(page);
  });

  it("says what the page written again does not have: the baseline's screenshots when its folder cannot be read, and a file that is not in the folder", async () => {
    const { t, provider, cwd } = await setup();
    provider.screen = HOME;
    const before = await runScenario(t, twoCheckpoints, { artifactsDir: join(cwd, "before") });
    const after = await runScenario(t, twoCheckpoints, { artifactsDir: join(cwd, "after"), baseline: before.evidenceDir });
    const pictures = (html: string) => (html.match(/src="data:image\/png;base64,/g) ?? []).length;
    // Two checkpoints, each with the baseline's screenshot and this run's.
    expect(pictures(readFileSync(after.proofPath, "utf8"))).toBe(4);

    // Everything can be read: the page keeps its pictures and the result has no note.
    const whole = await addFinding(after.evidenceDir, { title: "First" });
    expect(whole).not.toHaveProperty("notes");
    expect(pictures(readFileSync(after.proofPath, "utf8"))).toBe(4);

    // A folder the caller may not read (over MCP: one outside the project directory).
    const forbidden = await addFinding(after.evidenceDir, { title: "Second" }, { resolveBaseline: () => { throw new TapdanceError("FORBIDDEN", "outside the project"); } });
    expect(forbidden.notes).toEqual([expect.stringMatching(/baseline.*before.*cannot be read.*without the baseline's screenshots/)]);
    expect(pictures(readFileSync(after.proofPath, "utf8"))).toBe(2);

    // The folder is there again: the pictures are back.
    expect(await addFinding(after.evidenceDir, { title: "Third" })).not.toHaveProperty("notes");
    expect(pictures(readFileSync(after.proofPath, "utf8"))).toBe(4);

    // The baseline's folder is there and one screenshot in it is not.
    await rm(join(before.evidenceDir, "step-03-checkpoint.png"));
    const one = await addFinding(after.evidenceDir, { title: "Between" });
    expect(one.notes).toEqual([expect.stringMatching(/baseline's screenshot step-03-checkpoint\.png is not in the baseline's folder/)]);
    expect(pictures(readFileSync(after.proofPath, "utf8"))).toBe(3);

    // The baseline's folder is gone, and so is one screenshot of this run.
    await rm(before.evidenceDir, { recursive: true });
    await rm(join(after.evidenceDir, "step-01-checkpoint.png"));
    const lost = await addFinding(after.evidenceDir, { title: "Fourth", checkpoint: "cart" });
    expect(lost.count).toBe(5);
    expect(lost.notes).toEqual([expect.stringContaining("baseline"), expect.stringMatching(/step-01-checkpoint\.png is not in the folder/)]);
    expect(pictures(readFileSync(after.proofPath, "utf8"))).toBe(1);
  });

  it("refuses a folder that holds no run, a findings file it cannot read, and a title or detail that is too long", async () => {
    const { dir } = await cleanRun();
    await expect(addFinding(await mkdtemp(join(tmpdir(), "td-find-empty-")), { title: "x" })).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("report.json") });
    await expect(addFinding(dir, { title: "x".repeat(201) })).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("title") });
    await expect(addFinding(dir, { title: "" })).rejects.toMatchObject({ code: "USAGE" });
    await expect(addFinding(dir, { title: "x", detail: "y".repeat(2001) })).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("detail") });
    expect(existsSync(join(dir, FINDINGS_FILE))).toBe(false);
    await writeFile(join(dir, FINDINGS_FILE), file([claimed], 9));
    await expect(addFinding(dir, { title: "x" })).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("version") });
    // The file it could not read is left as it was.
    expect(readFileSync(join(dir, FINDINGS_FILE), "utf8")).toBe(file([claimed], 9));
  });

  it("works in a copy of the run's folder: the files are looked up in the folder named, not where the run wrote them", async () => {
    const { dir, cwd } = await cleanRun();
    const copy = join(cwd, "downloaded");
    await cp(dir, copy, { recursive: true });
    await rm(dir, { recursive: true });
    const added = await addFinding(copy, { title: "Seen in the copy", checkpoint: "home" });
    expect(added).toMatchObject({ findingsPath: join(copy, FINDINGS_FILE), proofPath: join(copy, "proof.html"), finding: { evidence: "screenshot" } });
    expect(added).not.toHaveProperty("notes");
    const html = await readFile(join(copy, "proof.html"), "utf8");
    expect(html.match(/src="data:image\/png;base64,/g)).toHaveLength(2);
    expect(existsSync(dir)).toBe(false);
  });

  it("a finding the agent added is not a step: the session's scenario leaves the call out without a note", () => {
    const { scenario, notes } = scenarioFromToolCalls([{ tool: "launch_app", arguments: { app_id: "dev.tapdance.demo" } }, { tool: "add_finding", arguments: { title: "The total is wrong" } }]);
    expect(scenario.steps.map((s) => s.action)).toEqual(["launch_app", "checkpoint"]);
    expect(notes).toEqual([]);
  });

  it("latestRunDir: the folder of the session's latest run, and nothing before the first", async () => {
    const { t, provider, cwd } = await setup();
    provider.screen = HOME;
    expect(await latestRunDir(t)).toBeUndefined();
    const first = await runScenario(t, twoCheckpoints);
    expect(await latestRunDir(t)).toBe(first.evidenceDir);
    const second = await runScenario(t, twoCheckpoints, { artifactsDir: join(cwd, "second") });
    expect(await latestRunDir(t)).toBe(second.evidenceDir);
  });

  it("the message stays under 1100 characters with many long findings, shows two with evidence and one without, and counts the rest", async () => {
    const { report } = await cleanRun();
    const long = (n: number, evidence: Finding["evidence"]): Finding => ({ title: `Finding ${n} ${"long ".repeat(40)}`.slice(0, 200), source: "agent", evidence, ...(evidence === "screenshot" ? { checkpoint: { name: "home", step: 1, screenshot: "step-01-checkpoint.png" } } : {}) });
    const failed = Array.from({ length: 20 }, (_, i) => ({ kind: "step" as const, name: `${i + 1}. tap ${"x".repeat(200)}`, status: "fail" as const, reason: "y".repeat(300) }));
    const text = renderProofMessage(
      { ...report, scenario: "s".repeat(300), verdict: { status: "fail", criteria: failed }, environment: { ...report.environment, git: { commit: "a".repeat(40), branch: "b".repeat(200) } } },
      [long(1, "none"), long(2, "screenshot"), long(3, "none"), long(4, "screenshot"), long(5, "screenshot"), long(6, "none")],
    );
    expect(text.length).toBeLessThan(1100);
    const lines = text.trimEnd().split("\n");
    const at = lines.indexOf("Findings: 3 with evidence, 3 without");
    expect(lines.slice(at + 1, at + 5).map((l) => /^.*?: Finding \d|^and .*/.exec(l)?.[0])).toEqual([
      "Claimed by the agent (screenshot): Finding 2",
      "Claimed by the agent (screenshot): Finding 4",
      "Claimed by the agent (no evidence): Finding 1",
      "and 3 more findings",
    ]);
    for (const line of lines.slice(at + 1, at + 4)) expect(line).toMatch(/^.{99}…$/);
    expect(lines.at(-1)).toMatch(/^git a{12}/);
  });
});

describe("the findings on the page", () => {
  it("links a file by its name in the run's folder, whatever characters the name has", async () => {
    const { t, provider } = await setup();
    provider.screen = HOME;
    const report = await runScenario(t, twoCheckpoints);
    const finding: Finding = { title: "x", source: "tapdance", check: "crashes", evidence: "crash", files: ["%2e%2e", "a b#c?.txt"] };
    const html = renderProofHtml(await proofData(report, undefined, [finding]));
    // A browser reads %2e%2e in an address as the folder above; as a file's name it is %252e%252e.
    expect(html).toContain('<a href="%252e%252e">%2e%2e</a>');
    expect(html).not.toContain('href="%2e%2e"');
    expect(html).toContain('<a href="a%20b%23c%3F.txt">a b#c?.txt</a>');
  });
});

describe("mergeFindings: several runs, by screen", () => {
  const at = (fingerprint: string, title: string, source: Finding["source"] = "agent"): Finding =>
    source === "agent"
      ? { title, source, evidence: "screenshot", checkpoint: { name: "any", step: 1, screenshot: "step-01-checkpoint.png", fingerprint } }
      : { title, source, check: "accessibility", evidence: "audit", checkpoint: { name: "any", step: 1, fingerprint } };
  const A = "a".repeat(64);
  const B = "b".repeat(64);

  it("two runs, the same screen, different titles: one entry; different screens, the same title: two", () => {
    const merged = mergeFindings([
      { run: "run-1", findings: [at(A, "The total is wrong")] },
      { run: "run-2", findings: [at(A, "Sum does not add up"), at(B, "The total is wrong")] },
    ]);
    expect(merged.screens).toHaveLength(2);
    expect(merged.screens[0]).toEqual({ fingerprint: A, findings: [{ run: "run-1", ...at(A, "The total is wrong") }, { run: "run-2", ...at(A, "Sum does not add up") }] });
    expect(merged.screens[1]).toEqual({ fingerprint: B, findings: [{ run: "run-2", ...at(B, "The total is wrong") }] });
    expect(merged.unplaced).toEqual([]);
  });

  it("keeps who says so on each finding of an entry, and lists a finding with no screen apart", () => {
    const crash: Finding = { title: "The app crashed", source: "tapdance", check: "crashes", evidence: "crash" };
    const merged = mergeFindings([
      { run: "run-1", findings: [at(A, "1 accessibility error", "tapdance"), crash, claimed] },
      { run: "run-2", findings: [at(A, "The button says nothing"), { ...claimed, checkpoint: { name: "cart", step: 3 } }] },
    ]);
    expect(merged.screens).toHaveLength(1);
    expect(merged.screens[0]!.findings.map((f) => [f.run, f.source])).toEqual([["run-1", "tapdance"], ["run-2", "agent"]]);
    // No fingerprint, no screen to merge by: each stays on its own, the same title or not.
    expect(merged.unplaced.map((f) => [f.run, f.title])).toEqual([["run-1", "The app crashed"], ["run-1", "The total is wrong"], ["run-2", "The total is wrong"]]);
  });
});
