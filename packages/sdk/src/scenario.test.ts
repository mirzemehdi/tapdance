// Every test here runs against FakeProvider (an in-memory stand-in, not a device).
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { SimlockProvider } from "@tapdance/provider-simlock";
import { Tapdance, TapdanceError, describeStep, loadScenario, parseScenario, runScenario, scenarioFromToolCalls, stringifyScenario, validateScenario, type DeviceOperation, type DeviceOperationResult, type LeaseHandle, type StepReport } from "./index.js";
import { decodePng, encodePng, pngSize } from "./image.js";
import { renderProofMessage } from "./proof-page.js";
import { FakeProvider } from "./testing.js";

/** FakeProvider has no device-level operations; this one records them. Still not a device. */
class FakeDeviceOpsProvider extends FakeProvider {
  async device(_handle: LeaseHandle, operation: DeviceOperation): Promise<DeviceOperationResult> {
    this.calls.push({ method: "device", args: [operation] });
    return { ok: true, message: "done" };
  }
}

/** Still not a device: crash lines, log lines, iOS crash reports and frame data a test sets, and a hook after a tap. */
class FakeChecksProvider extends FakeProvider {
  crashLines: string[] = [];
  logLines: string[] = [];
  /** What `logs` says it read; Android says "logcat (all processes)" when the app is not running. */
  logSource = "fake";
  /** Makes the next installs fail, as a device does when it refuses an app. */
  installError?: Error;
  reports: Array<{ name: string; bundleId: string; exception?: string; time: string }> = [];
  /** Called before each read of the crash reports, with the number of that read (1 is the read before the first step). */
  onCrashList?: (call: number) => void;
  private crashLists = 0;
  afterTap?: () => void;
  /** The PNG the next screenshots hold, instead of the fake's 1×1 image. */
  shot?: Buffer;
  async screenshot(handle: LeaseHandle, outPath: string) {
    const r = await super.screenshot(handle, outPath);
    if (this.shot) await writeFile(outPath, this.shot);
    return r;
  }
  async tap(...args: Parameters<FakeProvider["tap"]>) {
    const r = await super.tap(...args);
    this.afterTap?.();
    return r;
  }
  async crashLogs() {
    return { source: "fake crash", lines: [...this.crashLines], truncated: false };
  }
  async logs() {
    return { source: this.logSource, lines: [...this.logLines], truncated: false };
  }
  async installApp(...args: Parameters<FakeProvider["installApp"]>) {
    if (this.installError) throw this.installError;
    return super.installApp(...args);
  }
  async device(_handle: LeaseHandle, operation: DeviceOperation): Promise<DeviceOperationResult> {
    if (operation.kind === "crash-list") {
      this.onCrashList?.(++this.crashLists);
      return { ok: true, message: "", data: { reports: this.reports.filter((r) => !operation.appId || r.bundleId === operation.appId) } };
    }
    if (operation.kind === "crash-pull") {
      await writeFile(operation.outPath, "fake crash report");
      return { ok: true, message: "Saved", path: operation.outPath, data: { name: operation.name } };
    }
    if (operation.kind === "perf") return { ok: true, message: "Collected frames data", data: { frames: { janky: 3, total: 120 } } };
    return { ok: true, message: "done" };
  }
}

async function setup(provider = new FakeProvider()) {
  const home = await mkdtemp(join(tmpdir(), "td-scn-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-scn-proj-"));
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "scenario-test", source: "test" }, provider });
  return { t, provider, home, cwd };
}

const SIGN_IN_YAML = `
name: Sign in
platform: android
device:
  platform: android
  device: Pixel 8
app:
  id: dev.tapdance.demo
steps:
  - launch_app: { app_id: dev.tapdance.demo, relaunch: true }
  - type_text: { text: ada@example.com, into_text: Email }
  - type_text: { text: secret1, into_text: Password }
  - tap: { text: Sign in }
    name: press Sign in
  - expect_visible: { text: "Welcome, ada@example.com", timeout_ms: 5000 }
  - take_screenshot: { note: signed in }
`;

describe("scenario files (FakeProvider)", () => {
  it("parses YAML with step options, bare step names and null arguments", () => {
    const s = parseScenario(`${SIGN_IN_YAML}  - start_recording\n  - stop_recording:\n`, { filename: "signin.scenario.yaml" });
    expect(s.name).toBe("Sign in");
    expect(s.device).toEqual({ platform: "android", device: "Pixel 8" });
    expect(s.steps.map((x) => x.action)).toEqual(["launch_app", "type_text", "type_text", "tap", "expect_visible", "take_screenshot", "start_recording", "stop_recording"]);
    expect(s.steps[3]).toEqual({ action: "tap", args: { text: "Sign in" }, name: "press Sign in" });
  });

  it("parses JSON", () => {
    const s = parseScenario(JSON.stringify({ name: "j", steps: [{ press_key: { key: "back" }, continue_on_failure: true }] }), { filename: "x.json" });
    expect(s.steps[0]).toEqual({ action: "press_key", args: { key: "back" }, continue_on_failure: true });
  });

  // MOCKED (FakeProvider): a saved scenario may hold a ref with its snapshot suffix written the earlier way (~s).
  it("takes a ref with its snapshot suffix written as -s or as ~s, and taps both as -s", async () => {
    const steps = [{ tap: { ref: "@e4-s9" } }, { tap: { ref: "@e4~s9" } }, { type_text: { text: "a", into_ref: "e4~s9" } }];
    const scenario = validateScenario({ name: "x", steps });
    expect(() => validateScenario({ name: "x", steps: [{ tap: { ref: "@e4-9" } }] })).toThrow(/a ref such as @e7/);
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    expect((await runScenario(t, scenario)).steps.map((s) => s.status)).toEqual(["pass", "pass", "pass"]);
    const target = { kind: "ref", ref: "e4-s9" };
    expect(provider.calls.filter((c) => c.method === "tap").map((c) => c.args[0])).toEqual([target, target]);
    expect(provider.calls.find((c) => c.method === "typeText")?.args[1]).toEqual(target);
  });

  it("rejects unknown step types, unknown arguments and ambiguous targets", () => {
    const bad = (steps: unknown[]) => {
      try {
        validateScenario({ name: "x", steps });
      } catch (error) {
        expect(error).toBeInstanceOf(TapdanceError);
        expect((error as TapdanceError).code).toBe("USAGE");
        return (error as TapdanceError).message;
      }
      throw new Error("expected a rejection");
    };
    expect(bad([{ tapp: { text: "x" } }])).toMatch(/steps\[0\]\.tapp: Unknown step type "tapp"/);
    expect(bad([{ tap: { label: "x" } }])).toMatch(/steps\[0\]\.tap/);
    expect(bad([{ tap: { text: "a", id: "b" } }])).toMatch(/Name one target/);
    expect(bad([{ tap: { text: "a" }, wait_for: { stable: true } }])).toMatch(/2 step types/);
    expect(bad([{ expect_visible: {} }])).toMatch(/exactly one of text, id/);
    expect(bad([{ wait_for: { text: "a", stable: true } }])).toMatch(/exactly one of text, absent, stable/);
    expect(bad([{ swipe: { from_x: 1 } }])).toMatch(/all of from_x/);
    expect(bad([])).toMatch(/steps/);
    expect(() => validateScenario({ name: "x", platform: "ios", device: { platform: "android" }, steps: ["stop_recording"] })).toThrow(/platform is ios/);
    expect(() => validateScenario({ name: "x", steps: ["stop_recording"], extra: 1 })).toThrow(/extra/);
    expect(() => parseScenario("name: [unclosed", { filename: "a.yaml" })).toThrow(/Cannot read a.yaml/);
  });

  it("runs a passing scenario, leasing and releasing the device, and writes the evidence bundle", async () => {
    const { t, provider, cwd } = await setup();
    provider.visibleText = ["Welcome, ada@example.com"];
    const file = join(cwd, "signin.scenario.yaml");
    await writeFile(file, SIGN_IN_YAML);
    const seen: StepReport[] = [];
    const report = await runScenario(t, await loadScenario(file), { file, onStep: (s) => seen.push(s) });
    expect(report.status).toBe("pass");
    expect(report.steps.map((s) => s.status)).toEqual(["pass", "pass", "pass", "pass", "pass", "pass"]);
    expect(seen).toHaveLength(6);
    expect(report.steps[3]!.name).toBe("press Sign in");
    expect(report.steps[1]!.name).toBe('type_text (15 chars) into text "Email"');
    expect(report.device).toMatchObject({ platform: "android", model: "Pixel 8", osVersion: "35", leaseId: "lease-1", location: "remote", worker: "laptop" });
    expect(report.app).toEqual({ id: "dev.tapdance.demo" });
    expect(report).toMatchObject({ leased: true, released: true, summary: { passed: 6, failed: 0, skipped: 0 }, file });
    expect(report.environment.node).toBe(process.version);
    // The steps went through the provider with the scenario's arguments.
    expect(provider.calls.find((c) => c.method === "typeText")?.args).toEqual(["ada@example.com", { kind: "text", text: "Email" }]);
    expect(provider.calls.find((c) => c.method === "tap")?.args[0]).toEqual({ kind: "text", text: "Sign in" });
    expect(provider.calls.some((c) => c.method === "release")).toBe(true);
    expect(await t.current()).toBeUndefined();
    // Evidence: report.json, report.md and the screenshot, all listed as session artifacts.
    expect(JSON.parse(readFileSync(report.reportPath, "utf8"))).toMatchObject({ status: "pass", scenario: "Sign in" });
    const md = await readFile(report.summaryPath, "utf8");
    // Every step passed and nothing failed, but no checkpoint saved a screen: the verdict is unsure, not a pass.
    expect(report.verdict.status).toBe("unsure");
    expect(md).toContain("# Sign in: UNSURE");
    expect(md).not.toContain("secret1");
    expect(existsSync(report.steps[5]!.evidence!.screenshot!)).toBe(true);
    const artifacts = await t.listArtifacts();
    expect(artifacts.map((a) => a.path)).toEqual(expect.arrayContaining([report.reportPath, report.summaryPath, report.steps[5]!.evidence!.screenshot]));
    expect(JSON.stringify(report)).not.toContain("secret1");
  });

  it("fails on an unmet expectation with a screenshot and UI tree, and skips the rest", async () => {
    const { t, provider } = await setup();
    provider.visibleText = ["Invalid email or password"];
    await t.lease({ platform: "android" });
    const scenario = validateScenario({
      name: "Bad sign in",
      steps: [{ tap: { text: "Sign in" } }, { expect_visible: { text: "Welcome", timeout_ms: 100 } }, { take_screenshot: {} }],
    });
    const report = await runScenario(t, scenario);
    expect(report.status).toBe("fail");
    expect(report.steps.map((s) => s.status)).toEqual(["pass", "fail", "skipped"]);
    const failed = report.steps[1]!;
    expect(failed.error).toMatchObject({ code: "ASSERTION_FAILED", message: expect.stringContaining('"Welcome" is not on screen') });
    expect(existsSync(failed.evidence!.screenshot!)).toBe(true);
    expect(JSON.parse(readFileSync(failed.evidence!.tree!, "utf8"))).toMatchObject({ elements: [{ label: "Sign in" }] });
    expect((await t.listArtifacts()).map((a) => a.kind)).toEqual(expect.arrayContaining(["screenshot", "inspection", "other"]));
    // It did not lease the device, so it leaves it held.
    expect(report).toMatchObject({ leased: false, released: false });
    expect(await t.current()).toBeDefined();
    expect(await readFile(report.summaryPath, "utf8")).toMatch(/## Failures[\s\S]*ASSERTION_FAILED/);
  });

  it("goes on after a failed step marked continue_on_failure, and with the continueOnFailure option", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    provider.failNext("tap", new TapdanceError("ELEMENT_NOT_FOUND", "No element matches text \"Skip\"", { hint: "Inspect the screen." }));
    const scenario = validateScenario({
      name: "Onboarding",
      steps: [{ tap: { text: "Skip" }, continue_on_failure: true }, { press_key: { key: "back" } }, { expect_not_visible: { id: "spinner" } }],
    });
    const report = await runScenario(t, scenario);
    expect(report.steps.map((s) => s.status)).toEqual(["fail", "pass", "pass"]);
    expect(report.steps[0]!.error).toEqual({ code: "ELEMENT_NOT_FOUND", message: 'No element matches text "Skip"', hint: "Inspect the screen." });
    expect(report.status).toBe("fail");

    provider.visibleText = [];
    const again = await runScenario(t, validateScenario({ name: "two", steps: [{ wait_for: { text: "A", timeout_ms: 100 } }, { wait_for: { text: "B", timeout_ms: 100 } }] }), { continueOnFailure: true });
    expect(again.steps.map((s) => s.status)).toEqual(["fail", "fail"]);
  });

  it("checks ids and the foreground app from the UI tree", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "ios" });
    provider.screen = { app: "dev.tapdance.demo", elements: [{ ref: "@e1", role: "text", label: "Welcome", identifier: "result" }], truncated: false, warnings: [] };
    const ok = await runScenario(t, validateScenario({ name: "ids", platform: "ios", steps: [{ expect_visible: { id: "result" } }, { expect_app: { app_id: "dev.tapdance.demo" } }] }));
    expect(ok.status).toBe("pass");
    const bad = await runScenario(t, validateScenario({ name: "ids", steps: [{ expect_app: { app_id: "com.other" } }] }));
    expect(bad.steps[0]!.error).toMatchObject({ code: "ASSERTION_FAILED", message: "The foreground app is dev.tapdance.demo, not com.other" });
  });

  it("clear_app_data: parses, and clears the app's data through the device operation the MCP tool uses", async () => {
    const scenario = parseScenario("name: Fresh start\nsteps:\n  - clear_app_data: { app_id: dev.tapdance.demo }\n  - launch_app: { app_id: dev.tapdance.demo }\n");
    expect(scenario.steps[0]).toEqual({ action: "clear_app_data", args: { app_id: "dev.tapdance.demo" } });
    expect(describeStep(scenario.steps[0]!)).toBe("clear_app_data dev.tapdance.demo");
    expect(() => validateScenario({ name: "x", steps: [{ clear_app_data: {} }] })).toThrow(/steps\[0\]\.clear_app_data\.app_id/);
    const { t, provider } = await setup(new FakeDeviceOpsProvider());
    await t.lease({ platform: "android" });
    const report = await runScenario(t, scenario);
    expect(report.steps.map((s) => s.status)).toEqual(["pass", "pass"]);
    // The second device operation is the frames check every run makes after its last step.
    expect(provider.calls.filter((c) => c.method === "device").map((c) => c.args[0])).toEqual([{ kind: "clear-app-data", appId: "dev.tapdance.demo" }, { kind: "perf", metric: "frames", appId: "dev.tapdance.demo" }]);
  });

  it("an invalid scenario points at the scenario docs by their full address (docs are not in the npm package)", () => {
    try {
      validateScenario({ name: "x", steps: [{ tapp: {} }] });
      throw new Error("expected a rejection");
    } catch (error) {
      expect((error as TapdanceError).hint).toContain("https://github.com/mirzemehdi/tapdance/blob/main/docs/scenarios.md");
    }
  });

  it("refuses to start without a device or on the wrong platform", async () => {
    const { t } = await setup();
    await expect(runScenario(t, validateScenario({ name: "x", steps: ["stop_recording"] }))).rejects.toMatchObject({ code: "NO_ACTIVE_LEASE" });
    await t.lease({ platform: "android" });
    await expect(runScenario(t, validateScenario({ name: "x", platform: "ios", steps: ["stop_recording"] }))).rejects.toMatchObject({ code: "USAGE" });
    await expect(runScenario(t, validateScenario({ name: "x", device: { platform: "ios" }, steps: ["stop_recording"] }))).rejects.toMatchObject({ code: "USAGE" });
  });

  // MOCKED (FakeProvider): what the scenario's own lease is asked for.
  it("leases with the caller's wait for a Tapdance Cloud machine, and with none by default", async () => {
    const scenario = validateScenario({ name: "x", device: { platform: "android" }, steps: [{ press_key: { key: "home" } }] });
    const { t } = await setup();
    const lease = vi.spyOn(t, "lease");
    await runScenario(t, scenario);
    expect(lease.mock.calls[0]![0]).not.toHaveProperty("machineWaitSeconds");
    await runScenario(t, scenario, { machineWaitSeconds: 600 });
    expect(lease.mock.calls[1]![0]).toMatchObject({ platform: "android", machineWaitSeconds: 600 });
  });

  // MOCKED (FakeProvider, and a lease made to refuse): the scenario's own lease tried again.
  it("tries its own lease again when asked to, after the wait the refusal names (30 s when it names none, 60 s at most)", async () => {
    const scenario = validateScenario({ name: "x", device: { platform: "android" }, steps: [{ press_key: { key: "home" } }] });
    const { t } = await setup();
    const lease = vi.spyOn(t, "lease");
    lease
      .mockRejectedValueOnce(new TapdanceError("NO_CAPACITY", "no free machine"))
      .mockRejectedValueOnce(new TapdanceError("PROVIDER_UNAVAILABLE", "the machine is busy", { retryable: true, retryAfterMs: 120_000 }))
      .mockRejectedValueOnce(new TapdanceError("NO_CAPACITY", "no free machine", { retryAfterMs: 5000 }));
    const waits: number[] = [];
    const told: string[] = [];
    const report = await runScenario(t, scenario, {
      leaseRetry: { forMs: 600_000, sleep: async (ms) => void waits.push(ms), onWait: (e, ms) => told.push(`${e.code} ${ms}`) },
    });
    expect(waits).toEqual([30_000, 60_000, 5000]);
    expect(told).toEqual(["NO_CAPACITY 30000", "PROVIDER_UNAVAILABLE 60000", "NO_CAPACITY 5000"]);
    expect(lease).toHaveBeenCalledTimes(4);
    expect(report).toMatchObject({ status: "pass", leased: true });
  });

  // MOCKED (FakeProvider, and a lease made to refuse).
  it("does not try its lease again for a refusal that waiting will not change, or when not asked to", async () => {
    const scenario = validateScenario({ name: "x", device: { platform: "android" }, steps: [{ press_key: { key: "home" } }] });
    const { t } = await setup();
    const lease = vi.spyOn(t, "lease");
    const sleep = vi.fn(async () => {});
    const asked = { leaseRetry: { forMs: 600_000, sleep } };
    // PROVIDER_UNAVAILABLE only when the provider marks it as passing by itself.
    lease.mockRejectedValueOnce(new TapdanceError("PROVIDER_UNAVAILABLE", "the address is wrong"));
    await expect(runScenario(t, scenario, asked)).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    lease.mockRejectedValueOnce(new TapdanceError("NO_CAPACITY", "the plan allows no device", { retryable: false }));
    await expect(runScenario(t, scenario, asked)).rejects.toMatchObject({ code: "NO_CAPACITY" });
    // No other code, whatever it says about itself.
    lease.mockRejectedValueOnce(new TapdanceError("TIMEOUT", "no device in time"));
    await expect(runScenario(t, scenario, asked)).rejects.toMatchObject({ code: "TIMEOUT" });
    // Not asked to (the SDK's default, and MCP run_scenario): the refusal as it came.
    lease.mockRejectedValueOnce(new TapdanceError("NO_CAPACITY", "no free machine"));
    await expect(runScenario(t, scenario)).rejects.toMatchObject({ code: "NO_CAPACITY" });
    expect(lease).toHaveBeenCalledTimes(4);
    expect(sleep).not.toHaveBeenCalled();
  });

  // MOCKED (FakeProvider, and a lease that always refuses); the waits are real, 10 ms each.
  it("gives up on its lease when the time is over, with the last refusal as it came", async () => {
    const scenario = validateScenario({ name: "x", device: { platform: "android" }, steps: [{ press_key: { key: "home" } }] });
    const { t } = await setup();
    const refusal = new TapdanceError("NO_CAPACITY", "no free machine", { retryAfterMs: 10 });
    const lease = vi.spyOn(t, "lease").mockRejectedValue(refusal);
    await expect(runScenario(t, scenario, { leaseRetry: { forMs: 40 } })).rejects.toBe(refusal);
    expect(lease.mock.calls.length).toBeGreaterThan(1);
  });

  it("uses the device the session already holds, even when the device block names another model", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android", device: "Pixel 8" });
    const report = await runScenario(t, validateScenario({ name: "x", device: { platform: "android", device: "Pixel 9" }, steps: [{ press_key: { key: "home" } }] }));
    expect(report).toMatchObject({ status: "pass", leased: false, released: false, device: { model: "Pixel 8" } });
    expect(provider.calls.filter((c) => c.method === "lease")).toHaveLength(1);
  });

  it("installs app.path relative to the scenario file and stops a recording left running", async () => {
    const { t, provider, cwd } = await setup();
    const file = join(cwd, "flows", "a.yaml");
    const scenario = validateScenario({ name: "rec", device: { platform: "android" }, app: { path: "../build/app.apk" }, steps: ["start_recording", { press_key: { key: "home" } }] });
    const report = await runScenario(t, scenario, { file, keepLease: true });
    expect(provider.calls.find((c) => c.method === "installApp")?.args[0]).toBe(join(cwd, "build", "app.apk"));
    expect(report.steps[0]).toMatchObject({ action: "install_app", status: "pass" });
    expect(report.app).toEqual({ id: "com.example.app" });
    expect(report.steps[1]!.evidence!.recording).toBe(join(report.evidenceDir, "recording.mp4"));
    expect(provider.calls.some((c) => c.method === "stopRecording")).toBe(true);
    expect(report).toMatchObject({ leased: true, released: false });
    expect(await t.current()).toBeDefined();
  });

  // MOCKED: FakeProvider for the device; the recording goes through SimlockProvider over a stand-in for
  // agent-device 0.22.15's client, which saves a stopped recording in the working directory under its
  // base name unless the stop names a path.
  it("keeps a recording where it was started: the default artifacts folder and a run's folder", async () => {
    const workdir = await mkdtemp(join(tmpdir(), "td-scn-workdir-"));
    let name = "";
    const simlock = new (class extends SimlockProvider {
      protected override agentClient() {
        return {
          recording: {
            record: async (o: { action: string; path?: string }) => {
              if (o.action === "start") return ((name = basename(o.path!)), { outPath: o.path });
              const saved = o.path ?? join(workdir, name);
              await writeFile(saved, "video");
              return { outPath: saved, durationMs: 9_000 };
            },
          },
        } as never;
      }
    })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    const leased = (h: LeaseHandle): LeaseHandle => ({ ...h, provider: "simlock", providerData: { agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "local", runId: "r", clientId: "c" } });
    const { t } = await setup(
      new (class extends FakeProvider {
        override startRecording(h: LeaseHandle, outPath: string) {
          return simlock.startRecording(leased(h), outPath);
        }
        override stopRecording(h: LeaseHandle, token?: Record<string, unknown>) {
          return simlock.stopRecording(leased(h), token);
        }
      })(),
    );
    await t.lease({ platform: "android" });
    const started = await t.startRecording();
    const stopped = await t.stopRecording();
    expect(stopped.path).toBe(started.path);
    expect(existsSync(started.path)).toBe(true);

    const report = await runScenario(t, validateScenario({ name: "rec", steps: ["start_recording", { press_key: { key: "home" } }] }));
    expect(report.steps[0]!.evidence!.recording).toBe(join(report.evidenceDir, "recording.mp4"));
    expect(existsSync(join(report.evidenceDir, "recording.mp4"))).toBe(true);
    expect(await readdir(workdir)).toEqual([]);
  });

  // MOCKED (FakeProvider): which files a checkpoint writes on a passing step; not a device.
  it("checkpoint: a passing step saves the screenshot, the compact UI tree and the accessibility audit", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    provider.screen = {
      app: "dev.tapdance.demo",
      elements: [
        { ref: "@e1", role: "group" },
        { ref: "@e2", role: "text", label: "Welcome, ada@example.com", identifier: "result" },
        { ref: "@e3", role: "button" },
      ],
      truncated: false,
      warnings: [],
    };
    const scenario = parseScenario("name: Proof\nsteps:\n  - checkpoint: { name: signed in }\n");
    expect(scenario.steps[0]).toEqual({ action: "checkpoint", args: { name: "signed in" } });
    expect(describeStep(scenario.steps[0]!)).toBe('checkpoint "signed in"');
    const report = await runScenario(t, scenario);
    // The step passes; the unlabelled button on that screen fails the run through the accessibility check.
    expect(report).toMatchObject({ status: "fail", summary: { passed: 1, failed: 0 } });
    const step = report.steps[0]!;
    expect(step).toMatchObject({ action: "checkpoint", status: "pass", checkpoint: { name: "signed in" } });
    expect(step.checkpoint).not.toHaveProperty("recordingOffsetMs");
    expect(step.evidence).toEqual({
      screenshot: join(report.evidenceDir, "step-01-checkpoint.png"),
      tree: join(report.evidenceDir, "step-01-tree.json"),
      audit: join(report.evidenceDir, "step-01-audit.json"),
    });
    expect(existsSync(step.evidence!.screenshot!)).toBe(true);
    // The tree is the compact one: the unlabelled container is dropped.
    expect((JSON.parse(readFileSync(step.evidence!.tree!, "utf8")) as { elements: Array<{ ref: string }> }).elements.map((e) => e.ref)).toEqual(["@e2", "@e3"]);
    // The audit is of that same screen: the button without a label is its one finding.
    expect(JSON.parse(readFileSync(step.evidence!.audit!, "utf8"))).toMatchObject({ app: "dev.tapdance.demo", counts: { "unlabelled-control": 1 } });
    expect(provider.calls.filter((c) => c.method === "inspect")).toHaveLength(1);
    expect((await t.listArtifacts()).map((a) => a.path)).toEqual(expect.arrayContaining(Object.values(step.evidence!)));
    const md = await readFile(report.summaryPath, "utf8");
    expect(md).toContain('checkpoint "signed in"');
    expect(md).toContain("`step-01-checkpoint.png`, `step-01-tree.json`, `step-01-audit.json`");
  });

  // MOCKED (FakeProvider): the offset comes from the session's recording start, not from a video file.
  it("checkpoint: carries the offset into the running recording", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    const report = await runScenario(t, validateScenario({ name: "rec", steps: ["start_recording", { sleep: { ms: 30 } }, { checkpoint: { name: "home" } }, "stop_recording", { checkpoint: { name: "after" } }] }));
    expect(report.steps.map((s) => s.status)).toEqual(["pass", "pass", "pass", "pass", "pass"]);
    const offset = report.steps[2]!.checkpoint!.recordingOffsetMs!;
    expect(offset).toBeGreaterThanOrEqual(30);
    expect(offset).toBeLessThan(10_000);
    expect(report.steps[4]!.checkpoint).toEqual({ name: "after" });
  });

  // MOCKED (FakeChecksProvider): the checks' rules, not what a device's crash buffer or log holds.
  it("checks: a crash of the app during the run fails it though every step passed, and continue_on_failure does not hide it", async () => {
    const provider = new FakeChecksProvider();
    const old = "12-12 09:00:00.000   111   111 E AndroidRuntime: Process: dev.tapdance.demo, PID: 111";
    const crash = ["12-12 10:00:01.000  4242  4242 E AndroidRuntime: FATAL EXCEPTION: main", "12-12 10:00:01.000  4242  4242 E AndroidRuntime: Process: dev.tapdance.demo, PID: 4242"];
    provider.crashLines = [old];
    provider.afterTap = () => provider.crashLines.push(...crash);
    const { t } = await setup(provider);
    await t.lease({ platform: "android" });
    const scenario = validateScenario({ name: "Crash", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" }, continue_on_failure: true }] });
    const report = await runScenario(t, scenario, { continueOnFailure: true });
    expect(report.steps.map((s) => s.status)).toEqual(["pass"]);
    expect(report.status).toBe("fail");
    const crashes = report.checks.find((c) => c.id === "crashes")!;
    expect(crashes).toMatchObject({ status: "fail", summary: expect.stringContaining("dev.tapdance.demo") });
    // Only what the run added: the crash from before the first step is not this run's.
    expect(crashes.details).toEqual(crash);
    // The crash lines are a file of this run's folder, so the folder is complete on its own.
    expect(crashes.files).toEqual([join(report.evidenceDir, "checks-crashes.txt")]);
    expect(readFileSync(crashes.files![0]!, "utf8")).toContain(crash[1]);
    expect(await readFile(report.proofMarkdownPath, "utf8")).toContain("[checks-crashes.txt](checks-crashes.txt)");
    const md = await readFile(report.summaryPath, "utf8");
    expect(md).toContain("# Crash: FAIL");
    expect(md).toMatch(/## Checks[\s\S]*\| crashes \| FAIL \|/);
    expect(JSON.parse(readFileSync(report.reportPath, "utf8"))).toMatchObject({ status: "fail", checks: [{ id: "crashes", status: "fail" }, { id: "fault_logs" }, { id: "accessibility" }, { id: "frames" }, { id: "log_secrets" }, { id: "password_fields" }, { id: "build_declarations" }] });

    // The crash of another app is not this app's.
    provider.afterTap = () => provider.crashLines.push("12-12 10:05:00.000  5000  5000 E AndroidRuntime: Process: com.other.app, PID: 5000");
    const other = await runScenario(t, scenario);
    expect(other.status).toBe("pass");
    expect(other.checks.find((c) => c.id === "crashes")).toMatchObject({ status: "pass" });
  });

  // MOCKED (FakeChecksProvider).
  it("checks: a clean run passes them; fault lines of the app and audit errors at a checkpoint fail it; frame data is reported, not judged", async () => {
    const provider = new FakeChecksProvider();
    provider.logLines = ["12-12 09:00:00.000  4242  4242 F libc    : Fatal signal 6 (SIGABRT) before the run"];
    const { t } = await setup(provider);
    await t.lease({ platform: "android" });
    const scenario = validateScenario({ name: "Clean", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }, { checkpoint: { name: "home" } }] });
    const clean = await runScenario(t, scenario);
    expect(clean.status).toBe("pass");
    expect(clean.checks.slice(0, 4).map((c) => [c.id, c.status])).toEqual([["crashes", "pass"], ["fault_logs", "pass"], ["accessibility", "pass"], ["frames", "info"]]);
    const frames = clean.checks.find((c) => c.id === "frames")!;
    expect(JSON.parse(readFileSync(frames.files![0]!, "utf8"))).toEqual({ frames: { janky: 3, total: 120 } });

    const fault = "12-12 10:00:02.000  4242  4242 F libc    : Fatal signal 11 (SIGSEGV)";
    provider.afterTap = () => provider.logLines.push("12-12 10:00:02.000  4242  4242 I Demo    : signed in", fault);
    provider.screen = { app: "dev.tapdance.demo", elements: [{ ref: "@e1", role: "button" }], truncated: false, warnings: [] };
    const bad = await runScenario(t, scenario);
    expect(bad.steps.map((s) => s.status)).toEqual(["pass", "pass"]);
    expect(bad.status).toBe("fail");
    expect(bad.checks.find((c) => c.id === "fault_logs")).toMatchObject({ status: "fail", details: [fault], files: [join(bad.evidenceDir, "checks-fault-logs.txt")] });
    expect(readFileSync(join(bad.evidenceDir, "checks-fault-logs.txt"), "utf8")).toContain(fault);
    const a11y = bad.checks.find((c) => c.id === "accessibility")!;
    expect(a11y).toMatchObject({ status: "fail", files: [bad.steps[1]!.evidence!.audit] });
    expect(a11y.details![0]).toMatch(/^home: /);
  });

  // MOCKED (FakeChecksProvider).
  it("numbers for the loop: the report has the time of the run's own lease and of each check", async () => {
    // The fake is slowed in two places, so the two times are more than a field that exists.
    class SlowProvider extends FakeChecksProvider {
      async lease(...args: Parameters<FakeProvider["lease"]>) {
        await new Promise((r) => setTimeout(r, 40));
        return super.lease(...args);
      }
      async logs() {
        await new Promise((r) => setTimeout(r, 40));
        return super.logs();
      }
    }
    const { t } = await setup(new SlowProvider());
    const scenario = validateScenario({ name: "Timed", device: { platform: "android" }, app: { id: "dev.tapdance.demo" }, steps: [{ checkpoint: { name: "home" } }] });
    const first = await runScenario(t, scenario, { keepLease: true });
    expect(first.leased).toBe(true);
    expect(first.leaseMs).toBeGreaterThanOrEqual(35);
    expect(first.leaseMs).toBeLessThanOrEqual(first.durationMs);
    expect(first.checks.slice(0, 4).map((c) => typeof c.durationMs)).toEqual(["number", "number", "number", "number"]);
    expect(first.checks.find((c) => c.id === "fault_logs")!.durationMs).toBeGreaterThanOrEqual(35);
    const saved = JSON.parse(readFileSync(first.reportPath, "utf8")) as { leaseMs: number; checks: Array<{ durationMs: number }> };
    expect(saved.leaseMs).toBe(first.leaseMs);
    expect(saved.checks.map((c) => c.durationMs)).toEqual(first.checks.map((c) => c.durationMs));
    // A run on the device the session kept leases nothing, so it has no lease time.
    const second = await runScenario(t, scenario);
    expect(second.leased).toBe(false);
    expect(second).not.toHaveProperty("leaseMs");
  });

  it("checks: unsure, not failed, when the scenario names no app or has no checkpoint", async () => {
    const { t } = await setup(new FakeChecksProvider());
    await t.lease({ platform: "android" });
    const report = await runScenario(t, validateScenario({ name: "Bare", steps: [{ press_key: { key: "home" } }] }));
    expect(report.status).toBe("pass");
    expect(report.checks.slice(0, 4).map((c) => [c.id, c.status])).toEqual([["crashes", "unsure"], ["fault_logs", "unsure"], ["accessibility", "unsure"], ["frames", "unsure"]]);
    expect(report.checks[0]!.summary).toMatch(/names no app/);
    expect(report.checks[2]!.summary).toMatch(/No checkpoint/);
  });

  // MOCKED (FakeChecksProvider). On a device (2026-12-13) the same crash gave `unsure` in one run and
  // `fail` in the next, depending on whether the crashed process was still there when the log was read.
  it("checks: after a crash with the app gone, fault_logs counts the lines of the process that crashed; without a crash it stays unsure", async () => {
    const provider = new FakeChecksProvider();
    provider.logSource = "logcat (all processes), 3 of 59 lines matched";
    const fatal = "12-12 10:00:01.000  4242  4242 E AndroidRuntime: FATAL EXCEPTION: main";
    const others = "12-12 10:00:01.500   600   700 F libc    : Fatal signal 6 (SIGABRT) in another process";
    provider.afterTap = () => {
      provider.crashLines.push(fatal, "12-12 10:00:01.000  4242  4242 E AndroidRuntime: Process: dev.tapdance.demo, PID: 4242");
      provider.logLines.push(fatal, others);
    };
    const { t } = await setup(provider);
    await t.lease({ platform: "android" });
    const scenario = validateScenario({ name: "Gone", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] });
    const report = await runScenario(t, scenario);
    expect(report.checks.find((c) => c.id === "crashes")).toMatchObject({ status: "fail" });
    expect(report.checks.find((c) => c.id === "fault_logs")).toMatchObject({ status: "fail", details: [fatal], files: [join(report.evidenceDir, "checks-fault-logs.txt")] });

    // No crash, and the app is not running at the end (a scenario may stop it): nothing can be told apart.
    provider.afterTap = () => provider.logLines.push("12-12 10:05:00.000  4242  4242 F libc    : Fatal signal 11 (SIGSEGV) with no crash line");
    const stopped = await runScenario(t, scenario);
    expect(stopped.checks.find((c) => c.id === "crashes")).toMatchObject({ status: "pass" });
    expect(stopped.checks.find((c) => c.id === "fault_logs")).toMatchObject({ status: "unsure", summary: expect.stringContaining("was not running") });
  });

  // MOCKED (FakeChecksProvider). On a device (2026-12-13) a run whose install was refused said "No crash
  // of the app during the run" for an app that never ran.
  it("checks: when the scenario's app could not be installed, crashes and fault_logs are unsure, not passed", async () => {
    const provider = new FakeChecksProvider();
    provider.installError = new TapdanceError("DEVICE_ERROR", "INSTALL_FAILED_UPDATE_INCOMPATIBLE");
    const { t, cwd } = await setup(provider);
    await t.lease({ platform: "android" });
    const scenario = validateScenario({ name: "Refused", app: { path: "app.apk", id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] });
    const report = await runScenario(t, scenario, { file: join(cwd, "a.yaml") });
    expect(report.steps.map((s) => s.status)).toEqual(["fail", "skipped"]);
    expect(report.status).toBe("fail");
    for (const id of ["crashes", "fault_logs"]) {
      expect(report.checks.find((c) => c.id === id)).toMatchObject({ status: "unsure", summary: expect.stringContaining("could not be installed") });
    }
  });

  // MOCKED (FakeChecksProvider): iOS reads crash report files, not a crash buffer.
  it("checks on iOS: a new crash report of the app fails the run and is saved; frame health is not available", async () => {
    const provider = new FakeChecksProvider();
    provider.reports = [{ name: "TapdanceDemo-old.ips", bundleId: "dev.tapdance.demo", time: "2026-12-12 09:00:00" }];
    provider.afterTap = () => provider.reports.unshift({ name: "TapdanceDemo-new.ips", bundleId: "dev.tapdance.demo", exception: "EXC_CRASH", time: "2026-12-12 10:00:01" });
    const { t } = await setup(provider);
    await t.lease({ platform: "ios" });
    const report = await runScenario(t, validateScenario({ name: "iOS crash", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] }));
    expect(report.status).toBe("fail");
    const crashes = report.checks.find((c) => c.id === "crashes")!;
    expect(crashes).toMatchObject({ status: "fail", details: ["TapdanceDemo-new.ips EXC_CRASH 2026-12-12 10:00:01"] });
    expect(readFileSync(crashes.files![0]!, "utf8")).toBe("fake crash report");
    expect(report.checks.find((c) => c.id === "frames")).toMatchObject({ status: "info", summary: expect.stringContaining("not available") });
  });

  // MOCKED (FakeChecksProvider): a simulator writes the crash report some seconds after the crash.
  it("checks on iOS: a crash report written after the last step is waited for when the app wrote fault lines", async () => {
    const provider = new FakeChecksProvider();
    provider.afterTap = () => provider.logLines.push("2026-12-14 17:22:13.281 Df TapdanceDemo[3535:f5983a] Fatal error: Demo break");
    // Read 1 is before the first step, read 2 right after the last: the report is there from read 3 on.
    provider.onCrashList = (call) => {
      if (call === 3) provider.reports.unshift({ name: "TapdanceDemo-late.ips", bundleId: "dev.tapdance.demo", exception: "EXC_BREAKPOINT", time: "2026-12-14 17:22:20" });
    };
    const { t } = await setup(provider);
    await t.lease({ platform: "ios" });
    const report = await runScenario(t, validateScenario({ name: "iOS late report", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] }));
    const crashes = report.checks.find((c) => c.id === "crashes")!;
    expect(crashes).toMatchObject({ status: "fail", details: ["TapdanceDemo-late.ips EXC_BREAKPOINT 2026-12-14 17:22:20"] });
    expect(readFileSync(crashes.files![0]!, "utf8")).toBe("fake crash report");
    expect(report.checks.find((c) => c.id === "fault_logs")).toMatchObject({ status: "fail" });
  });

  // MOCKED (FakeChecksProvider): no fault line, so nothing says a report may still come.
  it("checks on iOS: a run without fault lines does not wait for a crash report", async () => {
    const provider = new FakeChecksProvider();
    let reads = 0;
    provider.onCrashList = (call) => (reads = call);
    const { t } = await setup(provider);
    await t.lease({ platform: "ios" });
    const report = await runScenario(t, validateScenario({ name: "iOS healthy", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] }));
    expect(report.checks.find((c) => c.id === "crashes")).toMatchObject({ status: "pass" });
    expect(reads).toBe(2);
  });

  // MOCKED (FakeChecksProvider). The first line is the one of a run on an iOS simulator that had just
  // booted (2026-12-27): every step passed, and that line of UIKit alone failed the run.
  it("checks on iOS: a time-out line of the system's keyboard is left out of fault_logs and said; a fault line of the app beside it still fails", async () => {
    const keyboard = "2026-12-27 00:00:52.009 F  TapdanceDemo[82041:563742] [com.apple.UIKit:KeyboardTaskQueue] -[UIKeyboardTaskQueue _lockWhenReadyForMainThread] Keyboard queue task timeout detected";
    const provider = new FakeChecksProvider();
    provider.afterTap = () => provider.logLines.push(keyboard);
    let reads = 0;
    provider.onCrashList = (call) => (reads = call);
    const { t } = await setup(provider);
    await t.lease({ platform: "ios" });
    const scenario = validateScenario({ name: "iOS keyboard", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] });
    const slow = await runScenario(t, scenario);
    expect(slow.checks.find((c) => c.id === "fault_logs")).toMatchObject({
      status: "pass",
      summary: "No fault-level log line of dev.tapdance.demo during the run (1 line of the system's keyboard left out)",
      files: [join(slow.evidenceDir, "checks-fault-logs.txt")],
    });
    expect(slow.status).toBe("pass");
    // The line is not hidden: the saved log is the whole read. And no crash report is waited for.
    expect(readFileSync(join(slow.evidenceDir, "checks-fault-logs.txt"), "utf8")).toContain(keyboard);
    expect(reads).toBe(2);

    // The same line of the keyboard, later, beside a fault line of the app: only the app's counts.
    const later = keyboard.replace("00:00:52.009", "00:05:10.120");
    const fault = "2026-12-27 00:05:10.300 Df TapdanceDemo[82041:563742] Fatal error: Demo break";
    provider.afterTap = () => provider.logLines.push(later, fault);
    // Reads 3 and 4 are this run's before and after; the report is there from read 5 on, so the wait ends at once.
    provider.onCrashList = (call) => {
      if (call === 5) provider.reports.unshift({ name: "TapdanceDemo-late.ips", bundleId: "dev.tapdance.demo", exception: "EXC_BREAKPOINT", time: "2026-12-27 00:05:16" });
    };
    const broken = await runScenario(t, scenario);
    expect(broken.status).toBe("fail");
    const faults = broken.checks.find((c) => c.id === "fault_logs")!;
    expect(faults).toMatchObject({ status: "fail", summary: "1 fault-level log line of dev.tapdance.demo during the run (1 line of the system's keyboard left out)", details: [fault] });
    expect(readFileSync(faults.files![0]!, "utf8")).toContain(later);
  });

  // MOCKED (FakeChecksProvider): the comparison's rules on trees a test sets, not on a device's screens.
  describe("baseline", () => {
    const screenOf = (welcome: string, clock = "10:00") => ({
      app: "dev.tapdance.demo",
      elements: [
        { ref: "@e1", role: "text", label: clock, identifier: "com.android.systemui:id/clock" },
        { ref: "@e2", role: "text", label: welcome, identifier: "result" },
        { ref: "@e3", role: "button", label: "Sign out" },
      ],
      truncated: false,
      warnings: [],
    });
    const scenario = validateScenario({ name: "Proof", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }, { checkpoint: { name: "signed in" } }] });
    async function baselineRun() {
      const provider = new FakeChecksProvider();
      const { t, cwd } = await setup(provider);
      await t.lease({ platform: "android" });
      provider.screen = screenOf("Welcome, ada@example.com");
      const out = join(cwd, "baseline");
      const first = await runScenario(t, scenario, { artifactsDir: out });
      return { t, provider, cwd, out, first };
    }

    it("a run without a baseline gets a verdict: one line per step and check, no checkpoint line, frame data left out", async () => {
      const { first, out } = await baselineRun();
      expect(first.evidenceDir).toBe(out);
      expect(first.verdict.status).toBe("pass");
      expect(first.verdict.criteria.map((c) => [c.kind, c.name, c.status])).toEqual([
        ["step", '1. tap text "Sign in"', "pass"],
        ["step", '2. checkpoint "signed in"', "pass"],
        ["check", "crashes", "pass"],
        ["check", "fault_logs", "pass"],
        ["check", "accessibility", "pass"],
      ]);
      expect(first.verdict.criteria[1]!.files).toEqual(Object.values(first.steps[1]!.evidence!));
      expect(first).not.toHaveProperty("baseline");
      expect(JSON.parse(readFileSync(first.reportPath, "utf8"))).toMatchObject({ verdict: { status: "pass" } });
    });

    it("the same screens compare as equal, and the status bar's clock does not count", async () => {
      const { t, provider, out } = await baselineRun();
      provider.screen = screenOf("Welcome, ada@example.com", "10:01");
      const again = await runScenario(t, scenario, { baseline: out });
      expect(again).toMatchObject({ status: "pass", baseline: out, verdict: { status: "pass" } });
      expect(again.verdict.criteria.at(-1)).toMatchObject({ kind: "checkpoint", name: "signed in", status: "pass", files: [again.steps[1]!.evidence!.tree, again.steps[1]!.evidence!.screenshot] });
    });

    it("a changed element at a checkpoint fails the run though every step and check passed, and is listed", async () => {
      const { t, provider, out, first } = await baselineRun();
      provider.screen = screenOf("Welcome, bob@example.com");
      const changed = await runScenario(t, scenario, { baseline: out });
      expect(changed.steps.map((s) => s.status)).toEqual(["pass", "pass"]);
      expect(changed.checks.some((c) => c.status === "fail")).toBe(false);
      expect(changed).toMatchObject({ status: "fail", verdict: { status: "fail" } });
      const line = changed.verdict.criteria.at(-1)!;
      expect(line).toMatchObject({ kind: "checkpoint", name: "signed in", status: "fail", reason: "The UI tree differs from the baseline: 1 changed" });
      expect(line.details).toEqual(['changed: text (id result): label "Welcome, ada@example.com" → "Welcome, bob@example.com"']);
      const diff = join(changed.evidenceDir, "step-02-diff.json");
      expect(line.files).toEqual([changed.steps[1]!.evidence!.tree, first.steps[1]!.evidence!.tree, diff]);
      expect(JSON.parse(readFileSync(diff, "utf8"))).toMatchObject({ checkpoint: "signed in", changed: [expect.stringContaining("bob@example.com")], added: [], removed: [] });
      const md = await readFile(changed.summaryPath, "utf8");
      expect(md).toContain("# Proof: FAIL");
      expect(md).toMatch(/## Baseline[\s\S]*\| signed in \| FAIL \|[\s\S]*- changed: text \(id result\)/);

      // An element that is new and one that is gone are listed as such.
      provider.screen = { ...screenOf("Welcome, ada@example.com"), elements: [...screenOf("Welcome, ada@example.com").elements.slice(0, 2), { ref: "@e4", role: "button", label: "Retry" }] };
      const other = await runScenario(t, scenario, { baseline: out });
      expect(other.verdict.criteria.at(-1)).toMatchObject({ status: "fail", reason: "The UI tree differs from the baseline: 1 added, 1 removed", details: ['added: button "Retry"', 'removed: button "Sign out"'] });
    });

    it("a checkpoint the baseline does not have is unsure: the run does not fail, the verdict is not a pass", async () => {
      const { t, out } = await baselineRun();
      const more = validateScenario({ name: "Proof", app: { id: "dev.tapdance.demo" }, steps: [{ checkpoint: { name: "signed in" } }, { checkpoint: { name: "settings" } }] });
      const report = await runScenario(t, more, { baseline: out });
      expect(report).toMatchObject({ status: "pass", verdict: { status: "unsure" } });
      expect(report.verdict.criteria.filter((c) => c.kind === "checkpoint").map((c) => [c.name, c.status])).toEqual([["signed in", "pass"], ["settings", "unsure"]]);
      expect(report.verdict.criteria.at(-1)!.reason).toMatch(/baseline has no checkpoint/);
      expect(await readFile(report.summaryPath, "utf8")).toContain("# Proof: UNSURE");

      // A checkpoint of the baseline this run did not take is unsure too.
      const fewer = await runScenario(t, validateScenario({ name: "Proof", app: { id: "dev.tapdance.demo" }, steps: [{ checkpoint: { name: "home" } }] }), { baseline: out });
      expect(fewer.verdict.criteria.filter((c) => c.kind === "checkpoint").map((c) => [c.name, c.status])).toEqual([["home", "unsure"], ["signed in", "unsure"]]);
    });

    // A white screen with a block of dark "text"; `text: false` draws that block in the background colour.
    const picture = (o: { text?: boolean; width?: number; height?: number; dot?: [number, number] } = {}) => {
      const width = o.width ?? 200;
      const height = o.height ?? 400;
      const data = new Uint8Array(width * height * 4).fill(255);
      const set = (x: number, y: number, v: number) => data.set([v, v, v, 255], (y * width + x) * 4);
      if (o.text !== false) for (let y = 200; y < 220; y += 1) for (let x = 20; x < 120; x += 1) set(x, y, 20);
      if (o.dot) set(o.dot[0], o.dot[1], 0);
      return encodePng({ width, height, data });
    };

    it("pixels: the same UI tree with the text drawn in the background colour fails the checkpoint and writes a diff picture", async () => {
      const provider = new FakeChecksProvider();
      provider.shot = picture();
      provider.screen = screenOf("Welcome, ada@example.com");
      const { t, cwd } = await setup(provider);
      await t.lease({ platform: "android" });
      const out = join(cwd, "baseline");
      const first = await runScenario(t, scenario, { artifactsDir: out });

      // The same picture again: the tree and the pixels are the baseline's.
      const same = await runScenario(t, scenario, { baseline: out });
      expect(same.verdict.criteria.at(-1)).toMatchObject({ kind: "checkpoint", status: "pass", reason: expect.stringMatching(/^The same UI tree as the baseline, and the same screenshot: 0\.000 % of the pixels differ \(0 of 80000\), limit 0\.020 %$/) });
      expect(existsSync(join(same.evidenceDir, "step-02-diff.png"))).toBe(false);

      provider.shot = picture({ text: false });
      const invisible = await runScenario(t, scenario, { baseline: out });
      expect(invisible.steps.map((s) => s.status)).toEqual(["pass", "pass"]);
      expect(invisible).toMatchObject({ status: "fail", verdict: { status: "fail" } });
      const line = invisible.verdict.criteria.at(-1)!;
      // The block is 100 × 20 of 200 × 400 pixels.
      expect(line).toMatchObject({ kind: "checkpoint", name: "signed in", status: "fail", reason: expect.stringMatching(/^The UI tree is the same as the baseline but the screenshot differs: 2\.500 % of the pixels \(2000 of 80000, limit 0\.020 %\)/) });
      const diff = join(invisible.evidenceDir, "step-02-diff.png");
      expect(line.files).toEqual([invisible.steps[1]!.evidence!.screenshot, first.steps[1]!.evidence!.screenshot, diff]);
      const marked = decodePng(readFileSync(diff));
      expect([marked.width, marked.height]).toEqual([200, 400]);
      // Changed pixels are marked red; the rest is the screen, dimmed.
      expect([...marked.data.subarray((210 * 200 + 50) * 4, (210 * 200 + 50) * 4 + 3)]).toEqual([255, 0, 64]);
      expect((await t.listArtifacts()).map((a) => a.path)).toContain(diff);
      expect(await readFile(invisible.summaryPath, "utf8")).toMatch(/\| signed in \| FAIL \| The UI tree is the same as the baseline but the screenshot differs/);
    });

    it("baselineChanges unsure: a checkpoint that differs is not decided, the run does not fail, and the difference is still written and shown", async () => {
      // A changed element.
      const { t, provider, out, first } = await baselineRun();
      provider.screen = screenOf("Welcome, bob@example.com");
      const changed = await runScenario(t, scenario, { baseline: out, baselineChanges: "unsure" });
      expect(changed).toMatchObject({ status: "pass", verdict: { status: "unsure" } });
      const line = changed.verdict.criteria.at(-1)!;
      expect(line).toMatchObject({ kind: "checkpoint", name: "signed in", status: "unsure", reason: "The UI tree differs from the baseline: 1 changed" });
      expect(line.details).toEqual(['changed: text (id result): label "Welcome, ada@example.com" → "Welcome, bob@example.com"']);
      const json = join(changed.evidenceDir, "step-02-diff.json");
      expect(line.files).toEqual([changed.steps[1]!.evidence!.tree, first.steps[1]!.evidence!.tree, json]);
      expect((await t.listArtifacts()).map((a) => a.path)).toContain(json);
      expect(await readFile(changed.summaryPath, "utf8")).toMatch(/## Baseline[\s\S]*\| signed in \| UNSURE \|[\s\S]*- changed: text \(id result\)/);
      // The same screen is still a pass.
      provider.screen = screenOf("Welcome, ada@example.com");
      expect((await runScenario(t, scenario, { baseline: out, baselineChanges: "unsure" })).verdict.status).toBe("pass");

      // A changed screenshot under the same elements.
      const pixels = new FakeChecksProvider();
      pixels.shot = picture();
      pixels.screen = screenOf("Welcome, ada@example.com");
      const second = await setup(pixels);
      await second.t.lease({ platform: "android" });
      const base = join(second.cwd, "baseline");
      await runScenario(second.t, scenario, { artifactsDir: base });
      pixels.shot = picture({ text: false });
      const invisible = await runScenario(second.t, scenario, { baseline: base, baselineChanges: "unsure" });
      expect(invisible).toMatchObject({ status: "pass", verdict: { status: "unsure" }, pairs: { rows: ["signed in"] } });
      const png = join(invisible.evidenceDir, "step-02-diff.png");
      expect(invisible.verdict.criteria.at(-1)).toMatchObject({ status: "unsure", reason: expect.stringMatching(/^The UI tree is the same as the baseline but the screenshot differs/), files: expect.arrayContaining([png]) });
      expect((await second.t.listArtifacts()).map((a) => a.path)).toContain(png);
      const html = await readFile(invisible.proofPath, "utf8");
      expect(html).toContain("<title>UNSURE: Proof</title>");
      for (const word of ["Before", "After", "Difference"]) expect(html).toContain(word);
      expect(targetsOf(html).filter((x) => x.startsWith("data:image/png;base64,")).length).toBe(3);
      expect(await readFile(invisible.proofMarkdownPath, "utf8")).toContain("[step-02-diff.png](step-02-diff.png)");
    });

    it("pixels: a change inside Android's status bar, or one stray pixel, does not fail; screenshots of another size are unsure", async () => {
      const provider = new FakeChecksProvider();
      provider.shot = picture();
      const withBar = (clock: string) => ({
        ...screenOf("Welcome, ada@example.com", clock),
        viewport: { width: 100, height: 200 },
        elements: [{ ref: "@e1", role: "text", label: clock, identifier: "com.android.systemui:id/clock", rect: { x: 0, y: 0, width: 100, height: 12 } }, ...screenOf("Welcome, ada@example.com").elements.slice(1)],
      });
      provider.screen = withBar("10:00");
      const { t, cwd } = await setup(provider);
      await t.lease({ platform: "android" });
      const out = join(cwd, "baseline");
      await runScenario(t, scenario, { artifactsDir: out });

      // The bar is 12 points of a 100-point-wide screen: 24 pixels of this 200-pixel-wide picture.
      provider.screen = withBar("10:01");
      provider.shot = picture({ dot: [5, 23] });
      expect((await runScenario(t, scenario, { baseline: out })).verdict.criteria.at(-1)).toMatchObject({ status: "pass" });
      // Android's gesture bar at the bottom edge is not in the tree, and its handle changes shade from
      // run to run: as many rows as the status bar has are left out there too.
      provider.shot = picture({ dot: [100, 376] });
      expect((await runScenario(t, scenario, { baseline: out })).verdict.criteria.at(-1)).toMatchObject({ status: "pass", reason: expect.stringContaining("(0 of 70400)") });
      // One pixel below the bar is under the limit, and the reason gives the number.
      provider.shot = picture({ dot: [5, 24] });
      const stray = (await runScenario(t, scenario, { baseline: out })).verdict.criteria.at(-1)!;
      expect(stray).toMatchObject({ status: "pass", reason: expect.stringContaining("0.001 % of the pixels differ (1 of 70400), limit 0.020 %") });
      // So is one pixel right above the gesture bar.
      provider.shot = picture({ dot: [100, 375] });
      expect((await runScenario(t, scenario, { baseline: out })).verdict.criteria.at(-1)).toMatchObject({ status: "pass", reason: expect.stringContaining("(1 of 70400)") });
      // The rows that were left out are named, so a reader knows the clock and the handle were not compared.
      expect(stray.reason).toContain("the top 24 rows (the status bar) and the bottom 24 rows (the gesture bar) were not compared");

      provider.shot = picture({ width: 100, height: 200, text: false });
      const other = (await runScenario(t, scenario, { baseline: out })).verdict.criteria.at(-1)!;
      expect(other).toMatchObject({ status: "unsure", reason: expect.stringMatching(/200 × 400.*100 × 200/) });
      provider.shot = Buffer.from("not a png, only bytes that are long enough to be looked at");
      expect((await runScenario(t, scenario, { baseline: out })).verdict.criteria.at(-1)).toMatchObject({ status: "unsure", reason: expect.stringMatching(/could not be read/) });
    });

    it("pixels on iOS: the top 62 points, where the simulator's clock is, are left out", async () => {
      const provider = new FakeChecksProvider();
      // 100 points wide and 200 pixels wide: 62 points are 124 pixels.
      provider.screen = { ...screenOf("Welcome, ada@example.com"), viewport: { width: 100, height: 200 }, elements: screenOf("Welcome, ada@example.com").elements.slice(1) };
      provider.shot = picture();
      const { t, cwd } = await setup(provider);
      await t.lease({ platform: "ios" });
      const out = join(cwd, "baseline");
      await runScenario(t, scenario, { artifactsDir: out });
      const block = (top: number) => {
        const image = decodePng(picture());
        for (let y = top; y < top + 20; y += 1) for (let x = 0; x < 200; x += 1) image.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
        return encodePng(image);
      };
      provider.shot = block(104);
      expect((await runScenario(t, scenario, { baseline: out })).verdict.criteria.at(-1)).toMatchObject({ status: "pass" });
      provider.shot = block(124);
      expect((await runScenario(t, scenario, { baseline: out })).verdict.criteria.at(-1)).toMatchObject({ status: "fail" });
      expect(pngSize(readFileSync(join(out, "step-02-checkpoint.png")))).toEqual({ width: 200, height: 400 });
    });

    it("refuses a baseline folder without a report before it leases a device, and the run's own folder as the baseline", async () => {
      const { t, provider, cwd } = await setup();
      const withDevice = validateScenario({ name: "x", device: { platform: "android" }, steps: [{ press_key: { key: "home" } }] });
      await expect(runScenario(t, withDevice, { baseline: join(cwd, "nothing-here") })).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("report.json") });
      expect(provider.calls.some((c) => c.method === "lease")).toBe(false);
      const { t: t2, out } = await baselineRun();
      await expect(runScenario(t2, scenario, { artifactsDir: out, baseline: out })).rejects.toMatchObject({ code: "USAGE" });
    });

    // MOCKED (FakeChecksProvider): what the two files hold, not how the page looks in a browser.
    const targetsOf = (html: string) => [...html.matchAll(/\s(?:src|href)="([^"]*)"/g)].map((m) => m[1]!);

    it("proof: every run writes proof.html and proof.md with the verdict, the checkpoints and the checks, and the page points at nothing outside its folder", async () => {
      const { t, first, out } = await baselineRun();
      expect(first.proofPath).toBe(join(out, "proof.html"));
      expect(first.proofMarkdownPath).toBe(join(out, "proof.md"));
      expect(JSON.parse(readFileSync(first.reportPath, "utf8"))).toMatchObject({ proofPath: first.proofPath, proofMarkdownPath: first.proofMarkdownPath });
      const html = await readFile(first.proofPath, "utf8");
      expect(html).toContain("<title>PASS: Proof</title>");
      expect(html).toContain("signed in");
      // Android's version is its API level, and the page says so.
      expect(html).toContain(`${first.device.model}, Android API ${first.device.osVersion}`);
      for (const check of first.checks) expect(html).toContain(check.id);
      const targets = targetsOf(html);
      expect(targets.length).toBeGreaterThan(0);
      for (const target of targets) expect(target.startsWith("data:") || target.startsWith("#") || (!target.includes("/") && existsSync(join(out, target))), target.slice(0, 80)).toBe(true);
      expect(html).not.toMatch(/https?:\/\//);
      const md = await readFile(first.proofMarkdownPath, "utf8");
      expect(md).toMatch(/^## Proof: PASS$/m);
      expect(md).toContain(`(Android API ${first.device.osVersion})`);
      expect(md).toContain("[proof.html](proof.html)");
      expect(md).toMatch(/\| signed in \| .*\[step-02-checkpoint\.png\]\(step-02-checkpoint\.png\)/);
      expect((await t.artifacts.list(t.sessionId)).filter((a) => a.path === first.proofPath || a.path === first.proofMarkdownPath).length).toBe(2);
    });

    it("proof: a checkpoint that differs from its baseline shows before, after and the difference, inlined, and proof.md links the files", async () => {
      const provider = new FakeChecksProvider();
      provider.shot = picture();
      provider.screen = screenOf("Welcome, ada@example.com");
      const { t, cwd } = await setup(provider);
      await t.lease({ platform: "android" });
      const out = join(cwd, "baseline");
      await runScenario(t, scenario, { artifactsDir: out });
      provider.shot = picture({ text: false });
      const after = await runScenario(t, scenario, { baseline: out, artifactsDir: join(cwd, "after") });
      const html = await readFile(after.proofPath, "utf8");
      expect(html).toContain("<title>FAIL: Proof</title>");
      for (const word of ["Before", "After", "Difference"]) expect(html).toContain(word);
      expect(targetsOf(html).filter((x) => x.startsWith("data:image/png;base64,")).length).toBe(3);
      expect(html).toContain("The UI tree is the same as the baseline but the screenshot differs");
      expect(html).not.toContain(out);
      const md = await readFile(after.proofMarkdownPath, "utf8");
      expect(md).toMatch(/^## Proof: FAIL$/m);
      expect(md).toContain("[step-02-diff.png](step-02-diff.png)");
      expect(md).not.toContain(`](${out}`);

      // A tree that differs: the changed elements are on the page, as text.
      provider.screen = screenOf('Welcome, <img src=x onerror="alert(1)">');
      const other = await runScenario(t, scenario, { baseline: out });
      const page = await readFile(other.proofPath, "utf8");
      expect(page).toContain("Welcome, &lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
      expect(page).not.toContain("<img src=x");
    });

    // MOCKED (FakeChecksProvider): the screenshots are pictures this test draws.
    it("pairs: a run with a baseline writes proof-pairs.png, a row of before, after and changed pixels per compared checkpoint, and names it in the report", async () => {
      const provider = new FakeChecksProvider();
      provider.shot = picture();
      provider.screen = screenOf("Welcome, ada@example.com");
      const { t, cwd } = await setup(provider);
      await t.lease({ platform: "android" });
      const out = join(cwd, "baseline");
      const first = await runScenario(t, scenario, { artifactsDir: out });
      // No baseline, no pairs.
      expect(first).not.toHaveProperty("pairs");
      expect(existsSync(join(out, "proof-pairs.png"))).toBe(false);

      provider.shot = picture({ text: false });
      const after = await runScenario(t, scenario, { baseline: out, artifactsDir: join(cwd, "after") });
      const path = join(cwd, "after", "proof-pairs.png");
      expect(after.pairs).toEqual({ path, rows: ["signed in"] });
      expect(JSON.parse(readFileSync(after.reportPath, "utf8"))).toMatchObject({ pairs: { path, rows: ["signed in"] } });
      // Three pictures of 200 × 400 with 16 pixels around and between them.
      const sheet = decodePng(readFileSync(path));
      expect([sheet.width, sheet.height]).toEqual([16 + 216 * 3, 16 + 400 + 16]);
      const at = (x: number, y: number) => [...sheet.data.subarray((y * sheet.width + x) * 4, (y * sheet.width + x) * 4 + 3)];
      // Where the text was: dark before, the background's white after, red in the changed pixels.
      expect(at(16 + 20, 16 + 200)).toEqual([20, 20, 20]);
      expect(at(16 + 216 + 20, 16 + 200)).toEqual([255, 255, 255]);
      expect(at(16 + 432 + 20, 16 + 200)).toEqual([255, 0, 64]);
      expect(await readFile(after.proofMarkdownPath, "utf8")).toContain("[proof-pairs.png](proof-pairs.png)");
      expect((await t.artifacts.list(t.sessionId)).some((a) => a.path === path)).toBe(true);

      // The same picture as the baseline: before and after, and no third picture.
      provider.shot = picture();
      const same = await runScenario(t, scenario, { baseline: out });
      expect(same.pairs?.rows).toEqual(["signed in"]);
      const pair = decodePng(readFileSync(same.pairs!.path));
      expect([pair.width, pair.height]).toEqual([16 + 216 * 2, 16 + 400 + 16]);
    });

    // MOCKED (FakeChecksProvider).
    it("pairs: failed checkpoints come first, a large screenshot is scaled down, and a checkpoint with no screenshot on one side has no row", async () => {
      const two = validateScenario({ name: "Proof", app: { id: "dev.tapdance.demo" }, steps: [{ checkpoint: { name: "start" } }, { tap: { text: "Sign in" } }, { checkpoint: { name: "signed in" } }] });
      const provider = new FakeChecksProvider();
      const large = (text: boolean) => picture({ width: 400, height: 960, text });
      provider.shot = large(true);
      provider.screen = screenOf("Welcome, ada@example.com");
      const { t, cwd } = await setup(provider);
      await t.lease({ platform: "android" });
      const out = join(cwd, "baseline");
      await runScenario(t, two, { artifactsDir: out });

      // The second checkpoint's picture changes after the tap; the first stays.
      provider.afterTap = () => (provider.shot = large(false));
      const after = await runScenario(t, two, { baseline: out });
      provider.afterTap = undefined;
      expect(after.verdict.criteria.filter((c) => c.kind === "checkpoint").map((c) => [c.name, c.status])).toEqual([["start", "pass"], ["signed in", "fail"]]);
      expect(after.pairs?.rows).toEqual(["signed in", "start"]);
      // 400 × 960 becomes 200 × 480: three columns, two rows.
      const sheet = decodePng(readFileSync(after.pairs!.path));
      expect([sheet.width, sheet.height]).toEqual([16 + 216 * 3, 16 + 496 * 2]);

      // A baseline whose checkpoint has no screenshot: nothing to put side by side, so no file.
      const report = JSON.parse(readFileSync(join(out, "report.json"), "utf8"));
      for (const s of report.steps) if (s.evidence?.screenshot) delete s.evidence.screenshot;
      await writeFile(join(out, "report.json"), JSON.stringify(report));
      provider.shot = large(true);
      const none = await runScenario(t, two, { baseline: out });
      expect(none).not.toHaveProperty("pairs");
      expect(existsSync(join(none.evidenceDir, "proof-pairs.png"))).toBe(false);
    });

    it("proof: a recording is played from the file beside the page, and each step under it carries its offset", async () => {
      const { t } = await setup();
      await t.lease({ platform: "android" });
      const report = await runScenario(t, validateScenario({ name: "<b>rec</b>", steps: ["start_recording", { sleep: { ms: 30 } }, { checkpoint: { name: "home" } }, "stop_recording", { sleep: { ms: 1 } }] }));
      expect(report.steps.map((s) => s.recordingOffsetMs === undefined)).toEqual([true, false, false, false, true]);
      expect(report.steps[2]!.recordingOffsetMs).toBeGreaterThanOrEqual(30);
      const html = await readFile(report.proofPath, "utf8");
      expect(html).toMatch(/<video[^>]* src="recording\.mp4"/);
      // A page sent without its recording says which file to put beside it.
      expect(html).toContain("Put that file in the folder of this page to play it.");
      expect([...html.matchAll(/data-seek="(\d+)"/g)].length).toBe(3);
      expect(html).toContain("&lt;b&gt;rec&lt;/b&gt;");
      expect(html).not.toContain("<b>rec</b>");
    });

    it("proof: a failed step is on the page with its error and its screenshot", async () => {
      const { t, provider } = await setup();
      provider.visibleText = ["Invalid email or password"];
      await t.lease({ platform: "android" });
      const report = await runScenario(t, validateScenario({ name: "broken", steps: [{ expect_visible: { text: "Nowhere", timeout_ms: 100 } }, { sleep: { ms: 1 } }] }));
      const html = await readFile(report.proofPath, "utf8");
      expect(html).toContain("<title>FAIL: broken</title>");
      expect(html).toContain(report.steps[0]!.error!.message.replace(/"/g, "&quot;"));
      expect(html).toContain("Skipped");
      const md = await readFile(report.proofMarkdownPath, "utf8");
      expect(md).toContain("[step-01-failure.png](step-01-failure.png)");
    });

    // MOCKED (FakeProvider): what the file holds, not how a chat on a phone shows it.
    it("message: every run writes proof-message.txt, plain text with the verdict word on its first line, and names it in the report", async () => {
      const { t, provider } = await setup();
      provider.visibleText = ["Invalid email or password"];
      await t.lease({ platform: "android" });
      const report = await runScenario(t, validateScenario({ name: "broken", steps: [{ expect_visible: { text: "Nowhere", timeout_ms: 100 } }, { sleep: { ms: 1 } }] }));
      expect(report.proofMessagePath).toBe(join(report.evidenceDir, "proof-message.txt"));
      expect(JSON.parse(readFileSync(report.reportPath, "utf8"))).toMatchObject({ proofMessagePath: report.proofMessagePath });
      const text = await readFile(report.proofMessagePath, "utf8");
      expect(text).toBe(renderProofMessage(report));
      const count = (status: string) => report.verdict.criteria.filter((c) => c.status === status).length;
      const lines = text.trimEnd().split("\n");
      expect(lines.slice(0, 4)).toEqual(["FAIL", "broken", `${report.device.model} (Android API ${report.device.osVersion})`, `${count("fail")} failed, ${count("unsure")} unsure, ${count("pass")} passed`]);
      expect(lines[4]).toMatch(/^Failed: Step 1\. .*Nowhere/);
      expect(lines[5]).toBe("Not decided: Step 2. sleep 1 ms: Not run: an earlier step failed");
      expect((await t.artifacts.list(t.sessionId)).some((a) => a.path === report.proofMessagePath)).toBe(true);
      // Nothing failed and something could not be decided (no app named, no checkpoint): UNSURE.
      const unsure = await runScenario(t, validateScenario({ name: "no app", steps: [{ sleep: { ms: 1 } }] }));
      expect(unsure.verdict.status).toBe("unsure");
      const unsureLines = (await readFile(unsure.proofMessagePath, "utf8")).split("\n");
      expect(unsureLines[0]).toBe("UNSURE");
      expect(unsureLines[4]).toMatch(/^Not decided: /);
    });

    it("message: the Markdown characters it names are removed, secrets are taken out before the cut, and it stays under 700 characters with twenty failed criteria", async () => {
      const { first } = await baselineRun();
      const passed = renderProofMessage(first);
      expect(passed.split("\n")[0]).toBe("PASS");
      expect(passed).not.toMatch(/Failed:|Not decided:|more/);
      // A run outside a git checkout: no commit line.
      const noGit = renderProofMessage({ ...first, environment: { tapdance: first.environment.tapdance, node: first.environment.node, host: first.environment.host } });
      expect(noGit).not.toMatch(/^git /m);
      expect(noGit.trimEnd().split("\n").at(-1)).toMatch(/^0 failed, 0 unsure, \d+ passed$/);
      // A fake token, built from parts so no secret scanner flags this file.
      const secret = ["slk", "d2FybS1wb29sLWFnZW50"].join("_");
      const failed = (name: string, reason: string) => ({ kind: "step" as const, name, status: "fail" as const, reason });
      // The first criterion's token starts four characters before the cut: a cut before the redaction would leave its start.
      const lead = "Failed: Step 1. tap: USAGE: ";
      const pad = `${"x".repeat(124 - lead.length)} `;
      const many: typeof first = {
        ...first,
        scenario: `# *Sign* in \`now\` | ~~old~~ [docs](https://example.test/x) ${"x".repeat(300)}`,
        // The cut falls inside the emoji: no half of it stays.
        device: { ...first.device, model: `${"P".repeat(58)}\u{1F600} phone` },
        environment: { ...first.environment, git: { commit: "a".repeat(40), branch: "b".repeat(200) } },
        verdict: {
          status: "fail",
          criteria: [
            failed("1. tap", `USAGE: ${pad}${secret} was refused`),
            // A name that ends in a word a secret is named by does not take the start of the reason with it.
            failed('2. expect_visible text "Password"', 'ASSERTION_FAILED: "Password" is not on screen (waited 100 ms)'),
            ...Array.from({ length: 18 }, (_, i) => failed(`${i + 3}. tap **Sign in** | \`go\``, `USAGE: the token ${secret}\nwas refused ${"again ".repeat(80)}`)),
          ],
        },
      };
      const text = renderProofMessage(many);
      const lines = text.trimEnd().split("\n");
      expect(text.length).toBeLessThan(700);
      // With the line of the security checks that found something, too.
      const found = (id: "log_secrets" | "password_fields") => ({ id, status: "info" as const, summary: "found", details: ["one"] });
      expect(renderProofMessage({ ...many, checks: [...many.checks, found("log_secrets"), found("password_fields")] }).length).toBeLessThan(700);
      expect(lines[0]).toBe("FAIL");
      expect(text).not.toMatch(/[#*`|~]|\]\(/);
      expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
      expect(lines[2]).toBe(`${"P".repeat(58)}…`);
      expect(text).not.toContain("slk_");
      expect(lines[4]).toBe(`${lead}${pad}[RED…`);
      expect(lines[5]).toBe('Failed: Step 2. expect_visible text "Password": ASSERTION_FAILED: "Password" is not on screen (waited 100 ms)');
      expect(lines[6]).toContain("Step 3. tap Sign in go: USAGE: the token [REDACTED] was refused");
      expect(lines[3]).toBe("20 failed, 0 unsure, 0 passed");
      expect(text.match(/^Failed: /gm)?.length).toBe(3);
      expect(lines[7]).toBe("and 17 more failed or not decided");
      expect(lines.at(-1)).toMatch(/^git a{12} \(b+…$/);
    });
  });

  it("checkpoint: needs a name, and a name is used once per scenario", () => {
    expect(() => validateScenario({ name: "x", steps: [{ checkpoint: {} }] })).toThrow(/steps\[0\]\.checkpoint\.name/);
    expect(() => validateScenario({ name: "x", steps: [{ checkpoint: { name: "home" } }, { checkpoint: { name: "home" } }] })).toThrow(/steps\[1\]\.checkpoint\.name: The checkpoint name "home" is used twice/);
  });
});

describe("stringifyScenario", () => {
  it("writes a scenario as the YAML file that parseScenario reads back unchanged", () => {
    const scenario = validateScenario({
      name: "Sign in",
      description: "Recorded: yes, with a # in it",
      device: { platform: "android", device: "Pixel 8" },
      app: { id: "dev.tapdance.demo" },
      steps: [
        { launch_app: { app_id: "dev.tapdance.demo" } },
        { tap: { text: "Sign in" }, name: "open the form", continue_on_failure: true },
        // Typed text that YAML would read as a number or a boolean stays the text it was.
        { type_text: { text: "123456", into_id: "code" } },
        { type_text: { text: "true" } },
        "start_recording",
        { checkpoint: { name: "end" } },
      ],
    });
    const yaml = stringifyScenario(scenario);
    // The file's own shape (one key per step), not the normalised { action, args } the runner works with.
    expect(yaml).toMatch(/- tap:\n\s+text: Sign in\n\s+name: open the form\n\s+continue_on_failure: true/);
    expect(yaml).not.toContain("action:");
    expect(parseScenario(yaml)).toEqual(scenario);
  });
});

describe("scenarioFromToolCalls", () => {
  it("turns MCP tool calls into a scenario and notes what will not replay", () => {
    const { scenario, notes } = scenarioFromToolCalls(
      [
        { tool: "lease_device", arguments: { platform: "ios", device: "iPhone 16", ttl_minutes: 30 } },
        { tool: "install_app", arguments: { path: "build/App.app" } },
        { tool: "launch_app", arguments: { app_id: "dev.tapdance.demo" } },
        { tool: "inspect_screen", arguments: {} },
        { tool: "type_text", arguments: { text: "ada@example.com", into_id: "email" } },
        { tool: "tap", arguments: { ref: "@e7" } },
        { tool: "tap", arguments: { text: "Nope" }, isError: true },
        { tool: "handle_alert", arguments: { action: "get" } },
        { tool: "wait_for", arguments: { text: "Welcome, ada@example.com" } },
        { tool: "take_screenshot", arguments: { note: "done", include_image: false } },
        { tool: "execute_tool", arguments: { tool: "asc", args: ["--help"] } },
        { tool: "release_device", arguments: {} },
      ],
      { name: "From the agent" },
    );
    expect(scenario.name).toBe("From the agent");
    expect(scenario.device).toEqual({ platform: "ios", device: "iPhone 16" });
    expect(scenario.steps.map((s) => s.action)).toEqual(["install_app", "launch_app", "type_text", "tap", "wait_for", "checkpoint"]);
    // A screenshot the agent took becomes a checkpoint named by its note, and the launched app is the scenario's app:
    // without the two the replay would end unsure.
    expect(scenario.steps[5]).toEqual({ action: "checkpoint", args: { name: "done" } });
    expect(scenario.app).toEqual({ id: "dev.tapdance.demo" });
    expect(notes).toEqual([
      expect.stringContaining("targets a ref (@e7)"),
      expect.stringContaining("(tap) failed"),
      expect.stringContaining("execute_tool asc"),
    ]);
  });

  it("leaves out a call that cannot be a step, with a note, where it used to refuse the whole session", () => {
    // install_app from a CI build has no path, and a step installs from a path.
    const { scenario, notes } = scenarioFromToolCalls([
      { tool: "install_app", arguments: { from_ci: { repo: "acme/app", artifact: "app-debug" } } },
      { tool: "launch_app", arguments: { app_id: "dev.tapdance.demo" } },
    ]);
    expect(scenario.steps.map((s) => s.action)).toEqual(["launch_app", "checkpoint"]);
    expect(notes).toContainEqual(expect.stringMatching(/^Call 1 \(install_app\) cannot be written as a step \(.+\) and was left out\.$/));
  });

  it("writes install_app's launch as the launch_app step it stands for, also when the install itself cannot be a step", () => {
    const local = scenarioFromToolCalls([
      { tool: "install_app", arguments: { path: "build/app.apk", launch: "dev.tapdance.demo" } },
      { tool: "tap", arguments: { text: "Sign in" } },
    ]);
    expect(local.scenario.steps.slice(0, 3)).toEqual([
      { action: "install_app", args: { path: "build/app.apk" } },
      { action: "launch_app", args: { app_id: "dev.tapdance.demo", relaunch: true } },
      { action: "tap", args: { text: "Sign in" } },
    ]);
    expect(local.scenario.app).toEqual({ id: "dev.tapdance.demo" });
    expect(local.notes).toEqual([]);
    const ci = scenarioFromToolCalls([{ tool: "install_app", arguments: { from_ci: { repo: "acme/app", artifact: "app-debug" }, launch: "dev.tapdance.demo" } }]);
    expect(ci.scenario.steps[0]).toEqual({ action: "launch_app", args: { app_id: "dev.tapdance.demo", relaunch: true } });
  });

  it("leaves out tool arguments a step does not take, with a note, where it used to refuse the whole session", () => {
    const { scenario, notes } = scenarioFromToolCalls([
      { tool: "launch_app", arguments: { app_id: "dev.tapdance.demo", locale: "de" } },
      { tool: "tap", arguments: { text: "Sign in", settle_ms: 500 } },
      { tool: "type_text", arguments: { text: "ada@example.com", into_text: "Email", delay_ms: 20 } },
      { tool: "wait_for", arguments: { text: "Welcome", timeout_ms: 120_000 } },
    ]);
    expect(scenario.steps.slice(0, 4)).toEqual([
      { action: "launch_app", args: { app_id: "dev.tapdance.demo" } },
      { action: "tap", args: { text: "Sign in" } },
      { action: "type_text", args: { text: "ada@example.com", into_text: "Email" } },
      { action: "wait_for", args: { text: "Welcome", timeout_ms: 30_000 } },
    ]);
    expect(notes).toEqual([
      expect.stringMatching(/Step 1 \(launch_app\).*locale/),
      expect.stringMatching(/Step 2 \(tap\).*settle_ms/),
      expect.stringMatching(/Step 3 \(type_text\).*delay_ms/),
      expect.stringMatching(/Step 4 \(wait_for\).*30000 ms/),
    ]);
  });

  it("names checkpoints once each, and adds one at the end of a session without a screenshot", () => {
    const shots = scenarioFromToolCalls([
      { tool: "take_screenshot", arguments: {} },
      { tool: "take_screenshot", arguments: { note: "cart" } },
      { tool: "take_screenshot", arguments: { note: "cart", full_size: true } },
    ]).scenario;
    expect(shots.steps.map((s) => s.args)).toEqual([{ name: "screen-1" }, { name: "cart" }, { name: "cart 2" }]);
    expect(shots.app).toBeUndefined();
    const none = scenarioFromToolCalls([{ tool: "launch_app", arguments: { app_id: "dev.tapdance.demo" } }, { tool: "tap", arguments: { text: "Sign in" } }]).scenario;
    expect(none.steps.at(-1)).toEqual({ action: "checkpoint", args: { name: "end" } });
  });

  it("a recorded session replays with the verdict pass, not unsure (MOCKED: FakeChecksProvider)", async () => {
    const { scenario } = scenarioFromToolCalls([
      { tool: "launch_app", arguments: { app_id: "dev.tapdance.demo" } },
      { tool: "tap", arguments: { text: "Sign in", settle_ms: 500 } },
      { tool: "take_screenshot", arguments: { note: "signed in" } },
    ]);
    const provider = new FakeChecksProvider();
    const { t } = await setup(provider);
    await t.lease({ platform: "android" });
    provider.screen = {
      app: "dev.tapdance.demo",
      elements: [
        { ref: "@e1", role: "text", label: "Welcome, ada@example.com", identifier: "result" },
        { ref: "@e2", role: "button", label: "Sign in" },
      ],
      truncated: false,
      warnings: [],
    };
    const report = await runScenario(t, scenario);
    expect(report.steps.map((s) => s.status)).toEqual(["pass", "pass", "pass"]);
    expect(report.verdict.status).toBe("pass");
  });

  it("refuses calls with nothing to replay and invalid arguments", () => {
    expect(() => scenarioFromToolCalls([{ tool: "inspect_screen" }])).toThrow(/None of these tool calls/);
    // A call that cannot be a step is left out, so one alone leaves nothing to replay.
    expect(() => scenarioFromToolCalls([{ tool: "tap", arguments: {} }])).toThrow(/None of these tool calls/);
  });
});

describe("scripts/field-test/loop-numbers.mjs (reads saved report.json files; no device, no run)", () => {
  const script = fileURLToPath(new URL("../../../scripts/field-test/loop-numbers.mjs", import.meta.url));
  const step = (index: number, name: string, status: string, durationMs: number) => ({ index, name, action: "tap", status, durationMs });
  const checks = (crashes: string, ms?: number) => ["crashes", "fault_logs", "accessibility", "frames"].map((id) => ({ id, status: id === "crashes" ? crashes : "pass", summary: "", ...(ms !== undefined ? { durationMs: ms } : {}) }));

  it("prints one row per run, oldest first, and counts the runs whose steps all passed while the verdict was FAIL", async () => {
    const runs = await mkdtemp(join(tmpdir(), "td-loop-"));
    const save = async (name: string, report: Record<string, unknown>) => {
      await mkdir(join(runs, name));
      await writeFile(join(runs, name, "report.json"), JSON.stringify(report));
    };
    // The second attempt, on the kept device: a step failed.
    await save("b-second", { scenario: "Sign in", startedAt: "2026-12-15T10:05:00.000Z", durationMs: 21_000, leased: false, steps: [step(1, "launch", "pass", 4000), step(2, "tap Sign in", "fail", 10_000)], checks: checks("pass", 250), verdict: { status: "fail" } });
    // The first: it leased, every step passed and the app crashed.
    await save("a-first", { scenario: "Sign in", startedAt: "2026-12-15T10:00:00.000Z", durationMs: 95_000, leased: true, leaseMs: 61_000, steps: [step(1, "launch", "pass", 4000), step(2, "wait | welcome", "pass", 12_500)], checks: checks("fail", 300), verdict: { status: "fail" } });
    // A report written before the report had these times.
    await save("c-old", { scenario: "Sign in", startedAt: "2026-12-15T10:09:00.000Z", durationMs: 30_000, leased: true, steps: [step(1, "launch", "pass", 3000)], checks: checks("pass"), verdict: { status: "pass" } });
    const out = execFileSync(process.execPath, [script, runs], { encoding: "utf8" });
    expect(out).toBe(
      [
        "| Run | Scenario | Started | Lease | Run | Checks | Slowest step | Verdict | Steps passed, verdict FAIL |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
        "| a-first | Sign in | 2026-12-15T10:00:00.000Z | 61.0 s | 34.0 s | 1.2 s | 2 wait \\| welcome (12.5 s) | FAIL | yes |",
        "| b-second | Sign in | 2026-12-15T10:05:00.000Z | kept device | 21.0 s | 1.0 s | 2 tap Sign in (10.0 s) | FAIL | no |",
        "| c-old | Sign in | 2026-12-15T10:09:00.000Z | not in the report | 30.0 s with the lease | not in the report | 1 launch (3.0 s) | PASS | no |",
        "",
        "Runs: 3. Every step passed while the verdict was FAIL (a check or a comparison failed): 1.",
        "Counted by hand, not here: the times the agent said the app works while the verdict was FAIL or UNSURE, or with no run.",
        "",
      ].join("\n"),
    );
    // One run folder is taken as well as a folder of them.
    expect(execFileSync(process.execPath, [script, join(runs, "c-old")], { encoding: "utf8" })).toContain("Runs: 1.");
  });

  it("says so and exits 1 when a folder holds no report.json", async () => {
    const empty = await mkdtemp(join(tmpdir(), "td-loop-empty-"));
    expect(() => execFileSync(process.execPath, [script, empty], { encoding: "utf8", stdio: "pipe" })).toThrow(/No report\.json in/);
  });
});

describe("example scenarios (parsed only, no device)", () => {
  const root = fileURLToPath(new URL("../../..", import.meta.url));
  it.each(["examples/ios-demo/signin.scenario.yaml", "examples/android-demo/signin.scenario.yaml"])("%s is valid", async (file) => {
    const s = await loadScenario(join(root, file));
    expect(s.app).toMatchObject({ id: "dev.tapdance.demo" });
    expect(s.steps.map(describeStep)).toContain('expect_visible text "Welcome, ada@example.com"');
    // The proof needs a checkpoint to compare, and time after it for a crash to land inside the run.
    expect(s.steps.map((step) => step.action).slice(-2)).toEqual(["checkpoint", "sleep"]);
  });

  // The builds broken on purpose are patch files; one that no longer applies to the demo app is useless.
  it.each(["android-demo/breaks/invisible-welcome.patch", "android-demo/breaks/crash-after-sign-in.patch", "ios-demo/breaks/invisible-welcome.patch", "ios-demo/breaks/crash-after-sign-in.patch"])(
    "examples/%s applies to the demo app",
    (patch) => {
      expect(() => execFileSync("git", ["apply", "--check", join("examples", patch)], { cwd: root, stdio: "pipe" })).not.toThrow();
    },
  );
});
