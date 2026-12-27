// Every test here runs against a FakeProvider subclass (an in-memory stand-in, not a device): it keeps
// the settings it was given and answers with a screen and a screenshot that depend on them.
import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Tapdance, TapdanceError, runMatrix, runScenario, validateScenario, type DeviceOperation, type DeviceOperationResult, type LeaseHandle, type ScreenInspection, type UiElement } from "./index.js";
import { encodePng, pngSize } from "./image.js";
import { clipFlags } from "./matrix.js";
import { FakeProvider } from "./testing.js";

const LARGEST = "extra-extra-extra-large";
const GROW = "Its height did not grow at the largest text size: it may be cut off, or it does not follow the text size.";

/** A screen of one full-size container with these elements inside it. */
function screenOf(...inside: Array<Omit<UiElement, "ref" | "depth">>): ScreenInspection {
  return {
    app: "dev.tapdance.demo",
    viewport: { width: 1080, height: 2400 },
    elements: [{ ref: "@e1", role: "other", rect: { x: 0, y: 0, width: 1080, height: 2400 }, depth: 0 }, ...inside.map((e, i) => ({ ref: `@e${i + 2}`, depth: 1, ...e }))],
    truncated: false,
    warnings: [],
  };
}

const text = (label: string, height: number, more: Partial<UiElement> = {}): Omit<UiElement, "ref" | "depth"> => ({ role: "text", label, rect: { x: 40, y: 200, width: 1000, height }, ...more });

/** Still not a device: it keeps appearance and text size, and its screen and screenshot follow them. */
class FakeMatrixProvider extends FakeProvider {
  appearance = "light";
  textSize = "large";
  orientation = "portrait";
  /** The emulator's animator scale, as its shell prints it. */
  animatorScale = "1.0";
  /** An app locked to portrait: the turn to landscape is refused, as the provider refuses it, and the screen keeps its shape. */
  lockedToPortrait = false;
  /** An app locked to landscape: the turn to portrait is refused the same way, and the screen is wide. */
  lockedToLandscape = false;
  /** Android drops a landscape lock when the Home Screen shows, as it does while an app is started again. */
  homeDropsLandscape = false;
  /** A read of a setting fails, as when the backend cannot answer. */
  unreadable = false;
  /** The iOS simulator's language, and on Android the one app's own language (none: it follows the device's). */
  language = "en-US";
  appLanguage: string | undefined;
  /** High contrast text on Android, Increase Contrast on the iOS simulator. */
  highContrast = "off";
  /** A simulator with no Increase Contrast: the read is refused, as the provider refuses it. */
  noContrast = false;
  /** What the lease says of the OS: on Android the API level. */
  osVersion = "35";
  /** The setting change with this number fails (1 is the first change of the matrix; each run makes two). */
  refuseAt?: number;
  private changes = 0;
  /** The welcome text grows with the text size unless a test says otherwise. */
  screenFor: (textSize: string, appearance: string) => ScreenInspection = (size) => screenOf(text("Welcome, ada@example.com", size === "large" ? 63 : 85, { identifier: "result" }), { role: "button", label: "Sign in", rect: { x: 40, y: 400, width: 300, height: 126 } });

  async lease(...args: Parameters<FakeProvider["lease"]>) {
    return { ...(await super.lease(...args)), osVersion: this.osVersion };
  }
  async device(_handle: LeaseHandle, operation: DeviceOperation): Promise<DeviceOperationResult> {
    this.calls.push({ method: "device", args: [operation] });
    if (operation.kind === "app-locale") this.appLanguage = operation.locale;
    if (operation.kind === "shell") {
      const stdout = operation.command.includes("animator_duration_scale") ? `${this.animatorScale}\n` : `Night mode: ${this.appearance === "dark" ? "yes" : "no"}\n`;
      return { ok: true, message: "exit 0", data: { exitCode: 0, stdout, stderr: "" } };
    }
    if (operation.kind !== "setting") return { ok: true, message: "done" };
    const { name, value } = operation.change;
    if (value === undefined) {
      if (this.unreadable) throw new TapdanceError("DEVICE_ERROR", "The setting could not be read");
      if (name === "orientation") return { ok: true, message: `The screen is ${this.orientation}`, data: { orientation: this.orientation } };
      if (name === "language") return { ok: true, message: `The device language is ${this.language}`, data: { language: this.language } };
      if (name === "high-contrast" && this.noContrast) throw new TapdanceError("NOT_SUPPORTED", "This simulator has no Increase Contrast");
      if (name === "high-contrast") return { ok: true, message: `High contrast text is ${this.highContrast}`, data: { highContrast: this.highContrast } };
      return { ok: true, message: `Text size is ${this.textSize}`, data: { result: { setting: "text-size", category: this.textSize, platformValue: "1.0" } } };
    }
    if (++this.changes === this.refuseAt) throw new TapdanceError("DEVICE_ERROR", `${name} ${value} was refused`);
    if (name === "orientation" && value === "landscape" && this.lockedToPortrait) {
      throw new TapdanceError("DEVICE_ERROR", "The screen did not turn to landscape-left: dev.tapdance.demo stays portrait", { details: { reason: "app-keeps-orientation" } });
    }
    if (name === "orientation" && value === "portrait" && this.lockedToLandscape) {
      throw new TapdanceError("DEVICE_ERROR", "The screen did not turn to portrait: dev.tapdance.demo stays landscape", { details: { reason: "app-keeps-orientation" } });
    }
    if (name === "appearance") this.appearance = value;
    if (name === "text-size") this.textSize = value;
    if (name === "orientation") this.orientation = value;
    if (name === "animations") this.animatorScale = value === "off" ? "0.0" : "1.0";
    if (name === "language") this.language = value;
    if (name === "high-contrast") this.highContrast = value;
    return { ok: true, message: `${name} → ${value}` };
  }
  async launchApp(...args: Parameters<FakeProvider["launchApp"]>) {
    if (this.homeDropsLandscape) this.orientation = "portrait";
    return super.launchApp(...args);
  }
  async inspect(handle: LeaseHandle) {
    const screen = this.screenFor(this.textSize, this.appearance);
    this.screen = this.lockedToLandscape || (this.orientation === "landscape" && !this.lockedToPortrait) ? { ...screen, viewport: { width: 2400, height: 1080 } } : screen;
    return super.inspect(handle);
  }
  /** 100 by 200 pixels, white in light and near black in dark. */
  async screenshot(handle: LeaseHandle, outPath: string) {
    const r = await super.screenshot(handle, outPath);
    await writeFile(outPath, encodePng({ width: 100, height: 200, data: new Uint8Array(100 * 200 * 4).fill(this.appearance === "dark" ? 20 : 255).map((v, i) => (i % 4 === 3 ? 255 : v)) }));
    return r;
  }
  async logs() {
    return { source: "fake", lines: [] as string[], truncated: false };
  }
}

async function setup(provider = new FakeMatrixProvider()) {
  const home = await mkdtemp(join(tmpdir(), "td-mx-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-mx-proj-"));
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "matrix-test", source: "test" }, provider });
  return { t, provider, cwd };
}

const SCENARIO = validateScenario({
  name: "Sign in",
  device: { platform: "android", device: "Pixel 8" },
  app: { id: "dev.tapdance.demo" },
  steps: [{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }, { tap: { text: "Sign in" } }, { checkpoint: { name: "signed in" } }],
});

/** The setting changes, the changes of the app's own language, and the installs and app starts of each run, in the order the provider saw them. */
function trace(provider: FakeProvider): string[] {
  return provider.calls.flatMap((c) => {
    if (c.method === "launchApp") return ["launch"];
    if (c.method === "installApp") return ["install"];
    const op = c.args[0] as DeviceOperation | undefined;
    if (c.method === "device" && op?.kind === "app-locale") return [`app-language=${op.locale ?? "none"}`];
    if (c.method !== "device" || op?.kind !== "setting") return [];
    return [`${op.change.name}=${op.change.value ?? "?"}`];
  });
}

describe("runScenario's beforeSteps hook (FakeProvider)", () => {
  it("is called once, after the lease and before the first step, and says whether this run leased the device", async () => {
    const { t, provider } = await setup();
    const seen: Array<{ leased: boolean; held: boolean; steps: number }> = [];
    const beforeSteps = async (info: { leased: boolean }) => void seen.push({ leased: info.leased, held: (await t.current()) !== undefined, steps: provider.calls.filter((c) => c.method === "launchApp").length });
    await runScenario(t, SCENARIO, { keepLease: true, beforeSteps });
    await runScenario(t, SCENARIO, { beforeSteps });
    expect(seen).toEqual([{ leased: true, held: true, steps: 0 }, { leased: false, held: true, steps: 1 }]);
    await t.release();
  });
});

describe("runScenario's afterStep hook (FakeProvider)", () => {
  it("is called after each step that passed, with the step; what it throws fails that step and the rest is skipped", async () => {
    const { t } = await setup();
    const seen: string[] = [];
    const ok = await runScenario(t, SCENARIO, { keepLease: true, afterStep: async (step) => void seen.push(step.action) });
    expect(ok.status).toBe("pass");
    expect(seen).toEqual(["launch_app", "tap", "checkpoint"]);

    const failed = await runScenario(t, SCENARIO, {
      afterStep: async (step) => {
        if (step.action === "launch_app") throw new TapdanceError("DEVICE_ERROR", "refused after the launch");
      },
    });
    expect(failed.steps.map((s) => s.status)).toEqual(["fail", "skipped", "skipped"]);
    expect(failed.steps[0]?.error).toMatchObject({ code: "DEVICE_ERROR", message: "refused after the launch" });
  });
});

describe("runMatrix (FakeProvider subclass, not a device)", () => {
  it("runs the scenario four times in the stated order, each with its settings set before its first step", async () => {
    const { t, provider, cwd } = await setup();
    const out = join(cwd, "matrix");
    const seen: string[] = [];
    const m = await runMatrix(t, SCENARIO, { artifactsDir: out, onVariant: (v) => seen.push(v.name) });
    expect(m.variants.map((v) => [v.name, v.appearance, v.textSize])).toEqual([
      ["light-default", "light", "large"],
      ["light-largest", "light", LARGEST],
      ["dark-default", "dark", "large"],
      ["dark-largest", "dark", LARGEST],
    ]);
    expect(seen).toEqual(["light-default", "light-largest", "dark-default", "dark-largest"]);
    expect(trace(provider)).toEqual([
      "text-size=?",
      "appearance=light", "text-size=large", "launch",
      "appearance=light", `text-size=${LARGEST}`, "launch",
      "appearance=dark", "text-size=large", "launch",
      "appearance=dark", `text-size=${LARGEST}`, "launch",
      "text-size=large", "appearance=light",
    ]);
    // The only thing asked of the emulator's shell is the appearance: orientation, animations and language are not read,
    // and the trace above holds every setting and every change of the app's own language: there is none.
    expect(provider.calls.flatMap((c) => ((c.args[0] as DeviceOperation | undefined)?.kind === "shell" ? [(c.args[0] as { command: string }).command] : []))).toEqual(["cmd uimode night"]);
    // Each variant is a normal run folder under the matrix folder, with the matrix's own last screen and full tree.
    for (const v of m.variants) {
      expect(v.runDir).toBe(join(out, v.name));
      expect(existsSync(join(v.runDir, "report.json"))).toBe(true);
      expect(existsSync(join(v.runDir, "proof.html"))).toBe(true);
      expect(v.screenshot).toBe(join(v.runDir, "matrix-screen.png"));
      expect(v.tree).toBe(join(v.runDir, "matrix-tree.json"));
      // The full tree: the unlabelled container a checkpoint's compact tree leaves out is there.
      expect((JSON.parse(readFileSync(v.tree!, "utf8")) as ScreenInspection).elements[0]).toMatchObject({ role: "other", depth: 0 });
    }
    expect(m).toMatchObject({ scenario: "Sign in", status: "pass", flags: [], device: { platform: "android", model: "Pixel 8" } });
  });

  it("leases the device once and releases it once; keeps it with keepLease; leaves a lease the session already held", async () => {
    const leases = (p: FakeProvider) => p.calls.filter((c) => c.method === "lease").length;
    const releases = (p: FakeProvider) => p.calls.filter((c) => c.method === "release").length;

    const own = await setup();
    expect(await runMatrix(own.t, SCENARIO)).toMatchObject({ leased: true, released: true });
    expect([leases(own.provider), releases(own.provider)]).toEqual([1, 1]);
    expect(await own.t.current()).toBeUndefined();

    const kept = await setup();
    expect(await runMatrix(kept.t, SCENARIO, { keepLease: true })).toMatchObject({ leased: true, released: false });
    expect([leases(kept.provider), releases(kept.provider)]).toEqual([1, 0]);
    expect(await kept.t.current()).toBeDefined();

    const held = await setup();
    await held.t.lease({ platform: "android" });
    expect(await runMatrix(held.t, SCENARIO)).toMatchObject({ leased: false, released: false });
    expect([leases(held.provider), releases(held.provider)]).toEqual([1, 0]);
    expect(await held.t.current()).toBeDefined();
  });

  it("puts the settings back to what was read, also when a variant fails", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    // The last variant leaves dark and the largest size, so both values below have to be put back.
    provider.textSize = "small";
    provider.appearance = "light";
    // The second run's tap fails: that variant is a FAIL, the other three still run.
    let taps = 0;
    const tap = provider.tap.bind(provider);
    provider.tap = async (...args) => {
      if (++taps === 2) throw new TapdanceError("ELEMENT_NOT_FOUND", 'No element matches text "Sign in"');
      return tap(...args);
    };
    const m = await runMatrix(t, SCENARIO);
    expect(m.variants.map((v) => v.status)).toEqual(["pass", "fail", "pass", "pass"]);
    expect(m.status).toBe("fail");
    expect([provider.textSize, provider.appearance]).toEqual(["small", "light"]);
    expect(m.restored).toEqual({ textSize: { value: "small", source: "read", done: true }, appearance: { value: "light", source: "read", done: true } });
  });

  it("a run that throws in a later variant stops the matrix there: the files are written from the finished variants, with an error", async () => {
    const { t, provider, cwd } = await setup();
    provider.textSize = "extra-large";
    provider.appearance = "dark";
    // The fifth change is the third run's first: its appearance (dark) is refused, with the device left in light.
    provider.refuseAt = 5;
    const out = join(cwd, "matrix");
    const m = await runMatrix(t, SCENARIO, { artifactsDir: out });
    expect(m.status).toBe("fail");
    expect(m.error).toEqual({ code: "DEVICE_ERROR", message: "appearance dark was refused", variant: "dark-default" });
    expect(m.variants.map((v) => [v.name, v.status])).toEqual([["light-default", "pass"], ["light-largest", "pass"]]);
    // Put back from light and the largest size to what the device had, and the device given back.
    expect([provider.textSize, provider.appearance]).toEqual(["extra-large", "dark"]);
    expect(m.restored).toEqual({ textSize: { value: "extra-large", source: "read", done: true }, appearance: { value: "dark", source: "read", done: true } });
    expect(provider.calls.filter((c) => c.method === "release")).toHaveLength(1);
    expect(await t.current()).toBeUndefined();
    // The three files hold the two finished variants: one row on the sheet, two pictures on the page.
    const json = JSON.parse(readFileSync(join(out, "matrix.json"), "utf8")) as typeof m;
    expect(json).toEqual(JSON.parse(JSON.stringify(m)));
    expect(json.variants).toHaveLength(2);
    expect(pngSize(readFileSync(m.sheetPath))).toEqual({ width: 16 + 2 * (100 + 16), height: 16 + 200 + 16 });
    const html = readFileSync(m.pagePath, "utf8");
    expect(html.match(/src="data:image\/png;base64,/g)).toHaveLength(2);
    expect(html).toContain("Stopped at variant dark-default");
    expect(html).toContain("appearance dark was refused");
  });

  it("a run that throws in the first variant throws, after the settings are put back; its device is released, or kept with keepLease", async () => {
    for (const keepLease of [false, true]) {
      const { t, provider, cwd } = await setup();
      provider.textSize = "extra-large";
      provider.appearance = "dark";
      // The second change is the first run's text size, after its appearance (light) was set.
      provider.refuseAt = 2;
      const out = join(cwd, "matrix");
      await expect(runMatrix(t, SCENARIO, { artifactsDir: out, keepLease })).rejects.toThrow(/text-size large was refused/);
      expect([provider.textSize, provider.appearance]).toEqual(["extra-large", "dark"]);
      expect(existsSync(join(out, "matrix.json"))).toBe(false);
      expect(provider.calls.filter((c) => c.method === "release")).toHaveLength(keepLease ? 0 : 1);
      expect((await t.current()) !== undefined).toBe(keepLease);
    }
  });

  it("a run that throws in the second or the fourth variant leaves a sheet and a page with one and with three screens", async () => {
    for (const [refuseAt, finished, variant, size] of [
      [3, 1, "light-largest", { width: 16 + 100 + 16, height: 16 + 200 + 16 }],
      [7, 3, "dark-largest", { width: 16 + 2 * (100 + 16), height: 16 + 2 * (200 + 16) }],
    ] as const) {
      const { t, provider } = await setup();
      provider.refuseAt = refuseAt;
      const m = await runMatrix(t, SCENARIO);
      expect(m).toMatchObject({ status: "fail", error: { code: "DEVICE_ERROR", variant } });
      expect(m.variants).toHaveLength(finished);
      expect(pngSize(readFileSync(m.sheetPath))).toEqual(size);
      expect(readFileSync(m.pagePath, "utf8").match(/src="data:image\/png;base64,/g)).toHaveLength(finished);
    }
  });

  /** The lease ends under the second run's tap: that run fails, and the third run leases another device. */
  const loseDeviceAtSecondTap = (provider: FakeMatrixProvider): void => {
    let taps = 0;
    const tap = provider.tap.bind(provider);
    provider.tap = async (...args) => {
      if (++taps === 2) provider.active.clear();
      return tap(...args);
    };
  };
  const settingChanges = (provider: FakeProvider): number => provider.calls.filter((c) => c.method === "device" && (c.args[0] as DeviceOperation).kind === "setting" && (c.args[0] as { change: { value?: string } }).change.value !== undefined).length;

  it("a device that is lost stops the matrix at the next variant, before anything is done on the device leased in its place", async () => {
    const { t, provider } = await setup();
    loseDeviceAtSecondTap(provider);
    const m = await runMatrix(t, SCENARIO);
    expect(m.variants.map((v) => [v.name, v.status])).toEqual([["light-default", "pass"], ["light-largest", "fail"]]);
    expect(m).toMatchObject({ status: "fail", device: { leaseId: "lease-1" }, leased: true, released: true, error: { code: "LEASE_LOST", variant: "dark-default" } });
    expect(m.error!.message).toMatch(/lease-2.*lease-1/);
    expect(provider.calls.filter((c) => c.method === "lease")).toHaveLength(2);
    // Two runs set two settings each. Nothing was set on the second device: not by the third run, and not by the put-back.
    expect(settingChanges(provider)).toBe(4);
    expect(provider.calls.filter((c) => c.method === "launchApp")).toHaveLength(2);
    expect(m.restored).toEqual({ textSize: { value: "large", source: "read", done: false }, appearance: { value: "light", source: "read", done: false } });
    // The device the third run leased went back.
    expect(provider.active.size).toBe(0);
    expect(await t.current()).toBeUndefined();
    for (const f of [m.reportPath, m.sheetPath, m.pagePath]) expect(existsSync(f), f).toBe(true);
  });

  it("a matrix on a device the session held does not say it leased it when a later run leased another in its place, and gives that one back", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    loseDeviceAtSecondTap(provider);
    const m = await runMatrix(t, SCENARIO);
    expect(m).toMatchObject({ status: "fail", device: { leaseId: "lease-1" }, leased: false, released: true, error: { code: "LEASE_LOST", variant: "dark-default" } });
    expect(settingChanges(provider)).toBe(4);
    expect(provider.active.size).toBe(0);
    expect(await t.current()).toBeUndefined();
  });

  it("is unsure when no variant failed and one is unsure", async () => {
    const { t } = await setup();
    // No checkpoint: every run's accessibility check cannot decide, so every verdict is unsure.
    const m = await runMatrix(t, validateScenario({ name: "Sign in", device: { platform: "android" }, app: { id: "dev.tapdance.demo" }, steps: [{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }] }));
    expect(m.variants.map((v) => [v.status, v.verdictStatus])).toEqual(Array.from({ length: 4 }, () => ["pass", "unsure"]));
    expect(m.status).toBe("unsure");
    expect(m).not.toHaveProperty("error");
  });

  it("says the text size was assumed when it cannot be read, and the appearance where it cannot be read (iOS)", async () => {
    const unread = await setup();
    unread.provider.unreadable = true;
    unread.provider.textSize = "small";
    const m = await runMatrix(unread.t, SCENARIO);
    expect(m.restored.textSize).toEqual({ value: "large", source: "assumed", done: true });
    expect(unread.provider.textSize).toBe("large");

    const ios = await setup();
    const i = await runMatrix(ios.t, validateScenario({ name: "Sign in", device: { platform: "ios" }, app: { id: "dev.tapdance.demo" }, steps: [{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }] }));
    expect(i.restored).toEqual({ textSize: { value: "large", source: "read", done: true }, appearance: { value: "light", source: "assumed", done: true } });
    expect(ios.provider.calls.some((c) => (c.args[0] as DeviceOperation | undefined)?.kind === "shell")).toBe(false);
  });

  it("flags a text that does not grow once for both appearances, and the flag does not change the status", async () => {
    const { t, provider, cwd } = await setup();
    provider.screenFor = () => screenOf(text("Welcome, <ada@example.com>", 63, { identifier: "result" }), { role: "button", label: "Sign in", rect: { x: 40, y: 400, width: 300, height: 126 } });
    const out = join(cwd, "matrix");
    const m = await runMatrix(t, SCENARIO, { artifactsDir: out });
    expect(m.status).toBe("pass");
    expect(m.flags).toEqual([{ label: "Welcome, <ada@example.com>", identifier: "result", reason: GROW, variants: ["light-largest", "dark-largest"] }]);

    // matrix.json names the four variants, the flags, what was put back and the three files.
    expect([m.reportPath, m.sheetPath, m.pagePath]).toEqual([join(out, "matrix.json"), join(out, "matrix.png"), join(out, "matrix.html")]);
    const json = JSON.parse(readFileSync(m.reportPath, "utf8")) as typeof m;
    expect(json).toEqual(JSON.parse(JSON.stringify(m)));
    expect(json.variants.map((v) => [v.name, v.status, v.verdictStatus, v.runDir])).toEqual(["light-default", "light-largest", "dark-default", "dark-largest"].map((n) => [n, "pass", "pass", join(out, n)]));
    expect(json.flags).toHaveLength(1);

    // matrix.png: a 2 by 2 sheet of the 100 by 200 screenshots with 16 pixels around and between them.
    expect(pngSize(readFileSync(m.sheetPath))).toEqual({ width: 16 + 2 * (100 + 16), height: 16 + 2 * (200 + 16) });

    // matrix.html: one file, nothing from a network, every string from the run escaped.
    const html = readFileSync(m.pagePath, "utf8");
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain("Welcome, &lt;ada@example.com&gt;");
    expect(html).not.toContain("<ada@example.com>");
    expect(html.match(/src="data:image\/png;base64,/g)).toHaveLength(4);
    for (const v of m.variants) expect(html).toContain(`href="${v.name}/proof.html"`);
    expect(html).toContain(GROW);

    // The three files are artifacts of the session, as a run's proof.html is.
    const paths = (await t.listArtifacts()).map((a) => a.path);
    for (const p of [m.reportPath, m.sheetPath, m.pagePath]) expect(paths).toContain(p);
  });

  it("runs only the variants asked for, in the order given; a setting only some of them change is read first, set for every run and put back", async () => {
    const { t, provider, cwd } = await setup();
    const out = join(cwd, "matrix");
    const m = await runMatrix(t, SCENARIO, { artifactsDir: out, variants: ["light-default", "landscape", "reduced-motion"] });
    expect(m.variants.map((v) => [v.name, v.appearance, v.textSize, v.orientation, v.animations])).toEqual([
      ["light-default", "light", "large", undefined, undefined],
      ["landscape", "light", "large", "landscape", undefined],
      ["reduced-motion", "light", "large", undefined, "off"],
    ]);
    // The variants that do not change orientation or animations run with what the device had.
    expect(trace(provider)).toEqual([
      "text-size=?", "orientation=?",
      "appearance=light", "text-size=large", "orientation=portrait", "animations=on", "launch",
      "appearance=light", "text-size=large", "animations=on", "launch", "orientation=landscape",
      "appearance=light", "text-size=large", "orientation=portrait", "animations=off", "launch",
      "text-size=large", "appearance=light", "orientation=portrait", "animations=on",
    ]);
    expect(m.restored).toEqual({
      textSize: { value: "large", source: "read", done: true },
      appearance: { value: "light", source: "read", done: true },
      orientation: { value: "portrait", source: "read", done: true },
      animations: { value: "on", source: "read", done: true },
    });
    expect(m.status).toBe("pass");
    // The landscape screen turned, so no variant has a note.
    expect(m.variants.map((v) => v.note)).toEqual([undefined, undefined, undefined]);
    // Three screens, two to a row; the page names each variant and what was put back.
    expect(pngSize(readFileSync(m.sheetPath))).toEqual({ width: 16 + 2 * (100 + 16), height: 16 + 2 * (200 + 16) });
    const html = readFileSync(m.pagePath, "utf8");
    expect(html.match(/src="data:image\/png;base64,/g)).toHaveLength(3);
    for (const v of m.variants) expect(html).toContain(`href="${v.name}/proof.html"`);
    expect(html).toContain("Light, default text size, landscape");
    expect(html).toContain("Light, default text size, animations off");
    expect(html).toContain("Orientation put back to <code>portrait</code>");
    expect(html).toContain("Animations put back to <code>on</code>");
    expect(html).not.toContain("dark-default");
  });

  it("puts orientation and animations back to what the device had, and assumes portrait and on when they cannot be read", async () => {
    const had = await setup();
    had.provider.animatorScale = "0";
    const m = await runMatrix(had.t, SCENARIO, { variants: ["dark-largest", "reduced-motion"] });
    // The device already ran without animations: both runs do, and it is left that way.
    expect(trace(had.provider).filter((c) => c.startsWith("animations"))).toEqual(["animations=off", "animations=off", "animations=off"]);
    expect(m.restored.animations).toEqual({ value: "off", source: "read", done: true });
    expect(m.restored.orientation).toBeUndefined();
    expect(trace(had.provider).some((c) => c.startsWith("orientation"))).toBe(false);

    const unread = await setup();
    unread.provider.unreadable = true;
    unread.provider.animatorScale = "null";
    const u = await runMatrix(unread.t, SCENARIO, { variants: ["landscape", "reduced-motion"] });
    expect(u.restored.orientation).toEqual({ value: "portrait", source: "assumed", done: true });
    expect(u.restored.animations).toEqual({ value: "on", source: "assumed", done: true });
    expect(unread.provider.orientation).toBe("portrait");
    expect(unread.provider.animatorScale).toBe("1.0");
  });

  it("puts orientation and animations back when a named variant cannot start, in a later run and in the first, and not on another device", async () => {
    // The seventh change is one the second run makes before its first step.
    const later = await setup();
    later.provider.refuseAt = 7;
    const m = await runMatrix(later.t, SCENARIO, { variants: ["reduced-motion", "landscape", "light-default"] });
    expect(m).toMatchObject({ status: "fail", error: { code: "DEVICE_ERROR", variant: "landscape" } });
    expect(m.variants.map((v) => v.name)).toEqual(["reduced-motion"]);
    expect(m.restored).toMatchObject({ orientation: { value: "portrait", source: "read", done: true }, animations: { value: "on", source: "read", done: true } });
    expect([later.provider.orientation, later.provider.animatorScale]).toEqual(["portrait", "1.0"]);

    // The turn after the second run's app start is refused, and not as an app that keeps its orientation: that step fails, and the matrix goes on.
    const turn = await setup();
    turn.provider.refuseAt = 8;
    const n = await runMatrix(turn.t, SCENARIO, { variants: ["reduced-motion", "landscape", "light-default"] });
    expect(n.error).toBeUndefined();
    expect(n.variants.map((v) => [v.name, v.status])).toEqual([["reduced-motion", "pass"], ["landscape", "fail"], ["light-default", "pass"]]);
    const failed = JSON.parse(readFileSync(join(n.variants[1]!.runDir, "report.json"), "utf8")) as { steps: Array<{ action: string; status: string; error?: { code: string; message: string } }> };
    expect(failed.steps.find((step) => step.status === "fail")).toMatchObject({ action: "launch_app", error: { code: "DEVICE_ERROR", message: "orientation landscape was refused" } });
    expect(turn.provider.orientation).toBe("portrait");

    // A change before the first run's first step is refused: the command fails, and what was changed before it is put back.
    const first = await setup();
    first.provider.refuseAt = 3;
    await expect(runMatrix(first.t, SCENARIO, { variants: ["landscape", "reduced-motion"] })).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    expect(trace(first.provider).slice(-4)).toEqual(["text-size=large", "appearance=light", "orientation=portrait", "animations=on"]);

    // The device is lost under the second run: nothing is put back on the one leased in its place.
    const lost = await setup();
    loseDeviceAtSecondTap(lost.provider);
    const l = await runMatrix(lost.t, SCENARIO, { variants: ["light-default", "landscape", "reduced-motion"] });
    expect(l).toMatchObject({ status: "fail", error: { code: "LEASE_LOST", variant: "reduced-motion" } });
    expect(l.restored).toMatchObject({ orientation: { value: "portrait", done: false }, animations: { value: "on", done: false } });
  });

  it("refuses a name that is no variant, a name given twice and an empty list, before a device is leased", async () => {
    const { t, provider } = await setup();
    for (const variants of [["light-default", "sideways"], ["landscape", "landscape"], []]) {
      await expect(runMatrix(t, SCENARIO, { variants })).rejects.toMatchObject({ code: "USAGE" });
    }
    await expect(runMatrix(t, SCENARIO, { variants: ["sideways"] })).rejects.toThrow(/light-default, light-largest, dark-default, dark-largest, landscape, reduced-motion, right-to-left, long-words, high-contrast$/);
    expect(provider.calls.some((c) => c.method === "lease")).toBe(false);
  });

  it("refuses reduced-motion on iOS, which has no switch for it, before a device is leased or a setting is changed", async () => {
    const ios = validateScenario({ name: "Sign in", device: { platform: "ios" }, app: { id: "dev.tapdance.demo" }, steps: [{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }] });
    const fresh = await setup();
    await expect(runMatrix(fresh.t, ios, { variants: ["light-default", "reduced-motion"] })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    expect(fresh.provider.calls.some((c) => c.method === "lease")).toBe(false);

    // The same on an iOS device the session already holds, whatever the scenario says.
    const held = await setup();
    await held.t.lease({ platform: "ios" });
    await expect(runMatrix(held.t, validateScenario({ name: "Sign in", steps: [{ tap: { text: "Sign in" } }] }), { variants: ["reduced-motion"] })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    expect(trace(held.provider)).toEqual([]);
    // Landscape runs there.
    const m = await runMatrix(held.t, ios, { variants: ["landscape"] });
    expect(m.variants.map((v) => v.name)).toEqual(["landscape"]);
    await held.t.release();
  });

  const IOS = validateScenario({ name: "Sign in", device: { platform: "ios" }, app: { id: "dev.tapdance.demo" }, steps: [{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }] });

  it("right-to-left and long-words on iOS: the device's language is read first, set before each run's first step and put back", async () => {
    const { t, provider, cwd } = await setup();
    const m = await runMatrix(t, IOS, { artifactsDir: join(cwd, "matrix"), variants: ["light-default", "right-to-left", "long-words"] });
    expect(m.variants.map((v) => [v.name, v.appearance, v.textSize, v.language])).toEqual([
      ["light-default", "light", "large", undefined],
      ["right-to-left", "light", "large", "ar"],
      ["long-words", "light", "large", "de"],
    ]);
    // The variant that names no language runs with the one the device had. The app's own language is an Android thing.
    expect(trace(provider)).toEqual([
      "text-size=?", "language=?",
      "appearance=light", "text-size=large", "language=en-US", "launch",
      "appearance=light", "text-size=large", "language=ar", "launch",
      "appearance=light", "text-size=large", "language=de", "launch",
      "text-size=large", "appearance=light", "language=en-US",
    ]);
    expect(m.restored.language).toEqual({ value: "en-US", source: "read", done: true });
    expect(provider.language).toBe("en-US");
    expect(m.status).toBe("unsure");
    const html = readFileSync(m.pagePath, "utf8");
    expect(html).toContain("Light, default text size, Arabic");
    expect(html).toContain("Light, default text size, German");
    expect(html).toContain("Language put back to <code>en-US</code>");

    // A language that cannot be read is assumed to be English, and a run that throws before its first step still gets it put back.
    const unread = await setup();
    unread.provider.unreadable = true;
    unread.provider.language = "fr";
    const u = await runMatrix(unread.t, IOS, { variants: ["long-words"] });
    expect(u.restored.language).toEqual({ value: "en", source: "assumed", done: true });
    expect(unread.provider.language).toBe("en");

    const first = await setup();
    first.provider.refuseAt = 3;
    await expect(runMatrix(first.t, IOS, { variants: ["right-to-left", "light-default"] })).rejects.toThrow(/language ar was refused/);
    expect(trace(first.provider).slice(-3)).toEqual(["text-size=large", "appearance=light", "language=en-US"]);
  });

  it("puts the device's language back on iOS when a later variant cannot start, and when one fails", async () => {
    // Each run makes three changes: the sixth is the second run's language, refused with the device left in Arabic.
    const later = await setup();
    later.provider.refuseAt = 6;
    const m = await runMatrix(later.t, IOS, { variants: ["right-to-left", "long-words", "light-default"] });
    expect(m).toMatchObject({ status: "fail", error: { code: "DEVICE_ERROR", message: "language de was refused", variant: "long-words" } });
    expect(m.variants.map((v) => v.name)).toEqual(["right-to-left"]);
    expect(m.restored.language).toEqual({ value: "en-US", source: "read", done: true });
    expect(later.provider.language).toBe("en-US");

    // The second run's tap fails: that variant is a FAIL, the third still runs in its language, and the language is put back.
    const failed = await setup();
    let taps = 0;
    const tap = failed.provider.tap.bind(failed.provider);
    failed.provider.tap = async (...args) => {
      if (++taps === 2) throw new TapdanceError("ELEMENT_NOT_FOUND", 'No element matches text "Sign in"');
      return tap(...args);
    };
    const f = await runMatrix(failed.t, { ...IOS, steps: SCENARIO.steps }, { variants: ["light-default", "right-to-left", "long-words"] });
    expect(f.variants.map((v) => [v.name, v.status])).toEqual([["light-default", "pass"], ["right-to-left", "fail"], ["long-words", "pass"]]);
    expect(trace(failed.provider).filter((c) => c.startsWith("language="))).toEqual(["language=?", "language=en-US", "language=ar", "language=de", "language=en-US"]);
    expect(f.restored.language).toEqual({ value: "en-US", source: "read", done: true });
  });

  it("landscape beside a language variant: on Android the app's language follows each install and the turn follows each app start", async () => {
    const { t, provider } = await setup();
    const m = await runMatrix(t, { ...SCENARIO, app: { id: "dev.tapdance.demo", path: "demo.apk" } }, { variants: ["landscape", "right-to-left"] });
    expect(trace(provider)).toEqual([
      "text-size=?", "orientation=?",
      "appearance=light", "text-size=large", "install", "app-language=none", "launch", "orientation=landscape",
      "appearance=light", "text-size=large", "orientation=portrait", "install", "app-language=ar", "launch",
      "text-size=large", "appearance=light", "orientation=portrait", "app-language=none",
    ]);
    expect(m.variants.map((v) => [v.name, v.orientation, v.language, v.status, v.note])).toEqual([["landscape", "landscape", undefined, "pass", undefined], ["right-to-left", undefined, "ar", "pass", undefined]]);
    expect(m.restored).toMatchObject({ orientation: { value: "portrait", done: true }, language: { value: "system", done: true } });
  });

  it("right-to-left and long-words on Android: the app's own language is set before each run's first step and cleared at the end", async () => {
    const { t, provider, cwd } = await setup();
    const m = await runMatrix(t, SCENARIO, { artifactsDir: join(cwd, "matrix"), variants: ["right-to-left", "light-default", "long-words"] });
    expect(m.variants.map((v) => [v.name, v.language, v.status])).toEqual([["right-to-left", "ar", "pass"], ["light-default", undefined, "pass"], ["long-words", "de", "pass"]]);
    // The variant that names no language runs with the app's own language cleared. The device's language is never read or set.
    expect(trace(provider)).toEqual([
      "text-size=?",
      "appearance=light", "text-size=large", "app-language=ar", "launch",
      "appearance=light", "text-size=large", "app-language=none", "launch",
      "appearance=light", "text-size=large", "app-language=de", "launch",
      "text-size=large", "appearance=light", "app-language=none",
    ]);
    const changes = provider.calls.flatMap((c) => ((c.args[0] as DeviceOperation | undefined)?.kind === "app-locale" ? [c.args[0]] : []));
    expect(changes[0]).toEqual({ kind: "app-locale", appId: "dev.tapdance.demo", locale: "ar" });
    expect(changes.at(-1)).toEqual({ kind: "app-locale", appId: "dev.tapdance.demo" });
    expect(m.restored.language).toEqual({ value: "system", source: "assumed", done: true });
    expect(provider.appLanguage).toBeUndefined();
    expect(readFileSync(m.pagePath, "utf8")).toContain("The app's own language was cleared: the app follows the device's language again.");

    // The device is lost under the second run: nothing is cleared on the one leased in its place.
    const lost = await setup();
    loseDeviceAtSecondTap(lost.provider);
    const l = await runMatrix(lost.t, SCENARIO, { variants: ["right-to-left", "long-words", "light-default"] });
    expect(l).toMatchObject({ status: "fail", error: { code: "LEASE_LOST", variant: "light-default" } });
    expect(l.restored.language).toEqual({ value: "system", source: "assumed", done: false });
    expect(trace(lost.provider).at(-2)).toBe("app-language=de");
  });

  it("on Android a scenario that installs its app gets the app's language after each install, not before the first step", async () => {
    const { t, provider } = await setup();
    await runMatrix(t, { ...SCENARIO, app: { id: "dev.tapdance.demo", path: "demo.apk" } }, { variants: ["long-words", "light-default"] });
    expect(trace(provider)).toEqual([
      "text-size=?",
      "appearance=light", "text-size=large", "install", "app-language=de", "launch",
      "appearance=light", "text-size=large", "install", "app-language=none", "launch",
      "text-size=large", "appearance=light", "app-language=none",
    ]);
    // An install_app step of the scenario's own counts the same way.
    const step = await setup();
    await runMatrix(step.t, { ...SCENARIO, steps: [...validateScenario({ name: "Install", steps: [{ install_app: { path: "demo.apk" } }] }).steps, ...SCENARIO.steps] }, { variants: ["right-to-left"] });
    expect(trace(step.provider).slice(1, 6)).toEqual(["appearance=light", "text-size=large", "install", "app-language=ar", "launch"]);
    // On iOS the language is the device's: it is set before the first step, install or not.
    const ios = await setup();
    await runMatrix(ios.t, { ...IOS, app: { id: "dev.tapdance.demo", path: "Demo.app" } }, { variants: ["right-to-left"] });
    expect(trace(ios.provider).slice(2, 7)).toEqual(["appearance=light", "text-size=large", "language=ar", "install", "launch"]);
  });

  it("refuses a language variant before a device is leased: a scenario that does not start its app again, and on Android one with no app.id", async () => {
    const { t, provider } = await setup();
    const noRelaunch = validateScenario({ name: "Sign in", device: { platform: "android" }, app: { id: "dev.tapdance.demo" }, steps: [{ launch_app: { app_id: "dev.tapdance.demo" } }, { tap: { text: "Sign in" } }] });
    await expect(runMatrix(t, noRelaunch, { variants: ["light-default", "long-words"] })).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/long-words/), hint: expect.stringMatching(/relaunch: true/) });
    await expect(runMatrix(t, { ...IOS, steps: noRelaunch.steps }, { variants: ["right-to-left"] })).rejects.toMatchObject({ code: "USAGE" });
    const noId = { name: "Sign in", device: { platform: "android" as const }, steps: SCENARIO.steps };
    await expect(runMatrix(t, noId, { variants: ["right-to-left"] })).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/right-to-left.*app\.id/) });
    // On Android the language goes to app.id: a scenario whose fresh app start is of another app is refused too.
    const other = validateScenario({ name: "Sign in", device: { platform: "android" }, app: { id: "dev.tapdance.demo" }, steps: [{ launch_app: { app_id: "dev.tapdance.other", relaunch: true } }] });
    await expect(runMatrix(t, other, { variants: ["right-to-left"] })).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/right-to-left.*dev\.tapdance\.demo/) });
    expect(provider.calls).toEqual([]);
    // On iOS that scenario runs: the language is the device's.
    const otherIos = await setup();
    expect((await runMatrix(otherIos.t, { ...other, device: { platform: "ios" } }, { variants: ["right-to-left"] })).variants.map((v) => v.status)).toEqual(["pass"]);

    // On iOS the language is the device's, so the scenario needs no app.id. The same scenario on a held Android device is refused, with nothing changed on it.
    const ios = await setup();
    const open = { name: "Sign in", steps: SCENARIO.steps };
    await ios.t.lease({ platform: "ios" });
    expect((await runMatrix(ios.t, open, { variants: ["right-to-left"] })).restored.language).toMatchObject({ value: "en-US", done: true });
    const held = await setup();
    await held.t.lease({ platform: "android" });
    await expect(runMatrix(held.t, open, { variants: ["right-to-left"] })).rejects.toMatchObject({ code: "USAGE" });
    expect(trace(held.provider)).toEqual([]);
  });

  it("refuses a language variant on Android below 13 (API 33) before a setting is read or changed, and gives back a device it leased", async () => {
    const fresh = await setup();
    fresh.provider.osVersion = "32";
    await expect(runMatrix(fresh.t, SCENARIO, { variants: ["light-default", "right-to-left"] })).rejects.toMatchObject({ code: "NOT_SUPPORTED", message: expect.stringMatching(/right-to-left.*API 32/) });
    expect(fresh.provider.calls.map((c) => c.method).filter((method) => method !== "status")).toEqual(["lease", "release"]);
    expect(await fresh.t.current()).toBeUndefined();

    // A device the session held is left as it was, and kept.
    const held = await setup();
    held.provider.osVersion = "32";
    await held.t.lease({ platform: "android" });
    await expect(runMatrix(held.t, SCENARIO, { variants: ["long-words"] })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    expect(trace(held.provider)).toEqual([]);
    expect(await held.t.current()).toBeDefined();
    // The other variants run there.
    expect((await runMatrix(held.t, SCENARIO, { variants: ["light-default"] })).status).toBe("pass");

    // API 33 runs, and so does a lease that does not say its version: there the device itself answers.
    for (const osVersion of ["33", "unknown"]) {
      const ok = await setup();
      ok.provider.osVersion = osVersion;
      expect((await runMatrix(ok.t, SCENARIO, { variants: ["right-to-left"] })).variants.map((v) => v.status)).toEqual(["pass"]);
    }
  });

  it("high-contrast: the setting is read first, switched on for that variant's run only, and put back", async () => {
    const { t, provider, cwd } = await setup();
    const m = await runMatrix(t, SCENARIO, { artifactsDir: join(cwd, "matrix"), variants: ["light-default", "high-contrast", "dark-default"] });
    expect(m.variants.map((v) => [v.name, v.appearance, v.textSize, v.highContrast, v.status])).toEqual([
      ["light-default", "light", "large", undefined, "pass"],
      ["high-contrast", "light", "large", "on", "pass"],
      ["dark-default", "dark", "large", undefined, "pass"],
    ]);
    // The variants that do not name it run with what the device had.
    expect(trace(provider)).toEqual([
      "text-size=?", "high-contrast=?",
      "appearance=light", "text-size=large", "high-contrast=off", "launch",
      "appearance=light", "text-size=large", "high-contrast=on", "launch",
      "appearance=dark", "text-size=large", "high-contrast=off", "launch",
      "text-size=large", "appearance=light", "high-contrast=off",
    ]);
    expect(m.restored).toEqual({
      textSize: { value: "large", source: "read", done: true },
      appearance: { value: "light", source: "read", done: true },
      highContrast: { value: "off", source: "read", done: true },
    });
    const html = readFileSync(m.pagePath, "utf8");
    expect(html).toContain("Light, default text size, high contrast");
    expect(html).toContain("High contrast put back to <code>off</code>");

    // The same on an iOS simulator, where it is Increase Contrast.
    const ios = await setup();
    const i = await runMatrix(ios.t, IOS, { variants: ["high-contrast"] });
    expect(trace(ios.provider)).toEqual(["text-size=?", "high-contrast=?", "appearance=light", "text-size=large", "high-contrast=on", "launch", "text-size=large", "appearance=light", "high-contrast=off"]);
    expect(i.restored.highContrast).toEqual({ value: "off", source: "read", done: true });
  });

  it("leaves high contrast on when the device had it on, and assumes off when it cannot be read", async () => {
    const had = await setup();
    had.provider.highContrast = "on";
    const m = await runMatrix(had.t, SCENARIO, { variants: ["light-default", "high-contrast"] });
    expect(trace(had.provider).filter((c) => c.startsWith("high-contrast"))).toEqual(["high-contrast=?", "high-contrast=on", "high-contrast=on", "high-contrast=on"]);
    expect(m.restored.highContrast).toEqual({ value: "on", source: "read", done: true });

    const unread = await setup();
    unread.provider.unreadable = true;
    const u = await runMatrix(unread.t, SCENARIO, { variants: ["high-contrast"] });
    expect(u.restored.highContrast).toEqual({ value: "off", source: "assumed", done: true });
    expect(unread.provider.highContrast).toBe("off");
  });

  it("puts high contrast back when a later variant cannot start, when one fails, when the first cannot start, and not on another device", async () => {
    // Each run makes three changes: the fifth is the second run's text size, refused with high contrast still on.
    const later = await setup();
    later.provider.refuseAt = 5;
    const m = await runMatrix(later.t, SCENARIO, { variants: ["high-contrast", "light-default"] });
    expect(m).toMatchObject({ status: "fail", error: { code: "DEVICE_ERROR", variant: "light-default" } });
    expect(m.variants.map((v) => v.name)).toEqual(["high-contrast"]);
    expect(m.restored.highContrast).toEqual({ value: "off", source: "read", done: true });
    expect(later.provider.highContrast).toBe("off");

    // The first run's tap fails: that variant is a FAIL, the second still runs, and the setting is put back.
    const failed = await setup();
    let taps = 0;
    const tap = failed.provider.tap.bind(failed.provider);
    failed.provider.tap = async (...args) => {
      if (++taps === 1) throw new TapdanceError("ELEMENT_NOT_FOUND", 'No element matches text "Sign in"');
      return tap(...args);
    };
    const f = await runMatrix(failed.t, SCENARIO, { variants: ["high-contrast", "light-default"] });
    expect(f.variants.map((v) => [v.name, v.status])).toEqual([["high-contrast", "fail"], ["light-default", "pass"]]);
    expect(f.restored.highContrast).toEqual({ value: "off", source: "read", done: true });
    expect(failed.provider.highContrast).toBe("off");

    // The device refuses the switch itself, before the first run's first step: the command fails, and what was changed before it is put back.
    const first = await setup();
    first.provider.refuseAt = 3;
    await expect(runMatrix(first.t, SCENARIO, { variants: ["high-contrast", "light-default"] })).rejects.toMatchObject({ code: "DEVICE_ERROR", message: "high-contrast on was refused" });
    expect(trace(first.provider).slice(-3)).toEqual(["text-size=large", "appearance=light", "high-contrast=off"]);

    // The device is lost under the second run: nothing is put back on the one leased in its place.
    const lost = await setup();
    loseDeviceAtSecondTap(lost.provider);
    const l = await runMatrix(lost.t, SCENARIO, { variants: ["light-default", "high-contrast", "dark-default"] });
    expect(l).toMatchObject({ status: "fail", error: { code: "LEASE_LOST", variant: "dark-default" } });
    expect(l.restored.highContrast).toEqual({ value: "off", source: "read", done: false });
    // Two runs set three settings each, and nothing after them.
    expect(settingChanges(lost.provider)).toBe(6);
  });

  it("refuses high-contrast on a device that has no such setting before a setting is changed or put back, and gives back a device it leased", async () => {
    const fresh = await setup();
    fresh.provider.noContrast = true;
    // The device is dark: a put-back of the appearance, which is not read on iOS, would turn it light.
    fresh.provider.appearance = "dark";
    await expect(runMatrix(fresh.t, IOS, { variants: ["light-default", "high-contrast"] })).rejects.toMatchObject({ code: "NOT_SUPPORTED", message: expect.stringMatching(/high-contrast/) });
    expect(trace(fresh.provider)).toEqual(["text-size=?", "high-contrast=?"]);
    expect(fresh.provider.appearance).toBe("dark");
    expect(await fresh.t.current()).toBeUndefined();

    // The other variants run there.
    const other = await setup();
    other.provider.noContrast = true;
    expect((await runMatrix(other.t, IOS, { variants: ["light-default"] })).variants.map((v) => v.name)).toEqual(["light-default"]);
  });

  it("turns to landscape after the app is started, so a lock that Android drops at the Home Screen does not cost the variant its shape", async () => {
    const { t, provider } = await setup();
    provider.homeDropsLandscape = true;
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "landscape"] });
    expect(m.variants.map((v) => v.note)).toEqual([undefined, undefined]);
    expect(trace(provider).slice(2, 9)).toEqual(["appearance=light", "text-size=large", "orientation=portrait", "launch", "appearance=light", "text-size=large", "launch"]);
    expect(trace(provider)[9]).toBe("orientation=landscape");

    // A scenario with no launch_app step is turned before its first step.
    const open = await setup();
    await runMatrix(open.t, validateScenario({ ...SCENARIO, steps: [{ tap: { text: "Sign in" } }] }), { variants: ["landscape"] });
    expect(trace(open.provider).slice(2, 5)).toEqual(["appearance=light", "text-size=large", "orientation=landscape"]);

    // A variant that runs with the landscape the device had is turned after the launch too.
    const had = await setup();
    had.provider.orientation = "landscape";
    had.provider.homeDropsLandscape = true;
    await runMatrix(had.t, SCENARIO, { variants: ["reduced-motion", "landscape"] });
    expect(trace(had.provider).slice(2, 7)).toEqual(["appearance=light", "text-size=large", "animations=off", "launch", "orientation=landscape"]);
    expect(had.provider.orientation).toBe("landscape");
  });

  it("notes a landscape variant whose app is locked to portrait, on the variant and on the page; the refused turn does not stop the matrix or change the status", async () => {
    const { t, provider, cwd } = await setup();
    provider.lockedToPortrait = true;
    const m = await runMatrix(t, SCENARIO, { artifactsDir: join(cwd, "matrix"), variants: ["light-default", "landscape"] });
    expect(m.status).toBe("pass");
    expect(m.error).toBeUndefined();
    expect(m.variants.map((v) => v.note)).toEqual([undefined, "The last screen is portrait: the app did not turn."]);
    expect(readFileSync(m.pagePath, "utf8")).toContain("The last screen is portrait: the app did not turn.");
  });

  it("notes a variant whose app is locked to landscape and stays wide; the refused turn to portrait does not stop the matrix", async () => {
    const { t, provider } = await setup();
    provider.lockedToLandscape = true;
    const m = await runMatrix(t, SCENARIO, { variants: ["landscape", "light-default"] });
    expect(m.status).toBe("pass");
    expect(m.error).toBeUndefined();
    expect(m.variants.map((v) => v.note)).toEqual([undefined, "The last screen is landscape: the app did not turn."]);
  });

  it("leaves a cell of the sheet empty when a screenshot cannot be read", async () => {
    const { t, provider, cwd } = await setup();
    const shot = provider.screenshot.bind(provider);
    provider.screenshot = async (handle, outPath) => {
      const r = await shot(handle, outPath);
      if (provider.appearance === "dark" && provider.textSize === LARGEST && outPath.endsWith("matrix-screen.png")) await writeFile(outPath, "not a png, only bytes that are long enough to be looked at");
      return r;
    };
    const m = await runMatrix(t, SCENARIO, { artifactsDir: join(cwd, "matrix") });
    expect(pngSize(readFileSync(m.sheetPath))).toEqual({ width: 16 + 2 * (100 + 16), height: 16 + 2 * (200 + 16) });
    expect(readFileSync(m.pagePath, "utf8").match(/src="data:image\/png;base64,/g)).toHaveLength(3);
  });
});

describe("clipFlags (pure: UI trees in, flags out)", () => {
  const variants = (at: (textSize: string, appearance: string) => ScreenInspection | undefined) =>
    (["light", "dark"] as const).flatMap((appearance) => ([["default", "large"], ["largest", LARGEST]] as const).map(([size, textSize]) => ({ name: `${appearance}-${size}`, appearance, textSize, screen: at(textSize, appearance) })));
  const grows = (size: string) => (size === "large" ? 63 : 85);

  it("no flag when every text grows and stays inside its parent", () => {
    expect(clipFlags(variants((size) => screenOf(text("Welcome", grows(size), { identifier: "result" }), text("Hint", grows(size)))))).toEqual([]);
  });

  it("flags a text whose height does not grow, and not one that grows", () => {
    const flags = clipFlags(variants((size) => screenOf(text("Welcome", 63, { identifier: "result" }), text("Hint", grows(size)))));
    expect(flags).toEqual([{ label: "Welcome", identifier: "result", reason: GROW, variants: ["light-largest", "dark-largest"] }]);
  });

  it("pairs the default and the largest text size by their text size, in any order, and never pairs a landscape variant", () => {
    const at = (size: string) => screenOf(text("Welcome", grows(size), { identifier: "result" }));
    const largest = { name: "light-largest", appearance: "light" as const, textSize: LARGEST, screen: at(LARGEST) };
    const small = { name: "light-default", appearance: "light" as const, textSize: "large", screen: at("large") };
    expect(clipFlags([largest, small])).toEqual([]);
    // A landscape screen at the default text size is not the larger of a pair.
    expect(clipFlags([small, { name: "landscape", appearance: "light", textSize: "large", orientation: "landscape", screen: at("large") }])).toEqual([]);
    expect(clipFlags([{ name: "landscape", appearance: "light", textSize: "large", orientation: "landscape", screen: at(LARGEST) }, largest])).toEqual([]);
    // Nor is a variant that turns the animations off: only variants that set nothing else are compared.
    expect(clipFlags([{ name: "reduced-motion", appearance: "light", textSize: "large", animations: "off", screen: at(LARGEST) }, largest])).toEqual([]);
    // Nor one with high contrast on.
    expect(clipFlags([{ name: "high-contrast", appearance: "light", textSize: "large", highContrast: "on", screen: at(LARGEST) }, largest])).toEqual([]);
    // Nor one in another language: its texts are other texts.
    expect(clipFlags([{ name: "long-words", appearance: "light", textSize: "large", language: "de", screen: at(LARGEST) }, largest])).toEqual([]);
    // A text that does not grow is still flagged when the largest comes first.
    const fixed = (size: string) => screenOf(text("Welcome", 63, { identifier: "result" }), text("Hint", grows(size)));
    expect(clipFlags([{ ...largest, screen: fixed(LARGEST) }, { ...small, screen: fixed("large") }])).toEqual([{ label: "Welcome", identifier: "result", reason: GROW, variants: ["light-largest"] }]);
  });

  it("flags a text that reaches outside its parent by more than 1 unit, in the variants where it does", () => {
    const flags = clipFlags(
      variants((size, appearance) =>
        screenOf(
          // 1 unit over the right edge: not flagged.
          text("Edge", grows(size), { rect: { x: 81, y: 600, width: 1000, height: grows(size) } }),
          // 40 units over the right edge at the largest size in dark only.
          text("Total", grows(size), { rect: { x: size !== "large" && appearance === "dark" ? 120 : 40, y: 200, width: 1000, height: grows(size) } }),
        ),
      ),
    );
    expect(flags).toEqual([{ label: "Total", reason: "It reaches outside its parent.", variants: ["dark-largest"] }]);
  });

  it("does not flag the system's own texts: the status bar clock keeps its height at every text size", () => {
    // The clock as an Android 14 emulator reported it at the default and the largest text size, and one away from the screen's edge.
    const flags = clipFlags(
      variants((size) =>
        screenOf(
          text("7:37\u202f", 63, { identifier: "com.android.systemui:id/clock", rect: { x: 21, y: 0, width: size === "large" ? 86 : 117, height: 63 } }),
          text("Carrier", 63, { identifier: "com.android.systemui:id/carrier", rect: { x: 300, y: 10, width: 200, height: 63 } }),
        ),
      ),
    );
    expect(flags).toEqual([]);
  });

  it("the height rule needs a rectangle with a size on both screens, and leaves out a text that touches the screen's top or bottom at the largest size", () => {
    const flags = clipFlags(
      variants((size) =>
        screenOf(
          text("No height", 0, { identifier: "a" }),
          text("No width", 63, { identifier: "b", rect: { x: 40, y: 200, width: 0, height: 63 } }),
          text("No height at the largest size", size === "large" ? 63 : 0, { identifier: "c" }),
          // Pushed down to the bottom edge at the largest size: the tree reports only the part on screen.
          text("At the bottom", 63, { identifier: "d", rect: { x: 40, y: size === "large" ? 2000 : 2337, width: 1000, height: 63 } }),
          text("At the top", 63, { identifier: "e", rect: { x: 40, y: 0, width: 1000, height: 63 } }),
          // The left and right edges do not count: a text as wide as the screen is still checked.
          text("At the left", 63, { identifier: "f", rect: { x: 0, y: 300, width: 500, height: 63 } }),
          text("At the right", 63, { identifier: "g", rect: { x: 580, y: 400, width: 500, height: 63 } }),
          text("As wide as the screen", 63, { identifier: "w", rect: { x: 0, y: 500, width: 1080, height: 63 } }),
          // One unit from each edge is not at an edge.
          text("Inside", 63, { identifier: "h", rect: { x: 1, y: 1, width: 1078, height: 63 } }),
        ),
      ),
    );
    expect(flags.map((f) => f.identifier)).toEqual(["f", "g", "w", "h"]);
  });

  it("a viewport with no size leaves no text out", () => {
    const flags = clipFlags(variants(() => ({ ...screenOf(text("At the top", 63, { identifier: "e", rect: { x: 40, y: 0, width: 1000, height: 63 } })), viewport: { width: 0, height: 0 } })));
    expect(flags.map((f) => f.identifier)).toEqual(["e"]);
  });

  it("one text that breaks both rules has one flag with both reasons", () => {
    // The same height at both sizes, and 40 units over its parent's right edge at the largest size.
    const flags = clipFlags(variants((size) => screenOf(text("Total", 63, { identifier: "total", rect: { x: size === "large" ? 40 : 120, y: 200, width: 1000, height: 63 } }))));
    expect(flags).toEqual([{ label: "Total", identifier: "total", reason: `${GROW} It also reaches outside its parent.`, variants: ["light-largest", "dark-largest"] }]);
  });

  it("matches by identifier first, and by label only when the label is unique on both screens", () => {
    // Two texts with the same label: told apart by their identifiers, only the one that does not grow is flagged.
    const byId = clipFlags(variants((size) => screenOf(text("Item", 63, { identifier: "first" }), text("Item", grows(size), { identifier: "second" }))));
    expect(byId.map((f) => [f.label, f.identifier])).toEqual([["Item", "first"]]);
    // Without identifiers the two cannot be told apart: neither is flagged. A label that is unique is.
    const byLabel = clipFlags(variants((size) => screenOf(text("Item", 63), text("Item", 63), text("Only", 63), text(size === "large" ? "Twice" : "Other", 63), ...(size === "large" ? [] : [text("Twice", 63), text("Twice", 63)]))));
    expect(byLabel.map((f) => f.label)).toEqual(["Only"]);
  });

  it("does not flag an element with no rectangle, an empty label, another role, or no match on the other screen", () => {
    const flags = clipFlags(
      variants((size) =>
        screenOf(
          { role: "text", label: "No rectangle", identifier: "a" },
          text("", 63, { identifier: "b" }),
          { role: "button", label: "Sign in", identifier: "c", rect: { x: 40, y: 400, width: 300, height: 126 } },
          ...(size === "large" ? [text("Only at the default size", 63, { identifier: "d" })] : []),
        ),
      ),
    );
    expect(flags).toEqual([]);
    // A variant whose tree could not be read is left out, not an error.
    expect(clipFlags(variants((size) => (size === "large" ? screenOf(text("Welcome", 63)) : undefined)))).toEqual([]);
  });
});
