import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { describe, expect, it, vi } from "vitest";
import { ERROR_CODES, Tapdance, type DeviceOperation, type DeviceOperationResult, type LeaseHandle } from "@tapdance/sdk";
import { FakeProvider } from "../../sdk/src/testing.js";
import { Output } from "./output.js";

/** Still not a device: FakeProvider with device-level operations that keep the text size they were given. */
class SettingsProvider extends FakeProvider {
  textSize = "large";
  /** The setting change with this number fails (each run makes two). */
  refuseAt?: number;
  /** The device refuses to clear an app's own language (Android). */
  refuseClear = false;
  private changes = 0;
  /** What the host offers, and a model it has no room for: its lease is refused. */
  catalog = [{ platform: "android" as const, models: ["Pixel 8", "Medium Tablet", "Small Phone"], osVersions: ["31", "35"], defaultOsVersion: "35" }];
  noRoomFor?: string;
  async inventory() {
    return { ...(await super.inventory()), catalog: this.catalog };
  }
  async lease(...args: Parameters<FakeProvider["lease"]>) {
    if (args[1].device !== undefined && args[1].device === this.noRoomFor) {
      const { TapdanceError } = await import("@tapdance/sdk");
      throw new TapdanceError("NO_CAPACITY", `The host has no room for ${args[1].device}`, { hint: "Try again later.", retryable: false });
    }
    return super.lease(...args);
  }
  async device(_handle: LeaseHandle, operation: DeviceOperation): Promise<DeviceOperationResult> {
    this.calls.push({ method: "device", args: [operation] });
    if (operation.kind === "app-locale" && operation.locale === undefined && this.refuseClear) {
      const { TapdanceError } = await import("@tapdance/sdk");
      throw new TapdanceError("DEVICE_ERROR", "clear the app's locale failed");
    }
    if (operation.kind !== "setting") return { ok: true, message: "done" };
    if (operation.change.value === undefined && operation.change.name === "language") return { ok: true, message: "The device language is en-US", data: { language: "en-US" } };
    if (operation.change.value === undefined) return { ok: true, message: `Text size is ${this.textSize}` };
    if (++this.changes === this.refuseAt) {
      // The command's modules are loaded anew for each test (vi.resetModules), so the error has to be of their copy of the class.
      const { TapdanceError } = await import("@tapdance/sdk");
      throw new TapdanceError("DEVICE_ERROR", `${operation.change.name} ${operation.change.value} was refused`, { hint: "Try again." });
    }
    if (operation.change.name === "text-size") this.textSize = operation.change.value;
    return { ok: true, message: "done" };
  }
}

/** Runs `tapdance matrix <args>` in this process, with the CLI's `run` wrapper replaced so the command's action gets this test's session. */
async function matrix(t: Tapdance, json: boolean, args: string[]): Promise<{ stdout: string; stderr: string; exitCode: typeof process.exitCode }> {
  vi.resetModules();
  vi.doMock("./context.js", async (original) => ({
    ...(await original<typeof import("./context.js")>()),
    run: async (_opts: unknown, body: (session: Tapdance, out: Output) => Promise<void>) => body(t, new Output(json, false)),
    // --keep-lease starts a background process that renews the lease; a test starts none.
    spawnKeepalive: () => undefined,
  }));
  const printed: string[] = [];
  const progress: string[] = [];
  const stdout = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => (printed.push(String(chunk)), true));
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => (progress.push(String(chunk)), true));
  const exitBefore = process.exitCode;
  try {
    const { registerMatrixCommand } = await import("./commands-run.js");
    const program = new Command();
    registerMatrixCommand(program, () => ({}));
    await program.parseAsync(["node", "tapdance", "matrix", ...args]);
    return { stdout: printed.join(""), stderr: progress.join(""), exitCode: process.exitCode };
  } finally {
    process.exitCode = exitBefore;
    stdout.mockRestore();
    stderr.mockRestore();
    vi.doUnmock("./context.js");
  }
}

async function setup(steps: unknown[]) {
  const home = await mkdtemp(join(tmpdir(), "td-matrix-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-matrix-proj-"));
  const provider = new SettingsProvider();
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "matrix-cli", source: "test" }, provider });
  const file = join(cwd, "x.scenario.json");
  await writeFile(file, JSON.stringify({ name: "x", device: { platform: "android" }, app: { id: "dev.tapdance.demo" }, steps }));
  return { t, provider, cwd, file };
}

// MOCKED: a FakeProvider subclass, and the CLI's `run` wrapper replaced. No device.
describe("tapdance matrix (MOCKED provider)", () => {
  it("runs the four variants with the long lease wait, writes the matrix to --out and prints where it is", async () => {
    const { t, provider, cwd, file } = await setup([{ checkpoint: { name: "home" } }]);
    const lease = vi.spyOn(t, "lease");
    const out = join(cwd, "matrix");
    const r = await matrix(t, false, [file, "--out", out]);
    expect(lease.mock.calls[0]![0]).toMatchObject({ platform: "android", machineWaitSeconds: 600 });
    expect(r.stderr).toContain('Running "x" as a screen matrix (4 variants)');
    for (const name of ["light-default", "light-largest", "dark-default", "dark-largest"]) expect(r.stdout).toContain(name);
    expect(r.stdout).toMatch(/PASS.* x /);
    expect(r.stdout).toContain(`matrix: ${join(out, "matrix.html")}`);
    expect(r.stdout).toContain(`sheet: ${join(out, "matrix.png")}`);
    expect(r.stdout).toContain("text size large (read), appearance light (assumed)");
    for (const f of ["matrix.json", "matrix.png", "matrix.html", "light-default/report.json"]) expect(existsSync(join(out, f)), f).toBe(true);
    expect(r.exitCode).toBe(process.exitCode);
    // The device the first run leased went back.
    expect(provider.calls.filter((c) => c.method === "release")).toHaveLength(1);
    await t.close();
  });

  it("exits 12 when a variant fails, and --json prints the matrix as JSON; --keep-lease keeps the device", async () => {
    const { t, provider, cwd, file } = await setup([{ tap: { text: "Sign in" } }]);
    // Only the first run's tap fails.
    provider.failNext("tap", new Error("No element matches"));
    const out = join(cwd, "matrix");
    const r = await matrix(t, true, [file, "--out", out, "--keep-lease"]);
    expect(r.exitCode).toBe(ERROR_CODES.SCENARIO_FAILED);
    expect(ERROR_CODES.SCENARIO_FAILED).toBe(12);
    const json = JSON.parse(r.stdout) as { status: string; variants: Array<{ name: string; status: string }>; released: boolean };
    expect(json).toMatchObject({ status: "fail", released: false, reportPath: join(out, "matrix.json") });
    expect(json.variants.map((v) => v.status)).toEqual(["fail", "pass", "pass", "pass"]);
    expect(JSON.parse(readFileSync(join(out, "matrix.json"), "utf8"))).toMatchObject({ status: "fail" });
    expect(provider.calls.filter((c) => c.method === "release")).toHaveLength(0);
    await t.close();
  });

  it("--variants runs the named variants in that order and says what else was put back; a name that is no variant is a usage error", async () => {
    const { t, cwd, file } = await setup([{ checkpoint: { name: "home" } }]);
    const out = join(cwd, "matrix");
    const r = await matrix(t, false, [file, "--out", out, "--variants", "light-default, landscape, reduced-motion"]);
    expect(r.stderr).toContain('Running "x" as a screen matrix (3 variants)');
    expect(r.stdout).toContain("landscape PASS");
    expect(r.stdout).not.toContain("dark-default");
    // This provider answers neither the orientation nor the animations, so portrait and on are assumed.
    expect(r.stdout).toContain("text size large (read), appearance light (assumed), orientation portrait (assumed), animations on (assumed)");
    expect((JSON.parse(readFileSync(join(out, "matrix.json"), "utf8")) as { variants: Array<{ name: string }> }).variants.map((v) => v.name)).toEqual(["light-default", "landscape", "reduced-motion"]);
    await expect(matrix(t, false, [file, "--variants", "sideways"])).rejects.toMatchObject({ code: "USAGE" });
    await t.close();
  });

  it("--variants with a language variant says the app's own language was cleared (Android), and the help names the two", async () => {
    const { t, cwd, file } = await setup([{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }, { checkpoint: { name: "home" } }]);
    const r = await matrix(t, false, [file, "--out", join(cwd, "matrix"), "--variants", "right-to-left,long-words"]);
    expect(r.stdout).toContain("long-words PASS");
    expect(r.stdout).toContain("appearance light (assumed), the app's own language cleared");
    const { registerMatrixCommand } = await import("./commands-run.js");
    const program = new Command();
    registerMatrixCommand(program, () => ({}));
    let help = "";
    program.commands[0]!.configureOutput({ writeOut: (text) => (help += text) }).outputHelp();
    for (const word of ["right-to-left", "long-words", "Arabic", "German", "relaunch: true", "app.id", "Android 13"]) expect(help, word).toContain(word);
    await t.close();
  });

  it("--variants with high-contrast says what high contrast was put back to, and the help names the variant", async () => {
    const { t, cwd, file } = await setup([{ checkpoint: { name: "home" } }]);
    const out = join(cwd, "matrix");
    const r = await matrix(t, false, [file, "--out", out, "--variants", "light-default,high-contrast"]);
    expect(r.stdout).toContain("high-contrast PASS");
    // This provider does not answer whether high contrast is on, so off is assumed.
    expect(r.stdout).toContain("text size large (read), appearance light (assumed), high contrast off (assumed)");
    expect((JSON.parse(readFileSync(join(out, "matrix.json"), "utf8")) as { restored: unknown }).restored).toMatchObject({ highContrast: { value: "off", source: "assumed", done: true } });
    const { registerMatrixCommand } = await import("./commands-run.js");
    const program = new Command();
    registerMatrixCommand(program, () => ({}));
    let help = "";
    program.commands[0]!.configureOutput({ writeOut: (text) => (help += text) }).outputHelp();
    for (const word of ["high-contrast", "high contrast text", "Increase Contrast", "shows the same screen"]) expect(help, word).toContain(word);
    // reduced-motion runs on both platforms: animations off is Reduce Motion on an iOS simulator.
    expect(help).toContain("Reduce Motion");
    expect(help).not.toContain("Android only: animations off");
    await t.close();
  });

  it("says when the app's own language could not be cleared (Android), and names the language put back on iOS", async () => {
    const steps = [{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }, { checkpoint: { name: "home" } }];
    const android = await setup(steps);
    android.provider.refuseClear = true;
    const out = join(android.cwd, "matrix");
    const r = await matrix(android.t, false, [android.file, "--out", out, "--variants", "right-to-left"]);
    // The refused clear is said, and is no failure of the matrix.
    expect(r.stdout).toContain("appearance light (assumed), the app's own language not cleared: the device refused");
    expect(r.stdout).toContain("right-to-left PASS");
    expect((JSON.parse(readFileSync(join(out, "matrix.json"), "utf8")) as { restored: unknown }).restored).toMatchObject({ language: { value: "system", source: "assumed", done: false } });
    expect(readFileSync(join(out, "matrix.html"), "utf8")).toContain("The app's own language could not be cleared.");
    await android.t.close();

    const ios = await setup(steps);
    const file = join(ios.cwd, "ios.scenario.json");
    await writeFile(file, JSON.stringify({ name: "x", device: { platform: "ios" }, app: { id: "dev.tapdance.demo" }, steps }));
    const i = await matrix(ios.t, false, [file, "--variants", "light-default,long-words"]);
    expect(i.stdout).toContain("text size large (read), appearance light (assumed), language en-US (read)");
    await ios.t.close();
  });

  it("--variants with a device of its own names that device on the variant's line; one that cannot be leased prints the reason and exits 12", async () => {
    const { t, provider, cwd, file } = await setup([{ checkpoint: { name: "home" } }]);
    provider.noRoomFor = "Small Phone";
    const out = join(cwd, "matrix");
    const r = await matrix(t, false, [file, "--out", out, "--variants", "tablet,light-default,small-screen"]);
    expect(r.stdout).toMatch(/light-default PASS .*light-default\/proof\.html/);
    expect(r.stdout).toMatch(/tablet PASS on Medium Tablet \(android 35\) .*tablet\/proof\.html/);
    expect(r.stdout).toContain("small-screen FAIL on Small Phone NO_CAPACITY The host has no room for Small Phone Try again later.");
    expect(r.stdout).not.toContain(join(out, "small-screen", "proof.html"));
    expect(r.exitCode).toBe(ERROR_CODES.SCENARIO_FAILED);
    // The device and the put-back lines stay the scenario's device's.
    expect(r.stdout).toContain("device: Pixel 8 (android 35)");
    expect(r.stdout).toContain("text size large (read), appearance light (assumed)");
    const json = JSON.parse(readFileSync(join(out, "matrix.json"), "utf8")) as { variants: Array<{ name: string; device?: unknown; error?: unknown }> };
    expect(json.variants.map((v) => [v.name, v.device])).toEqual([
      ["light-default", undefined],
      ["tablet", { model: "Medium Tablet", osVersion: "35", leased: true, released: true }],
      ["small-screen", { model: "Small Phone", leased: false, released: false }],
    ]);
    // Both devices that were leased went back.
    expect(provider.calls.filter((c) => c.method === "release")).toHaveLength(2);
    expect(provider.active.size).toBe(0);
    await t.close();
  });

  it("a matrix that stops on the scenario's device names the variants on another device as not run", async () => {
    const { t, provider, file } = await setup([{ checkpoint: { name: "home" } }]);
    // The third change is the second run's first.
    provider.refuseAt = 3;
    const r = await matrix(t, false, [file, "--variants", "light-default,dark-default,tablet,small-screen"]);
    expect(r.exitCode).toBe(ERROR_CODES.SCENARIO_FAILED);
    expect(r.stdout).toContain("stopped at dark-default: DEVICE_ERROR appearance dark was refused");
    expect(r.stdout).toContain("not run: tablet, small-screen");
    expect(provider.calls.filter((c) => c.method === "lease")).toHaveLength(1);
    await t.close();
  });

  it("an other device whose settings were not put back, or that was not released, is said on its variant's line", async () => {
    const { t, provider, file } = await setup([{ checkpoint: { name: "home" } }]);
    // The seventh change is the tablet's text size put back; the host does not answer the tablet's release, the second of the matrix.
    provider.refuseAt = 7;
    const release = provider.release.bind(provider);
    let releases = 0;
    provider.release = async (...args) => (++releases === 2 ? { released: false, unreachable: true } : release(...args));
    const r = await matrix(t, false, [file, "--variants", "light-default,tablet,small-screen"]);
    expect(r.stdout).toMatch(/tablet PASS on Medium Tablet \(android 35\), not released, its settings not put back .*tablet\/proof\.html/);
    expect(r.stdout).toMatch(/small-screen FAIL on Small Phone LEASE_ALREADY_HELD This session still holds Medium Tablet, so the device of the variant small-screen was not leased Release it with `tapdance device release` and run the matrix again\./);
    expect(r.exitCode).toBe(ERROR_CODES.SCENARIO_FAILED);
    await t.release();
    await t.close();
  });

  it("--keep-lease with a variant on a device of its own is a usage error before a device is leased, and the help names the three", async () => {
    const { t, provider, file } = await setup([{ checkpoint: { name: "home" } }]);
    await expect(matrix(t, false, [file, "--variants", "light-default,oldest-os", "--keep-lease"])).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("oldest-os") });
    expect(provider.calls).toEqual([]);
    const { registerMatrixCommand } = await import("./commands-run.js");
    const program = new Command();
    registerMatrixCommand(program, () => ({}));
    let help = "";
    program.commands[0]!.configureOutput({ writeOut: (text) => (help += text) }).outputHelp();
    for (const word of ["small-screen", "tablet", "oldest-os", "tapdance devices", "--keep-lease", "one more lease", "not compared"]) expect(help, word).toContain(word);
    await t.close();
  });

  it("a matrix that stops in a later variant prints where and why, and exits 12", async () => {
    const { t, provider, cwd, file } = await setup([{ checkpoint: { name: "home" } }]);
    // The fifth change is the third run's first.
    provider.refuseAt = 5;
    const out = join(cwd, "matrix");
    const r = await matrix(t, false, [file, "--out", out]);
    expect(r.exitCode).toBe(ERROR_CODES.SCENARIO_FAILED);
    expect(r.stdout).toContain("stopped at dark-default: DEVICE_ERROR appearance dark was refused");
    expect(r.stdout).toContain("fix: Try again.");
    expect(r.stdout).toMatch(/FAIL.* x .*0 failed, 0 unsure, 2 passed/);
    // The variant after it has no line of its own: it is named as not run.
    expect(r.stdout).toContain("not run: dark-largest");
    expect(r.stdout).not.toMatch(/dark-largest (PASS|FAIL|UNSURE)/);
    expect(JSON.parse(readFileSync(join(out, "matrix.json"), "utf8"))).toMatchObject({ status: "fail", error: { variant: "dark-default" } });
    await t.close();
  });
});
