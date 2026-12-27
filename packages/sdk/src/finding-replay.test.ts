// Every test here runs against FakeProvider (an in-memory stand-in, not a device), or reads files a test wrote.
import { existsSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FINDINGS_FILE,
  Tapdance,
  TapdanceError,
  addFinding,
  latestRunDir,
  loadScenario,
  mergeFindings,
  parseFindings,
  parseScenario,
  readFindings,
  recordFindingReplay,
  replayFinding,
  runScenario,
  scenarioFromToolCalls,
  stringifyScenario,
  validateScenario,
  writeFindingReplay,
  type DeviceOperation,
  type DeviceOperationResult,
  type Finding,
  type LeaseHandle,
  type Scenario,
  type ScreenInspection,
} from "./index.js";
import { FakeProvider } from "./testing.js";

/** Still not a device: crash lines a tap adds when a test asks for them, and frame data, so a clean run's checks all decide. */
class FakeRunProvider extends FakeProvider {
  crashLines: string[] = [];
  crashOnTap = false;
  async tap(...args: Parameters<FakeProvider["tap"]>) {
    const r = await super.tap(...args);
    if (this.crashOnTap) this.crashLines.push("12-12 10:00:01.000  4242  4242 E AndroidRuntime: FATAL EXCEPTION: main", "12-12 10:00:01.000  4242  4242 E AndroidRuntime: Process: dev.tapdance.demo, PID: 4242");
    return r;
  }
  async crashLogs() {
    return { source: "fake crash", lines: [...this.crashLines], truncated: false };
  }
  async device(_handle: LeaseHandle, _operation: DeviceOperation): Promise<DeviceOperationResult> {
    return { ok: true, message: "done", data: {} };
  }
}

const screen = (elements: ScreenInspection["elements"], app: string | undefined = "dev.tapdance.demo"): ScreenInspection => ({ ...(app ? { app } : {}), elements, truncated: false, warnings: [] });
const CART = screen([{ ref: "@e1", role: "text", label: "Your cart" }, { ref: "@e2", role: "button", label: "Pay" }]);
/** A screen the accessibility audit fails: a button with nothing to announce. */
const UNLABELLED = screen([{ ref: "@e1", role: "text", label: "Welcome" }, { ref: "@e2", role: "button" }]);

const SHOP = validateScenario({
  name: "Shop",
  platform: "android",
  device: { platform: "android", device: "Pixel 8" },
  app: { id: "dev.tapdance.demo" },
  steps: [
    { launch_app: { app_id: "dev.tapdance.demo", relaunch: true } },
    { checkpoint: { name: "home" } },
    { tap: { text: "Cart" } },
    { checkpoint: { name: "cart" } },
    { tap: { text: "Pay" } },
    { checkpoint: { name: "paid" } },
  ],
});
const TOTAL = { expect_visible: { text: "Total 21.00" } };
/** The same expectation with the shortest wait a step takes, for the tests that run it and see it fail. */
const SOON = { expect_visible: { text: "Total 21.00", timeout_ms: 100 } };

/**
 * A finished run of SHOP in a folder of its own, with one claim at the checkpoint "cart". The scenario
 * is a file of the project, flows/shop.scenario.yaml, and the run's folder is shop, beside flows.
 */
async function shopRun(scenario: Scenario = SHOP, more: { failTap?: boolean } = {}) {
  const provider = new FakeRunProvider();
  provider.screen = CART;
  const home = await mkdtemp(join(tmpdir(), "td-replay-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-replay-proj-"));
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "replay-test", source: "test" }, provider });
  await t.lease({ platform: "android" });
  const file = join(cwd, "flows", "shop.scenario.yaml");
  await mkdir(join(cwd, "flows"));
  await writeFile(file, stringifyScenario(scenario));
  if (more.failTap) provider.failNext("tap", new Error("no element with the text Cart"));
  const report = await runScenario(t, await loadScenario(file), { artifactsDir: join(cwd, "shop"), file, ...(more.failTap ? { continueOnFailure: true } : {}) });
  await addFinding(report.evidenceDir, { title: "The total is wrong", detail: "12.00 where 21.00 is due", checkpoint: "cart" });
  return { t, provider, cwd, file, report, dir: report.evidenceDir, beside: join(cwd, "flows", "shop-finding-1-replay.scenario.yaml") };
}

/** Every file under a folder, with its text. */
const filesIn = (dir: string): Array<[string, string]> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesIn(join(dir, e.name)) : [[join(dir, e.name), readFileSync(join(dir, e.name), "latin1")] as [string, string]]));

const refusal = async (promise: Promise<unknown>): Promise<TapdanceError> => {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(TapdanceError);
  expect((error as TapdanceError).code).toBe("USAGE");
  return error as TapdanceError;
};

describe("a run's folder holds no typed text (MOCKED: FakeProvider)", () => {
  it("after a run and a replay with a typed password and a URL with a query, no file of the run's folder or of the replay's has them, and no run saves its scenario", async () => {
    // A made-up password and a made-up code, not real ones.
    const scenario = validateScenario({
      name: "Reset",
      app: { id: "dev.tapdance.demo" },
      steps: [{ launch_app: { app_id: "dev.tapdance.demo", url: "demo://reset?code=918273&session=ab12cd34ef56" } }, { type_text: { text: "S3curePass!2026", into_text: "Password" } }, { checkpoint: { name: "cart" } }],
    });
    const { t, provider, dir, beside } = await shopRun(scenario);
    provider.visibleText = [];
    const written = await writeFindingReplay(dir, { finding: "1", expect: SOON });
    const replayed = await replayFinding(t, dir, { finding: "1", expect: SOON });
    expect(replayed).toMatchObject({ status: "reproduced", scenarioPath: beside, replayDir: join(dir, "replay-1") });
    const files = filesIn(dir);
    expect(files.map(([path]) => path)).toContain(join(dir, "replay-1", "report.json"));
    expect(files.filter(([path]) => /scenario/.test(path.slice(dir.length)))).toEqual([]);
    for (const secret of ["S3curePass!2026", "918273", "ab12cd34ef56"]) {
      expect(files.filter(([, text]) => text.includes(secret)).map(([path]) => path), secret).toEqual([]);
      // Nor do the answers of the two calls, which go to a terminal or to an agent.
      expect(JSON.stringify([written, replayed])).not.toContain(secret);
      // The replay's scenario has them, as the scenario it was made from has: it is beside that file, not in the run's folder.
      expect(readFileSync(beside, "utf8")).toContain(secret);
    }
  });
});

describe("writeFindingReplay: the scenario that proves a finding (MOCKED: FakeProvider)", () => {
  it("writes the run's steps up to the finding's checkpoint and then the one expectation, as a scenario file that parses, and leases and runs nothing", async () => {
    const { provider, report, dir, beside } = await shopRun();
    const calls = provider.calls.length;
    const before = { report: readFileSync(report.reportPath, "utf8"), findings: readFileSync(join(dir, FINDINGS_FILE), "utf8"), page: readFileSync(report.proofPath, "utf8") };
    const written = await writeFindingReplay(dir, { finding: "1", expect: TOTAL });
    // Beside the scenario the run came from, named after the run's folder and the finding.
    expect(written).toMatchObject({ number: 1, finding: { title: "The total is wrong" }, scenarioPath: beside, expectation: 'expect_visible text "Total 21.00"' });
    // Said once, where the file is written: it has the typed text of the original.
    expect(written.notes).toEqual([expect.stringMatching(/typed text of shop\.scenario\.yaml.*not in a run's folder/)]);
    const text = readFileSync(written.scenarioPath, "utf8");
    expect(text).toMatch(/^# .*typed text of shop\.scenario\.yaml.*not in a run's folder/m);
    // The comment at the top names the finding and the run.
    const comment = text.split("\n").filter((l) => l.startsWith("#"));
    expect(comment[0]).toBe(`# Replay of finding 1 of the run "Shop" (folder shop, started ${report.startedAt}): The total is wrong`);
    expect(comment.join("\n")).toMatch(/steps of shop\.scenario\.yaml up to the checkpoint "cart" \(step 4 of the run\)/);
    // Exactly the run's steps up to the checkpoint, with the scenario's device and app, plus the expectation.
    expect(parseScenario(text, { filename: written.scenarioPath })).toEqual({
      name: "Replay: The total is wrong",
      platform: "android",
      device: { platform: "android", device: "Pixel 8" },
      app: { id: "dev.tapdance.demo" },
      steps: [...SHOP.steps.slice(0, 4), { action: "expect_visible", args: { text: "Total 21.00" } }],
    });
    // The answer names the file and counts the run's steps in it; it does not repeat the scenario.
    expect(written).not.toHaveProperty("scenario");
    expect(written.steps).toBe(4);
    // Nothing ran, and the run is as it was.
    expect(provider.calls.length).toBe(calls);
    expect(readFileSync(report.reportPath, "utf8")).toBe(before.report);
    expect(readFileSync(join(dir, FINDINGS_FILE), "utf8")).toBe(before.findings);
    expect(readFileSync(report.proofPath, "utf8")).toBe(before.page);
    // What a replay cannot say is in the result and in the file.
    expect(written.limits.join(" ")).toMatch(/not the cause.*wrong expectation.*not scenario steps.*by type and name only.*not seen/);
    for (const limit of written.limits) expect(text).toContain(`# ${limit}`);
  });

  it("takes the finding by its exact title too, the other expectations, and a file named with out", async () => {
    const { cwd, dir, beside } = await shopRun();
    const out = join(cwd, "total.scenario.yaml");
    const byTitle = await writeFindingReplay(dir, { finding: "The total is wrong", expect: { expect_not_visible: { id: "total_error", timeout_ms: 2000 } }, out });
    expect(byTitle).toMatchObject({ number: 1, scenarioPath: out, expectation: 'expect_not_visible id "total_error"' });
    expect(parseScenario(readFileSync(out, "utf8"), { filename: out }).steps.at(-1)).toEqual({ action: "expect_not_visible", args: { id: "total_error", timeout_ms: 2000 } });
    expect(existsSync(beside)).toBe(false);
    const app = await writeFindingReplay(dir, { finding: "1", expect: { expect_app: { app_id: "dev.tapdance.demo" } } });
    expect((await loadScenario(app.scenarioPath)).steps.at(-1)).toEqual({ action: "expect_app", args: { app_id: "dev.tapdance.demo" } });
  });

  it("refuses an out inside the run's folder, which is shared whole, and a file that is not .yaml or .yml", async () => {
    const { cwd, dir } = await shopRun();
    for (const out of [join(dir, "x.scenario.yaml"), join(dir, "replay-1", "x.scenario.yaml")]) {
      const inside = await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL, out }));
      expect(inside.message, out).toMatch(/inside the run's folder/);
      expect(inside.message).toMatch(/typed text/);
      expect(existsSync(out)).toBe(false);
    }
    const json = await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL, out: join(cwd, "x.json") }));
    expect(json.message).toMatch(/\.yaml or \.yml/);
    expect(existsSync(join(cwd, "x.json"))).toBe(false);
    expect((await writeFindingReplay(dir, { finding: "1", expect: TOTAL, out: join(cwd, "x.yml") })).scenarioPath).toBe(join(cwd, "x.yml"));
  });

  it("refuses an out that reaches the run's folder by another spelling or through a link, and one that is the scenario the run came from", async () => {
    const { cwd, file, dir } = await shopRun();
    const refused = async (out: string, what: RegExp) => expect((await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL, out }))).message, out).toMatch(what);
    // A link beside the scenarios whose file is in the run's folder, there already or not yet.
    await writeFile(join(dir, "there.yaml"), "kept");
    symlinkSync(join(dir, "there.yaml"), join(cwd, "there-link.yaml"));
    symlinkSync(join(dir, "not-yet.yaml"), join(cwd, "not-yet-link.yaml"));
    await refused(join(cwd, "there-link.yaml"), /inside the run's folder/);
    await refused(join(cwd, "not-yet-link.yaml"), /inside the run's folder/);
    expect(readFileSync(join(dir, "there.yaml"), "utf8")).toBe("kept");
    expect(existsSync(join(dir, "not-yet.yaml"))).toBe(false);
    // Another letter case names the same folder where the file system does not tell cases apart.
    if (existsSync(join(cwd, "SHOP"))) {
      await refused(join(cwd, "SHOP", "u.yaml"), /inside the run's folder/);
      await refused(join(cwd.toUpperCase(), "shop", "v.yaml"), /inside the run's folder/);
      expect(readdirSync(dir).filter((name) => /^[uv]\.yaml$/.test(name))).toEqual([]);
      await refused(join(cwd, "FLOWS", "Shop.Scenario.yaml"), /the scenario the run came from/);
    }
    // The file the steps come from is not written over.
    const original = readFileSync(file, "utf8");
    await refused(file, /the scenario the run came from/);
    symlinkSync(file, join(cwd, "source-link.yaml"));
    await refused(join(cwd, "source-link.yaml"), /the scenario the run came from/);
    expect(readFileSync(file, "utf8")).toBe(original);
  });

  it("counts the scenario's own install as the run's first step: the steps of a run with app.path end at the same checkpoint", async () => {
    const withApp = validateScenario({ ...{ name: "Shop", app: { path: "app.apk", id: "dev.tapdance.demo" } }, steps: [{ checkpoint: { name: "home" } }, { tap: { text: "Cart" } }, { checkpoint: { name: "cart" } }, { tap: { text: "Pay" } }] });
    const { cwd, dir } = await shopRun(withApp);
    expect((await readFindings(dir))![0]!.checkpoint).toMatchObject({ name: "cart", step: 4 });
    const written = await writeFindingReplay(dir, { finding: "1", expect: TOTAL });
    // The app's path is as the original has it: the file is beside the original, so it names the same build.
    expect((await loadScenario(written.scenarioPath)).app).toEqual({ path: "app.apk", id: "dev.tapdance.demo" });
    expect((await loadScenario(written.scenarioPath)).steps).toEqual([...withApp.steps.slice(0, 3), { action: "expect_visible", args: { text: "Total 21.00" } }]);
    // Written somewhere else, a relative path is rewritten so that it still names that build.
    await mkdir(join(cwd, "replays"));
    const elsewhere = await writeFindingReplay(dir, { finding: "1", expect: TOTAL, out: join(cwd, "replays", "total.scenario.yaml") });
    expect((await loadScenario(elsewhere.scenarioPath)).app).toEqual({ path: join("..", "flows", "app.apk"), id: "dev.tapdance.demo" });
  });

  it("refuses an unknown or ambiguous finding with the list, a finding with no checkpoint, and an expectation that is not one", async () => {
    const { dir, beside } = await shopRun();
    await addFinding(dir, { title: "Pay is too easy to hit" });
    await addFinding(dir, { title: "Pay is too easy to hit" });
    const listed = /1\. The total is wrong; 2\. Pay is too easy to hit; 3\. Pay is too easy to hit/;
    expect((await refusal(writeFindingReplay(dir, { finding: "4", expect: TOTAL }))).message).toMatch(listed);
    expect((await refusal(writeFindingReplay(dir, { finding: "0", expect: TOTAL }))).message).toMatch(listed);
    expect((await refusal(writeFindingReplay(dir, { finding: "The total", expect: TOTAL }))).message).toMatch(listed);
    const twice = await refusal(writeFindingReplay(dir, { finding: "Pay is too easy to hit", expect: TOTAL }));
    expect(twice.message).toMatch(/2 findings.*\(2, 3\)/);
    expect(twice.message).toMatch(listed);
    for (const expect_ of [{ tap: { text: "Pay" } }, { wait_for: { text: "Total" } }, { expect_visible: {} }, { expect_visible: { text: "a", id: "b" } }, "expect_visible", undefined]) {
      expect((await refusal(writeFindingReplay(dir, { finding: "1", expect: expect_ }))).message, JSON.stringify(expect_)).toMatch(/expect_visible, expect_not_visible, expect_app/);
    }
    expect(existsSync(beside)).toBe(false);

    // A finding with no checkpoint: there is no screen to replay up to. A crash is such a finding.
    const { dir: plain } = await shopRun();
    await writeFile(join(plain, FINDINGS_FILE), JSON.stringify({ version: 1, findings: [{ title: "The app feels slow", source: "agent", evidence: "none" }] }));
    expect((await refusal(writeFindingReplay(plain, { finding: "1", expect: TOTAL }))).message).toMatch(/no checkpoint/);
  });

  it("takes the steps from the scenario file the report names, or from the one named when it has moved, and refuses a file that no longer fits with the step that differs", async () => {
    const { t, cwd, file, dir, beside } = await shopRun();
    const original = readFileSync(file, "utf8");
    // The file has moved: the report's path leads nowhere, and the file is named instead.
    const moved = join(cwd, "moved.scenario.yaml");
    await rename(file, moved);
    const gone = await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL }));
    expect(gone.message).toContain(file);
    expect(gone.hint).toMatch(/--scenario/);
    const named = await writeFindingReplay(dir, { finding: "1", expect: TOTAL, scenario: moved });
    expect(named.scenarioPath).toBe(join(cwd, "shop-finding-1-replay.scenario.yaml"));
    expect((await loadScenario(named.scenarioPath)).steps).toEqual([...SHOP.steps.slice(0, 4), { action: "expect_visible", args: { text: "Total 21.00" } }]);

    // A file with another number of steps, or with another step, is not the run's any more.
    await writeFile(file, stringifyScenario({ ...SHOP, steps: SHOP.steps.slice(0, 5) }));
    expect((await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL }))).message).toMatch(/5 steps.*the run had 6/);
    await writeFile(file, original.replace("text: Cart", "text: Basket"));
    const differs = await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL }));
    expect(differs.message).toMatch(/step 3 is "tap text \\?"Basket\\?"".*the run's step 3 was "tap text \\?"Cart\\?""/);
    await writeFile(file, "steps: [");
    await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL }));
    await writeFile(file, original);
    expect(existsSync(beside)).toBe(false);

    // A run that got its scenario inline names no file.
    const inline = await runScenario(t, SHOP, { artifactsDir: join(cwd, "inline") });
    await addFinding(inline.evidenceDir, { title: "The total is wrong", checkpoint: "cart" });
    const unnamed = await refusal(writeFindingReplay(inline.evidenceDir, { finding: "1", expect: TOTAL }));
    expect(unnamed.message).toMatch(/names no scenario file/);
    expect((await writeFindingReplay(inline.evidenceDir, { finding: "1", expect: TOTAL, scenario: file })).scenarioPath).toBe(join(cwd, "flows", "inline-finding-1-replay.scenario.yaml"));

    const findings = readFileSync(join(dir, FINDINGS_FILE), "utf8");
    await writeFile(join(dir, FINDINGS_FILE), findings.replace('"version": 1', '"version": 9'));
    expect((await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL }))).message).toContain("version");
    await rm(join(dir, FINDINGS_FILE));
    expect((await refusal(writeFindingReplay(dir, { finding: "1", expect: TOTAL }))).message).toMatch(/no findings\.json/);
    expect((await refusal(writeFindingReplay(await mkdtemp(join(tmpdir(), "td-replay-empty-")), { finding: "1", expect: TOTAL }))).message).toContain("report.json");
    expect(existsSync(beside)).toBe(false);
  });

  it("a finding Tapdance decided at a checkpoint is replayed the same way; a crash has no checkpoint and is refused", async () => {
    const provider = new FakeRunProvider();
    provider.screen = UNLABELLED;
    provider.crashOnTap = true;
    const cwd = await mkdtemp(join(tmpdir(), "td-replay-proj-"));
    const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: await mkdtemp(join(tmpdir(), "td-replay-")) }, session: { id: "replay-test", source: "test" }, provider });
    await t.lease({ platform: "android" });
    const file = join(cwd, "shop.scenario.yaml");
    await writeFile(file, stringifyScenario(SHOP));
    const report = await runScenario(t, SHOP, { file, artifactsDir: join(cwd, "runs", "shop") });
    const findings = (await readFindings(report.evidenceDir))!;
    expect(findings.map((f) => [f.check, f.checkpoint?.name])).toEqual([["crashes", undefined], ["accessibility", "home"], ["accessibility", "cart"], ["accessibility", "paid"]]);
    expect((await refusal(writeFindingReplay(report.evidenceDir, { finding: "1", expect: TOTAL }))).message).toMatch(/no checkpoint/);
    const written = await writeFindingReplay(report.evidenceDir, { finding: "3", expect: { expect_not_visible: { text: "Welcome" } } });
    expect((await loadScenario(written.scenarioPath)).steps.map((s) => s.action)).toEqual(["launch_app", "checkpoint", "tap", "checkpoint", "expect_not_visible"]);
  });

  it("says so when a step of the run failed and the run went on: such a finding can only come out not-replayed", async () => {
    const { dir } = await shopRun(SHOP, { failTap: true });
    const written = await writeFindingReplay(dir, { finding: "1", expect: TOTAL });
    expect(written.notes).toEqual([expect.stringMatching(/typed text/), expect.stringMatching(/Step 3 of the run failed.*not-replayed/)]);
  });
});

describe("replayFinding: the three outcomes (MOCKED: FakeProvider)", () => {
  it("reproduced: every step before the expectation passed and the expectation failed; the outcome is on the finding, the page and the message, and the run is as it was", async () => {
    const { t, provider, report, dir, beside } = await shopRun();
    const original = readFileSync(report.reportPath, "utf8");
    // The screen does not show what it should: the bug is there.
    provider.visibleText = ["Total 12.00"];
    const replayed = await replayFinding(t, dir, { finding: "1", expect: SOON });
    expect(replayed).toMatchObject({
      number: 1,
      status: "reproduced",
      scenarioPath: beside,
      replayDir: join(dir, "replay-1"),
      replayProofPath: join(dir, "replay-1", "proof.html"),
      findingsPath: join(dir, FINDINGS_FILE),
      proofPath: report.proofPath,
      proofMessagePath: report.proofMessagePath,
    });
    expect(replayed).not.toHaveProperty("error");
    expect(replayed.limits.join(" ")).toMatch(/not the cause/);
    const finding = (await readFindings(dir))![0]!;
    expect(finding).toEqual(replayed.finding);
    expect(replayed.notes).toEqual([expect.stringMatching(/typed text/)]);
    expect(finding.replay).toEqual({ status: "reproduced", scenario: "shop-finding-1-replay.scenario.yaml", run: "replay-1", at: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/) });
    // The evidence label is what it was, and so are the run's report and verdict.
    expect(finding).toMatchObject({ title: "The total is wrong", source: "agent", evidence: "screenshot", checkpoint: { name: "cart", step: 4 } });
    expect(readFileSync(report.reportPath, "utf8")).toBe(original);
    // The replay is a run of its own, in a folder of its own, and it failed at its last step.
    const replay = JSON.parse(readFileSync(join(dir, "replay-1", "report.json"), "utf8")) as { scenario: string; status: string; steps: Array<{ action: string; status: string; error?: { code: string } }> };
    expect(replay.scenario).toBe("Replay: The total is wrong");
    expect(replay.steps.map((s) => [s.action, s.status])).toEqual([["launch_app", "pass"], ["checkpoint", "pass"], ["tap", "pass"], ["checkpoint", "pass"], ["expect_visible", "fail"]]);
    expect(replay.steps.at(-1)!.error!.code).toBe("ASSERTION_FAILED");

    const html = await readFile(report.proofPath, "utf8");
    expect(html).toContain("<title>PASS: Shop</title>");
    expect(html).toContain('Evidence: <code>screenshot</code> · reproduced by replay (<a href="replay-1/proof.html">the replay&#39;s proof page</a>, scenario <code>shop-finding-1-replay.scenario.yaml</code>)');
    // The scenario is not in the run's folder, so its name is text and no link.
    expect(html).not.toContain('href="shop-finding-1-replay.scenario.yaml"');
    expect(html).toMatch(/A replay ran the run&#39;s steps.*not the cause/);
    expect(html).toMatch(/compared with the run&#39;s by type and name only/);
    const message = await readFile(report.proofMessagePath, "utf8");
    expect(message.split("\n")[0]).toBe("PASS");
    expect(message).toContain("Claimed by the agent (screenshot, reproduced by replay): The total is wrong");
  });

  it("not-reproduced: every step passed, the expectation too; a later replay replaces the earlier outcome", async () => {
    const { t, provider, report, dir } = await shopRun();
    provider.visibleText = ["Total 12.00"];
    expect((await replayFinding(t, dir, { finding: "1", expect: SOON })).status).toBe("reproduced");
    // The fix is in: the screen shows it.
    provider.visibleText = ["Total 21.00"];
    const replayed = await replayFinding(t, dir, { finding: "1", expect: SOON });
    expect(replayed.status).toBe("not-reproduced");
    expect((await readFindings(dir))![0]!.replay).toMatchObject({ status: "not-reproduced", run: "replay-1" });
    expect(await readFile(report.proofPath, "utf8")).toContain("· not reproduced (");
    expect(await readFile(report.proofMessagePath, "utf8")).toContain("Claimed by the agent (screenshot, not reproduced): The total is wrong");
  });

  it("not-replayed: a step before the expectation failed, or the expectation could not be judged, or the run could not start", async () => {
    const { t, provider, report, dir } = await shopRun();
    // The screen was never reached.
    provider.failNext("tap", new Error("no element with the text Cart"));
    const early = await replayFinding(t, dir, { finding: "1", expect: SOON });
    expect(early.status).toBe("not-replayed");
    expect((await readFindings(dir))![0]!.replay).toMatchObject({ status: "not-replayed", run: "replay-1" });
    expect(await readFile(report.proofPath, "utf8")).toContain('· not replayed (<a href="replay-1/proof.html">');
    expect(await readFile(report.proofMessagePath, "utf8")).toContain("Claimed by the agent (screenshot, not replayed): The total is wrong");

    // The expectation failed for another reason than what the screen shows: nothing is known.
    provider.screen = screen(CART.elements, "");
    const unjudged = await replayFinding(t, dir, { finding: "1", expect: { expect_app: { app_id: "dev.tapdance.demo" } } });
    expect(JSON.parse(readFileSync(join(dir, "replay-1", "report.json"), "utf8")).steps.at(-1).error.code).toBe("NOT_SUPPORTED");
    expect(unjudged.status).toBe("not-replayed");

    // The run could not start: the session holds a device of the other platform.
    await t.release();
    await t.lease({ platform: "ios" });
    await rm(join(dir, "replay-1"), { recursive: true });
    const refused = await replayFinding(t, dir, { finding: "1", expect: SOON });
    expect(refused).toMatchObject({ status: "not-replayed", error: { code: "USAGE", message: expect.stringContaining("android") } });
    expect(refused).not.toHaveProperty("replayDir");
    const kept = (await readFindings(dir))![0]!.replay!;
    expect(kept).toMatchObject({ status: "not-replayed", scenario: "shop-finding-1-replay.scenario.yaml" });
    expect(kept).not.toHaveProperty("run");
    expect(await readFile(report.proofPath, "utf8")).toContain("· not replayed (scenario <code>shop-finding-1-replay.scenario.yaml</code>)");
  });
});

describe("recordFindingReplay: the outcome of a replay that was run by itself (MOCKED: FakeProvider)", () => {
  it("reads the replay's report.json and applies the same three rules", async () => {
    const { t, provider, dir } = await shopRun();
    const written = await writeFindingReplay(dir, { finding: "1", expect: SOON });
    provider.visibleText = ["Total 12.00"];
    // As `tapdance run <file> --out <folder>` does.
    await runScenario(t, await loadScenario(written.scenarioPath), { file: written.scenarioPath, artifactsDir: join(dir, "again") });
    const recorded = await recordFindingReplay(dir, { finding: "1", replay: join(dir, "again") });
    expect(recorded).toMatchObject({ status: "reproduced", replayDir: join(dir, "again"), finding: { replay: { status: "reproduced", run: "again", scenario: "shop-finding-1-replay.scenario.yaml" } } });
    provider.visibleText = ["Total 21.00"];
    await runScenario(t, await loadScenario(written.scenarioPath), { file: written.scenarioPath, artifactsDir: join(dir, "again") });
    expect((await recordFindingReplay(dir, { finding: "The total is wrong", replay: join(dir, "again") })).status).toBe("not-reproduced");
  });

  it("refuses a folder that is not inside the run's folder, one that holds no run, and a run that is not the replay of this finding; the findings file is as it was", async () => {
    const { t, cwd, dir } = await shopRun();
    const written = await writeFindingReplay(dir, { finding: "1", expect: TOTAL });
    const before = readFileSync(join(dir, FINDINGS_FILE), "utf8");
    await runScenario(t, await loadScenario(written.scenarioPath), { artifactsDir: join(cwd, "elsewhere") });
    expect((await refusal(recordFindingReplay(dir, { finding: "1", replay: join(cwd, "elsewhere") }))).message).toMatch(/not inside the run's folder/);
    expect((await refusal(recordFindingReplay(dir, { finding: "1", replay: join(dir, "nothing") }))).message).toContain("report.json");
    await runScenario(t, SHOP, { artifactsDir: join(dir, "other") });
    expect((await refusal(recordFindingReplay(dir, { finding: "1", replay: join(dir, "other") }))).message).toMatch(/not a replay of finding 1/);
    await refusal(recordFindingReplay(dir, { finding: "7", replay: join(dir, "other") }));
    expect(readFileSync(join(dir, FINDINGS_FILE), "utf8")).toBe(before);
  });

  it("refuses the replay of another finding with the same title, and a scenario made by hand with the replay's name", async () => {
    const { t, provider, dir } = await shopRun();
    provider.visibleText = [];
    // Finding 2 has the title of finding 1 and another checkpoint: its replay is not finding 1's.
    await addFinding(dir, { title: "The total is wrong", checkpoint: "home" });
    const second = await writeFindingReplay(dir, { finding: "2", expect: SOON });
    await runScenario(t, await loadScenario(second.scenarioPath), { file: second.scenarioPath, artifactsDir: join(dir, "second") });
    const before = readFileSync(join(dir, FINDINGS_FILE), "utf8");
    expect((await refusal(recordFindingReplay(dir, { finding: "1", replay: join(dir, "second") }))).message).toMatch(/not a replay of finding 1/);
    // One failing expectation under the replay's name ran none of the run's steps.
    await runScenario(t, validateScenario({ name: "Replay: The total is wrong", steps: [SOON] }), { artifactsDir: join(dir, "by-hand") });
    expect((await refusal(recordFindingReplay(dir, { finding: "1", replay: join(dir, "by-hand") }))).message).toMatch(/not a replay of finding 1/);
    expect(readFileSync(join(dir, FINDINGS_FILE), "utf8")).toBe(before);
    expect((await recordFindingReplay(dir, { finding: "2", replay: join(dir, "second") })).status).toBe("reproduced");
  });
});

describe("the run a finding is added to by default (MOCKED: FakeProvider)", () => {
  it("is never a replay's run, also when the replay has findings of its own", async () => {
    const { t, provider, dir } = await shopRun();
    expect(await latestRunDir(t)).toBe(dir);
    // The replay fails the accessibility check at its checkpoints, so it has findings of its own.
    provider.screen = UNLABELLED;
    provider.visibleText = [];
    await replayFinding(t, dir, { finding: "1", expect: SOON });
    expect((await readFindings(join(dir, "replay-1")))!.length).toBeGreaterThan(0);
    expect(await latestRunDir(t)).toBe(dir);
    // A replay run by itself into a folder of the run's folder is not it either.
    const written = await writeFindingReplay(dir, { finding: "1", expect: SOON });
    await runScenario(t, await loadScenario(written.scenarioPath), { file: written.scenarioPath, artifactsDir: join(dir, "again") });
    expect(await latestRunDir(t)).toBe(dir);
    // A run that is no replay is the latest run, also in a folder of another run's folder.
    const nested = await runScenario(t, SHOP, { artifactsDir: join(dir, "later") });
    expect(await latestRunDir(t)).toBe(nested.evidenceDir);
  });
});

describe("the replay on the proof page is what the replay's report says (MOCKED: FakeProvider)", () => {
  it("a replay object written by hand, with no run behind it, is shown as not found, and a status that is not the report's is not shown", async () => {
    const { t, provider, report, dir } = await shopRun();
    const file = join(dir, FINDINGS_FILE);
    const withReplay = (replay: unknown) => {
      const data = JSON.parse(readFileSync(file, "utf8")) as { findings: Array<Record<string, unknown>> };
      data.findings[0]!["replay"] = replay;
      return writeFile(file, JSON.stringify(data));
    };
    await withReplay({ status: "reproduced", run: "never-ran", at: "2026-12-27T10:05:00.000Z" });
    await addFinding(dir, { title: "The app feels slow", checkpoint: "home" });
    let html = await readFile(report.proofPath, "utf8");
    expect(html).toContain("Finding 1 · Evidence: <code>screenshot</code> · replay not found ·");
    expect(html).not.toContain("reproduced by replay");
    expect(html).not.toContain("never-ran");
    expect(await readFile(report.proofMessagePath, "utf8")).toContain("Claimed by the agent (screenshot, replay not found): The total is wrong");

    // A real replay that did not reproduce it, and a file changed by hand to say it did.
    provider.visibleText = ["Total 21.00"];
    expect((await replayFinding(t, dir, { finding: "1", expect: SOON })).status).toBe("not-reproduced");
    await withReplay({ status: "reproduced", run: "replay-1", at: "2026-12-27T10:05:00.000Z" });
    await addFinding(dir, { title: "The button is small", checkpoint: "home" });
    html = await readFile(report.proofPath, "utf8");
    expect(html).toContain("Finding 1 · Evidence: <code>screenshot</code> · not reproduced (");
    expect(html).not.toContain("reproduced by replay");
  });
});

describe("the replay in findings.json", () => {
  const pointed: Finding = { title: "The total is wrong", source: "agent", evidence: "screenshot", checkpoint: { name: "cart", step: 3, screenshot: "step-03-checkpoint.png", fingerprint: "a".repeat(64) } };
  const file = (findings: unknown[]) => JSON.stringify({ version: 1, findings });

  it("is read by the parser, and a file with no replay reads as before", () => {
    const replay = { status: "reproduced", scenario: "finding-1-replay.scenario.yaml", run: "replay-1", at: "2026-12-27T10:05:00.000Z" };
    expect(parseFindings(file([{ ...pointed, replay }, pointed]))).toEqual({ version: 1, findings: [{ ...pointed, replay }, pointed] });
    expect(parseFindings(file([{ ...pointed, replay: { status: "not-replayed", at: replay.at } }])).findings[0]!.replay).toEqual({ status: "not-replayed", at: replay.at });
  });

  it("is refused with another status, a path, a key it does not know, no time, or an outcome with no run behind it", () => {
    const at = "2026-12-27T10:05:00.000Z";
    for (const [replay, what] of [
      [{ status: "confirmed", run: "replay-1", at }, /status/],
      [{ status: "reproduced", run: "../replay-1", at }, /run/],
      [{ status: "reproduced", run: "replay-1", scenario: "/tmp/x.yaml", at }, /scenario/],
      [{ status: "reproduced", run: "replay-1", at, cause: "rounding" }, /cause/],
      [{ status: "reproduced", run: "replay-1" }, /at/],
      [{ status: "reproduced", run: "replay-1", at: "yesterday" }, /at/],
      [{ status: "reproduced", at }, /run/],
      [{ status: "not-reproduced", at }, /run/],
    ] as const) {
      expect(() => parseFindings(file([{ ...pointed, replay }])), JSON.stringify(replay)).toThrow(what);
    }
  });

  it("mergeFindings carries it through", () => {
    const replay = { status: "not-reproduced" as const, run: "replay-1", at: "2026-12-27T10:05:00.000Z" };
    const merged = mergeFindings([{ run: "run-1", findings: [{ ...pointed, replay }] }, { run: "run-2", findings: [pointed] }]);
    expect(merged.screens).toEqual([{ fingerprint: "a".repeat(64), findings: [{ run: "run-1", ...pointed, replay }, { run: "run-2", ...pointed }] }]);
  });

  it("a claim added after a replay keeps the replay, and the page numbers the findings as the file has them", async () => {
    const { t, provider, report, dir } = await shopRun();
    provider.visibleText = [];
    await replayFinding(t, dir, { finding: "1", expect: SOON });
    await addFinding(dir, { title: "The app feels slow", checkpoint: "home" });
    const findings = (await readFindings(dir))!;
    expect(findings.map((f) => f.replay?.status)).toEqual(["reproduced", undefined]);
    const html = await readFile(report.proofPath, "utf8");
    expect(html).toContain("Finding 1 · Evidence: <code>screenshot</code> · reproduced by replay");
    expect(html).toContain("Finding 2 · Evidence: <code>screenshot</code> · checkpoint");
  });

  it("a replay is not a step: the session's scenario leaves the call out without a note", () => {
    const { scenario, notes } = scenarioFromToolCalls([{ tool: "launch_app", arguments: { app_id: "dev.tapdance.demo" } }, { tool: "replay_finding", arguments: { finding: "1", expect: TOTAL } }]);
    expect(scenario.steps.map((s) => s.action)).toEqual(["launch_app", "checkpoint"]);
    expect(notes).toEqual([]);
  });
});
