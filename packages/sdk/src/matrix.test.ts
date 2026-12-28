// Every test here runs against a FakeProvider subclass (an in-memory stand-in, not a device): it keeps
// the settings it was given and answers with a screen and a screenshot that depend on them.
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Tapdance, TapdanceError, runMatrix, runScenario, validateScenario, type CatalogEntry, type DeviceOperation, type DeviceOperationResult, type LeaseHandle, type ScreenInspection, type UiElement } from "./index.js";
import { encodePng, pngSize } from "./image.js";
import { chooseOwnDevice, clipFlags } from "./matrix.js";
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
  /** The emulator's animator scale, as its shell prints it. On an iOS simulator it stands for Reduce Motion: 0 is Reduce Motion on. */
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
  /** What the host offers, as `tapdance devices` lists it. */
  catalog: CatalogEntry[] = [{ platform: "android", models: ["Pixel 8"], osVersions: ["35"] }];
  /** The host has no room for this model: its lease is refused. */
  noRoomFor?: string;
  /** The setting change with this number fails (1 is the first change of the matrix; each run makes two). */
  refuseAt?: number;
  private changes = 0;
  /** The welcome text grows with the text size unless a test says otherwise. */
  screenFor: (textSize: string, appearance: string) => ScreenInspection = (size) => screenOf(text("Welcome, ada@example.com", size === "large" ? 63 : 85, { identifier: "result" }), { role: "button", label: "Sign in", rect: { x: 40, y: 400, width: 300, height: 126 } });

  /** What the host says beside its list, as `tapdance devices` prints it. */
  notes: string[] = [];
  async inventory() {
    this.calls.push({ method: "inventory", args: [] });
    return { ...(await super.inventory()), catalog: this.catalog, notes: this.notes };
  }
  async lease(...args: Parameters<FakeProvider["lease"]>) {
    if (args[1].device !== undefined && args[1].device === this.noRoomFor) throw new TapdanceError("NO_CAPACITY", `The host has no room for ${args[1].device}`, { hint: "Try again later.", retryable: false });
    return { ...(await super.lease(...args)), osVersion: args[1].osVersion ?? this.osVersion };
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
      if (name === "animations") return { ok: true, message: "Animations are read", data: { animations: Number.parseFloat(this.animatorScale) === 0 ? "off" : "on" } };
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

/** The leases with the device each asked for, the releases, and between them what `trace` lists. */
function leases(provider: FakeProvider): string[] {
  return provider.calls.flatMap((c) => {
    if (c.method === "release") return ["release"];
    if (c.method !== "lease") return trace({ calls: [c] } as FakeProvider);
    const asked = c.args[1] as { device?: string; osVersion?: string };
    return [`lease ${[asked.device ?? "any model", ...(asked.osVersion ? [asked.osVersion] : [])].join(" ")}`];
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
    // One lease, of the scenario's device, and one release; what the host offers is not asked, and no variant names a device of its own.
    expect(provider.calls.map((c) => c.method).filter((method) => ["lease", "release", "inventory"].includes(method))).toEqual(["lease", "release"]);
    expect(provider.calls.find((c) => c.method === "lease")!.args[1]).toMatchObject({ platform: "android", device: "Pixel 8" });
    expect(m.variants.some((v) => "device" in v || "ownDevice" in v || "restored" in v || "error" in v)).toBe(false);
    expect(m).not.toHaveProperty("notRun");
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
    expect(m.notRun).toEqual(["dark-largest"]);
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
    expect(html).toContain("Not run: <code>dark-largest</code>.");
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
    await expect(runMatrix(t, SCENARIO, { variants: ["sideways"] })).rejects.toThrow(/light-default, light-largest, dark-default, dark-largest, landscape, reduced-motion, right-to-left, long-words, high-contrast, small-screen, tablet, oldest-os$/);
    expect(provider.calls.some((c) => c.method === "lease")).toBe(false);
  });

  it("reduced-motion on iOS: the simulator's Reduce Motion is read through the setting, switched for that variant's run only, and put back", async () => {
    const ios = validateScenario({ name: "Sign in", device: { platform: "ios" }, app: { id: "dev.tapdance.demo" }, steps: [{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }] });
    const fresh = await setup();
    const m = await runMatrix(fresh.t, ios, { variants: ["light-default", "reduced-motion"] });
    expect(m.variants.map((v) => [v.name, v.animations, v.status])).toEqual([["light-default", undefined, "pass"], ["reduced-motion", "off", "pass"]]);
    // The simulator has no shell: the read is the setting's own.
    expect(fresh.provider.calls.some((c) => c.method === "device" && (c.args[0] as DeviceOperation).kind === "shell")).toBe(false);
    expect(trace(fresh.provider)).toEqual([
      "text-size=?", "animations=?",
      "appearance=light", "text-size=large", "animations=on", "launch",
      "appearance=light", "text-size=large", "animations=off", "launch",
      "text-size=large", "appearance=light", "animations=on",
    ]);
    expect(m.restored.animations).toEqual({ value: "on", source: "read", done: true });
    expect(fresh.provider.animatorScale).toBe("1.0");

    // A simulator that already has Reduce Motion on runs every variant with it and is left that way.
    const had = await setup();
    had.provider.animatorScale = "0";
    const h = await runMatrix(had.t, ios, { variants: ["light-default", "reduced-motion"] });
    expect(trace(had.provider).filter((c) => c.startsWith("animations"))).toEqual(["animations=?", "animations=off", "animations=off", "animations=off"]);
    expect(h.restored.animations).toEqual({ value: "off", source: "read", done: true });

    // A read that fails is "on", assumed.
    const unread = await setup();
    unread.provider.unreadable = true;
    const u = await runMatrix(unread.t, ios, { variants: ["reduced-motion"] });
    expect(u.restored.animations).toEqual({ value: "on", source: "assumed", done: true });

    // The same on an iOS device the session already holds, whatever the scenario says.
    const held = await setup();
    await held.t.lease({ platform: "ios" });
    const k = await runMatrix(held.t, validateScenario({ name: "Sign in", steps: [{ tap: { text: "Sign in" } }] }), { variants: ["reduced-motion"] });
    expect(k.variants.map((v) => [v.name, v.status])).toEqual([["reduced-motion", "pass"]]);
    expect(trace(held.provider).filter((c) => c.startsWith("animations"))).toEqual(["animations=?", "animations=off", "animations=on"]);
    // Landscape runs there.
    const l = await runMatrix(held.t, ios, { variants: ["landscape"] });
    expect(l.variants.map((v) => v.name)).toEqual(["landscape"]);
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

/** What a real host listed: four Android models and three API levels. */
const ANDROID_HOST: CatalogEntry[] = [{ platform: "android", models: ["Pixel 8", "Small Phone", "Medium Tablet", "Nexus 10"], osVersions: ["31", "33", "34"], defaultOsVersion: "34" }];
const IOS_MODELS = ["iPhone 16", "iPhone 16e", "iPhone 17 Pro", "iPhone SE (2nd generation)", "iPhone SE (3rd generation)", "iPhone 13 mini", "iPad (A16)", "iPad Air 13-inch (M3)", "iPad Pro 11-inch (M4)", "iPad Pro 13-inch (M4)", "iPad mini (A17 Pro)"];

describe("chooseOwnDevice (pure: what the host offers in, the device to lease out)", () => {
  const android = (models: string[], more: Partial<CatalogEntry> = {}): CatalogEntry[] => [{ platform: "android", models, osVersions: ["31", "33", "34"], defaultOsVersion: "34", ...more }];
  const ios = (models: string[], more: Partial<CatalogEntry> = {}): CatalogEntry[] => [{ platform: "ios", models, osVersions: ["18.5", "26.5"], defaultOsVersion: "26.5", ...more }];
  const pixel = { platform: "android" as const, device: "Pixel 8" };
  const iphone = { platform: "ios" as const, device: "iPhone 16" };

  it("small-screen on Android: Small Phone, else Nexus S, else Nexus One; with the OS version the scenario names", () => {
    expect(chooseOwnDevice("small-screen", pixel, ANDROID_HOST)).toEqual({ model: "Small Phone" });
    expect(chooseOwnDevice("small-screen", { ...pixel, os_version: "33" }, ANDROID_HOST)).toEqual({ model: "Small Phone", osVersion: "33" });
    expect(chooseOwnDevice("small-screen", pixel, android(["Pixel 8", "Nexus One", "Nexus S", "Small Desktop"]))).toEqual({ model: "Nexus S" });
    expect(chooseOwnDevice("small-screen", pixel, android(["Pixel 8", "Nexus One"]))).toEqual({ model: "Nexus One" });
  });

  it("tablet on Android: Pixel Tablet, else Medium Tablet, else another name that says Tablet, else Nexus 10, Nexus 9, Pixel C", () => {
    expect(chooseOwnDevice("tablet", pixel, ANDROID_HOST)).toEqual({ model: "Medium Tablet" });
    expect(chooseOwnDevice("tablet", pixel, android(["Pixel 8", "Medium Tablet", "Pixel Tablet", "Nexus 10"]))).toEqual({ model: "Pixel Tablet" });
    expect(chooseOwnDevice("tablet", pixel, android(["Pixel 8", '7" WSVGA (Tablet)', '10.1" WXGA (Tablet)', "Nexus 10"]))).toEqual({ model: '10.1" WXGA (Tablet)' });
    expect(chooseOwnDevice("tablet", pixel, android(["Pixel 8", "Pixel C", "Nexus 9", "Nexus 10"]))).toEqual({ model: "Nexus 10" });
    expect(chooseOwnDevice("tablet", pixel, android(["Pixel 8", "Pixel C", "Nexus 9"]))).toEqual({ model: "Nexus 9" });
    expect(chooseOwnDevice("tablet", pixel, android(["Pixel 8", "Pixel C"]))).toEqual({ model: "Pixel C" });
  });

  it("on iOS a small phone is an iPhone SE, else an iPhone mini, and a tablet an iPad that is no mini, else an iPad mini; among several the name that sorts last", () => {
    expect(chooseOwnDevice("small-screen", iphone, ios(IOS_MODELS))).toEqual({ model: "iPhone SE (3rd generation)" });
    expect(chooseOwnDevice("small-screen", iphone, ios(["iPhone 16", "iPhone 12 mini", "iPhone 13 mini", "iPad mini (A17 Pro)"]))).toEqual({ model: "iPhone 13 mini" });
    expect(chooseOwnDevice("tablet", { ...iphone, os_version: "18.5" }, ios(IOS_MODELS))).toEqual({ model: "iPad Pro 13-inch (M4)", osVersion: "18.5" });
    expect(chooseOwnDevice("tablet", iphone, ios(["iPhone 16", "iPad mini (A17 Pro)"]))).toEqual({ model: "iPad mini (A17 Pro)" });
  });

  it("refuses when the host offers no model the rule accepts, and names the models it does offer; a device profile is no model of the host", () => {
    expect(() => chooseOwnDevice("tablet", pixel, android(["Pixel 8", "Pixel 9"]))).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringMatching(/tablet.*Android.*Pixel 8, Pixel 9/), hint: expect.stringMatching(/Leave tablet out.*tapdance devices/) }));
    expect(() => chooseOwnDevice("small-screen", iphone, ios(["iPhone 16", "iPhone 16e", "iPhone 17 Pro"]))).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringMatching(/small-screen.*iPhone 16, iPhone 16e, iPhone 17 Pro/) }));
    // The other platform's models do not count, and a host that lists nothing is said so.
    expect(() => chooseOwnDevice("tablet", pixel, ios(IOS_MODELS))).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringMatching(/lists no Android model/) }));
    expect(() => chooseOwnDevice("tablet", pixel, [...android(["Pixel 8"]), { platform: "android", models: ["profile:Medium Tablet"], osVersions: ["30"] }])).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringMatching(/Pixel 8$/) }));
    // A long list is cut.
    const many = Array.from({ length: 30 }, (_, i) => `Phone ${i + 1}`);
    expect(() => chooseOwnDevice("tablet", pixel, android(many))).toThrow(/Phone 25 and 5 more$/);
  });

  it("refuses a variant that would run on the scenario's own device", () => {
    expect(() => chooseOwnDevice("small-screen", { platform: "android", device: "Small Phone" }, ANDROID_HOST)).toThrow(expect.objectContaining({ code: "USAGE", message: expect.stringMatching(/small-screen.*scenario's own device.*Small Phone/) }));
    expect(() => chooseOwnDevice("tablet", { platform: "ios", device: "iPad Pro 13-inch (M4)" }, ios(IOS_MODELS))).toThrow(expect.objectContaining({ code: "USAGE" }));
    // The lowest version the host offers is the one the scenario names, or the one a lease gets when it names none.
    expect(() => chooseOwnDevice("oldest-os", { ...pixel, os_version: "31" }, ANDROID_HOST)).toThrow(expect.objectContaining({ code: "USAGE", message: expect.stringMatching(/oldest-os.*scenario's own device.*31/) }));
    expect(() => chooseOwnDevice("oldest-os", pixel, android(["Pixel 8"], { osVersions: ["34"] }))).toThrow(expect.objectContaining({ code: "USAGE" }));
    expect(() => chooseOwnDevice("oldest-os", pixel, ANDROID_HOST, "34")).toThrow(expect.objectContaining({ code: "USAGE", message: expect.stringMatching(/the app runs on 34 or later/) }));
  });

  it("oldest-os: the lowest OS version the host offers for the scenario's model that is not below the app's lowest", () => {
    expect(chooseOwnDevice("oldest-os", pixel, ANDROID_HOST)).toEqual({ model: "Pixel 8", osVersion: "31" });
    expect(chooseOwnDevice("oldest-os", pixel, ANDROID_HOST, "32")).toEqual({ model: "Pixel 8", osVersion: "33" });
    expect(chooseOwnDevice("oldest-os", pixel, ANDROID_HOST, "33")).toEqual({ model: "Pixel 8", osVersion: "33" });
    // Versions are compared as numbers, part by part: 9 is below 10, and 18.5 below 26.
    expect(chooseOwnDevice("oldest-os", pixel, android(["Pixel 8"], { osVersions: ["34", "10", "9"] }))).toEqual({ model: "Pixel 8", osVersion: "9" });
    expect(chooseOwnDevice("oldest-os", iphone, ios(IOS_MODELS, { osVersions: ["26.5", "18.5", "18.10"] }), "18.6")).toEqual({ model: "iPhone 16", osVersion: "18.10" });
    expect(chooseOwnDevice("oldest-os", iphone, ios(IOS_MODELS), "17.0")).toEqual({ model: "iPhone 16", osVersion: "18.5" });
    // What the host says the scenario's model can boot goes before its whole list.
    expect(chooseOwnDevice("oldest-os", pixel, android(["Pixel 8", "Pixel 9"], { modelOsVersions: { "Pixel 8": ["33", "34"], "Pixel 9": ["34"] } }))).toEqual({ model: "Pixel 8", osVersion: "33" });
    expect(() => chooseOwnDevice("oldest-os", { platform: "ios", device: "iPhone 17 Pro" }, ios(IOS_MODELS, { modelOsVersions: { "iPhone 17 Pro": ["26.5"] } }))).toThrow(expect.objectContaining({ code: "USAGE" }));
    // A scenario that names no model leaves the model to the host, and takes the lowest version of the whole list.
    expect(chooseOwnDevice("oldest-os", { platform: "android" }, ANDROID_HOST)).toEqual({ osVersion: "31" });
    // A range is no version to compare with: the variant runs.
    expect(chooseOwnDevice("oldest-os", { ...pixel, os_version: ">=31" }, ANDROID_HOST)).toEqual({ model: "Pixel 8", osVersion: "31" });
    // A version that is no number is passed over, and a device profile's versions are not the host's.
    expect(chooseOwnDevice("oldest-os", pixel, [...android(["Pixel 8"], { osVersions: ["Baklava", "33", "34"] }), { platform: "android", models: ["profile:old"], osVersions: ["28"] }])).toEqual({ model: "Pixel 8", osVersion: "33" });
  });

  it("small-screen and tablet pass over a model that cannot start the OS version the scenario names", () => {
    const host = ios(["iPhone 16", "iPad Pro 13-inch (M4)", "iPad Pro 13-inch (M5)", "iPad mini (A17 Pro)"], { osVersions: ["17.5", "26.5"], modelOsVersions: { "iPad Pro 13-inch (M4)": ["17.5", "26.5"], "iPad Pro 13-inch (M5)": ["26.5"], "iPad mini (A17 Pro)": ["26.5"] } });
    expect(chooseOwnDevice("tablet", { ...iphone, os_version: "17.5" }, host)).toEqual({ model: "iPad Pro 13-inch (M4)", osVersion: "17.5" });
    // A major version alone fits its minor versions.
    expect(chooseOwnDevice("tablet", { ...iphone, os_version: "17" }, host)).toEqual({ model: "iPad Pro 13-inch (M4)", osVersion: "17" });
    // With no version named, a model that starts the host's default goes first: here 26.5, which the M5 starts.
    expect(chooseOwnDevice("tablet", iphone, host)).toEqual({ model: "iPad Pro 13-inch (M5)" });
    const older = host.map((e) => ({ ...e, defaultOsVersion: "17.5" }));
    expect(chooseOwnDevice("tablet", iphone, older)).toEqual({ model: "iPad Pro 13-inch (M4)" });
    // No fitting model starts the default: the name alone decides, and nothing is refused.
    expect(chooseOwnDevice("tablet", iphone, host.map((e) => ({ ...e, defaultOsVersion: "16.0" })))).toEqual({ model: "iPad Pro 13-inch (M5)" });
    // A range is no version to compare with: the name alone decides.
    expect(chooseOwnDevice("tablet", { ...iphone, os_version: ">=17" }, older)).toEqual({ model: "iPad Pro 13-inch (M5)", osVersion: ">=17" });
    expect(chooseOwnDevice("tablet", { ...iphone, os_version: ">=17" }, host)).toEqual({ model: "iPad Pro 13-inch (M5)", osVersion: ">=17" });
    // A model the host says nothing of can start any version of its list.
    expect(chooseOwnDevice("tablet", { ...iphone, os_version: "17.5" }, ios(["iPhone 16", "iPad (A16)", "iPad Air 13-inch (M3)"], { modelOsVersions: { "iPad Air 13-inch (M3)": ["26.5"] } }))).toEqual({ model: "iPad (A16)", osVersion: "17.5" });
    // The rules keep their order among the models that are left.
    expect(chooseOwnDevice("tablet", { ...pixel, os_version: "31" }, android(["Pixel 8", "Pixel Tablet", "Medium Tablet"], { modelOsVersions: { "Pixel Tablet": ["34"], "Medium Tablet": ["31", "34"] } }))).toEqual({ model: "Medium Tablet", osVersion: "31" });
    expect(chooseOwnDevice("small-screen", { ...pixel, os_version: "33" }, android(["Pixel 8", "Small Phone", "Nexus S"], { modelOsVersions: { "Small Phone": ["34"], "Nexus S": ["33"] } }))).toEqual({ model: "Nexus S", osVersion: "33" });
    // None is left: the error says which version, and still names the models.
    expect(() => chooseOwnDevice("tablet", { ...iphone, os_version: "18.5" }, host)).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringMatching(/tablet needs a tablet that starts iOS 18\.5, and the host offers none.*iPad Pro 13-inch \(M4\)/) }));
    expect(() => chooseOwnDevice("tablet", { ...iphone, os_version: "18.5" }, ios(["iPhone 16"]))).toThrow(expect.objectContaining({ message: expect.stringMatching(/needs a tablet, and the host offers none/) }));
  });

  it("oldest-os compares with the version the scenario's device gets: a model that starts one version only is the scenario's own device, whatever the host's default", () => {
    const eight = { platform: "ios" as const, device: "iPhone 8" };
    expect(() => chooseOwnDevice("oldest-os", eight, ios(["iPhone 8", "iPhone 16"], { osVersions: ["16.4", "18.5"], defaultOsVersion: "18.5", modelOsVersions: { "iPhone 8": ["16.4"] } }))).toThrow(
      expect.objectContaining({ code: "USAGE", message: expect.stringMatching(/oldest-os.*scenario's own device: iOS 16\.4 is the oldest the host offers for iPhone 8/) }),
    );
    // A major version alone that only the oldest version fits names it.
    expect(() => chooseOwnDevice("oldest-os", { ...iphone, os_version: "18" }, ios(IOS_MODELS, { modelOsVersions: { "iPhone 16": ["18.5", "26.5"] } }))).toThrow(expect.objectContaining({ code: "USAGE", message: expect.stringMatching(/scenario's own device: iOS 18\.5/) }));
    expect(chooseOwnDevice("oldest-os", { ...iphone, os_version: "26" }, ios(IOS_MODELS))).toEqual({ model: "iPhone 16", osVersion: "18.5" });
    // Two versions fit the major: which one the scenario's device gets is not known, and the variant runs.
    expect(chooseOwnDevice("oldest-os", { ...iphone, os_version: "18" }, ios(IOS_MODELS, { osVersions: ["18.2", "18.5", "26.5"] }))).toEqual({ model: "iPhone 16", osVersion: "18.2" });
    // The same with one version and no default.
    expect(() => chooseOwnDevice("oldest-os", eight, [{ platform: "ios", models: ["iPhone 8"], osVersions: ["16.4"] }])).toThrow(expect.objectContaining({ code: "USAGE" }));
    expect(() => chooseOwnDevice("oldest-os", { platform: "android" }, [{ platform: "android", models: ["Pixel 8"], osVersions: ["34"] }])).toThrow(expect.objectContaining({ code: "USAGE" }));
    // The host's default counts only when the model can start it: with several versions and a default that is not one of them, what the scenario's device gets is not known, and the variant runs.
    expect(chooseOwnDevice("oldest-os", eight, ios(["iPhone 8", "iPhone 16"], { osVersions: ["15.5", "16.4", "18.5"], defaultOsVersion: "18.5", modelOsVersions: { "iPhone 8": ["15.5", "16.4"] } }))).toEqual({ model: "iPhone 8", osVersion: "15.5" });
  });

  it("finds the scenario's model whatever its letter case, as a host does", () => {
    const lower = { platform: "android" as const, device: "pixel 8" };
    expect(chooseOwnDevice("oldest-os", lower, android(["Pixel 8", "Pixel 9"], { modelOsVersions: { "Pixel 8": ["33", "34"], "Pixel 9": ["31", "34"] } }))).toEqual({ model: "Pixel 8", osVersion: "33" });
    expect(() => chooseOwnDevice("small-screen", { platform: "android", device: "small phone" }, ANDROID_HOST)).toThrow(expect.objectContaining({ code: "USAGE", message: expect.stringMatching(/scenario's own device/) }));
    expect(() => chooseOwnDevice("tablet", { platform: "ios", device: "IPAD PRO 13-INCH (M4)" }, ios(IOS_MODELS))).toThrow(expect.objectContaining({ code: "USAGE" }));
  });

  it("a host that lists nothing: the refusal carries what the host says of itself", () => {
    const notes = ["Tapdance Cloud machine (Android): Stopped. The next Android lease starts it."];
    expect(() => chooseOwnDevice("tablet", pixel, [], undefined, notes)).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: "The variant tablet needs a tablet, and the host lists no Android model. Tapdance Cloud machine (Android): Stopped. The next Android lease starts it." }));
    expect(() => chooseOwnDevice("oldest-os", pixel, [], undefined, notes)).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringMatching(/the host lists none\. Tapdance Cloud machine \(Android\): Stopped\./) }));
    // A host that lists models has said what it offers: its notes are left out.
    expect(() => chooseOwnDevice("tablet", pixel, android(["Pixel 8"]), undefined, notes)).toThrow(expect.objectContaining({ message: expect.stringMatching(/Pixel 8$/) }));
  });

  it("oldest-os refuses when the host offers no OS version the app runs on, and names the ones it offers", () => {
    expect(() => chooseOwnDevice("oldest-os", pixel, ANDROID_HOST, "35")).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringMatching(/oldest-os.*35 or later.*31, 33, 34/) }));
    expect(() => chooseOwnDevice("oldest-os", pixel, android(["Pixel 8"], { osVersions: [] }))).toThrow(expect.objectContaining({ code: "NOT_SUPPORTED", message: expect.stringMatching(/none$/) }));
  });
});

describe("runMatrix with variants on a device of their own (FakeProvider subclass, not a device)", () => {
  const host = async (catalog = ANDROID_HOST) => {
    const s = await setup();
    s.provider.catalog = catalog;
    s.provider.osVersion = "34";
    return s;
  };
  const RUN = ["text-size=?", "appearance=light", "text-size=large", "launch", "text-size=large", "appearance=light"];

  it("runs them after the scenario's device is put back and released, each on its own lease, in the order given", async () => {
    const { t, provider, cwd } = await host();
    const out = join(cwd, "matrix");
    const seen: string[] = [];
    const m = await runMatrix(t, SCENARIO, { artifactsDir: out, variants: ["tablet", "light-default", "small-screen", "oldest-os"], onVariant: (v) => seen.push(v.name) });
    expect(leases(provider)).toEqual([
      "lease Pixel 8", ...RUN, "release",
      "lease Medium Tablet", ...RUN, "release",
      "lease Small Phone", ...RUN, "release",
      "lease Pixel 8 31", ...RUN, "release",
    ]);
    // What the host offers is asked once, before the first lease.
    expect(provider.calls.map((c) => c.method).filter((method) => method === "lease" || method === "inventory").slice(0, 2)).toEqual(["inventory", "lease"]);
    expect(provider.calls.filter((c) => c.method === "inventory")).toHaveLength(1);
    expect(seen).toEqual(["light-default", "tablet", "small-screen", "oldest-os"]);
    expect(m.variants.map((v) => [v.name, v.ownDevice, v.status, v.device])).toEqual([
      ["light-default", undefined, "pass", undefined],
      ["tablet", "tablet", "pass", { model: "Medium Tablet", osVersion: "34", leased: true, released: true }],
      ["small-screen", "small-screen", "pass", { model: "Small Phone", osVersion: "34", leased: true, released: true }],
      ["oldest-os", "oldest-os", "pass", { model: "Pixel 8", osVersion: "31", leased: true, released: true }],
    ]);
    // The matrix's own device and put-back are the scenario's; each other device says its own.
    expect(m).toMatchObject({ status: "pass", device: { model: "Pixel 8", osVersion: "34" }, leased: true, released: true, flags: [] });
    expect(m.restored).toEqual({ textSize: { value: "large", source: "read", done: true }, appearance: { value: "light", source: "read", done: true } });
    for (const v of m.variants.slice(1)) {
      expect(v.restored).toEqual(m.restored);
      expect(v.runDir).toBe(join(out, v.name));
      expect(existsSync(join(v.runDir, "report.json"))).toBe(true);
      expect(v.screenshot).toBe(join(v.runDir, "matrix-screen.png"));
    }
    expect(m.variants[0]).not.toHaveProperty("restored");
    expect(provider.active.size).toBe(0);
    expect(await t.current()).toBeUndefined();
    expect(JSON.parse(readFileSync(m.reportPath, "utf8"))).toEqual(JSON.parse(JSON.stringify(m)));
    // The sheet: the scenario's device first, then a row per other device.
    expect(pngSize(readFileSync(m.sheetPath))).toEqual({ width: 16 + 100 + 16, height: 16 + 4 * (200 + 16) });
    // The page names the device of each such picture, and says the screens are not compared.
    const html = readFileSync(m.pagePath, "utf8");
    expect(html.match(/src="data:image\/png;base64,/g)).toHaveLength(4);
    expect(html).toContain("<figcaption>Light, default text size, on Medium Tablet (Android API 34)</figcaption>");
    expect(html).toContain("<figcaption>Light, default text size, on Pixel 8 (Android API 31)</figcaption>");
    expect(html).toContain("<figcaption>Light, default text size</figcaption>");
    expect(html).toContain("3 of them on a device of their own");
    expect(html).toContain("Screens of different devices are side by side and are not compared.");
    expect(html).toContain("<dd>Pixel 8, Android API 34</dd>");
    expect(html).toContain("The device of <code>small-screen</code> (Small Phone): Text size put back to <code>large</code> (read before its run). Appearance put back to <code>light</code> (read before its run).");
    // The first line of that section is still the scenario's device's.
    expect(html).toContain("<p>Text size put back to <code>large</code> (read before the first run). Appearance put back to <code>light</code> (read before the first run).</p>");
  });

  it("high-contrast and tablet in one matrix: the scenario's device has high contrast put back before it is released, and the tablet gets no high-contrast call", async () => {
    const { t, provider } = await host();
    const m = await runMatrix(t, SCENARIO, { variants: ["tablet", "high-contrast", "light-default"] });
    expect(leases(provider)).toEqual([
      "lease Pixel 8",
      "text-size=?", "high-contrast=?",
      "appearance=light", "text-size=large", "high-contrast=on", "launch",
      "appearance=light", "text-size=large", "high-contrast=off", "launch",
      "text-size=large", "appearance=light", "high-contrast=off",
      "release",
      "lease Medium Tablet", ...RUN, "release",
    ]);
    expect(m.variants.map((v) => [v.name, v.highContrast, v.ownDevice, v.status])).toEqual([["high-contrast", "on", undefined, "pass"], ["light-default", undefined, undefined, "pass"], ["tablet", undefined, "tablet", "pass"]]);
    expect(m.restored.highContrast).toEqual({ value: "off", source: "read", done: true });
    expect(m.variants[2]!.restored).toEqual({ textSize: { value: "large", source: "read", done: true }, appearance: { value: "light", source: "read", done: true } });
    expect(m.flags).toEqual([]);
    expect(provider.active.size).toBe(0);
  });

  it("two variants on the scenario's device share the first rows of the sheet, two to a row", async () => {
    const { t } = await host();
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "dark-default", "light-largest"] });
    expect(m.variants.map((v) => v.name)).toEqual(["light-default", "dark-default", "light-largest", "tablet"]);
    expect(pngSize(readFileSync(m.sheetPath))).toEqual({ width: 16 + 2 * (100 + 16), height: 16 + 3 * (200 + 16) });
  });

  it("puts each other device back to what it had, and says so on its variant", async () => {
    const { t, provider } = await host();
    // What every device of this host has before its first change.
    const lease = provider.lease.bind(provider);
    provider.lease = async (...args) => {
      provider.textSize = "small";
      provider.appearance = "dark";
      return lease(...args);
    };
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet"] });
    expect(leases(provider).slice(8)).toEqual(["lease Medium Tablet", "text-size=?", "appearance=light", "text-size=large", "launch", "text-size=small", "appearance=dark", "release"]);
    expect(m.variants[1]!.restored).toEqual({ textSize: { value: "small", source: "read", done: true }, appearance: { value: "dark", source: "read", done: true } });
  });

  it("refuses before anything is leased or changed: a host with no such model, keepLease, a held device, a scenario with no device block, no variant on the scenario's device, the scenario's own device", async () => {
    const none = await host([{ platform: "android", models: ["Pixel 8", "Pixel 9"], osVersions: ["34"], defaultOsVersion: "34" }]);
    await expect(runMatrix(none.t, SCENARIO, { variants: ["light-default", "tablet"] })).rejects.toMatchObject({ code: "NOT_SUPPORTED", message: expect.stringMatching(/tablet.*Pixel 8, Pixel 9/) });
    await expect(runMatrix(none.t, SCENARIO, { variants: ["light-default", "oldest-os"] })).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/scenario's own device/) });
    expect(none.provider.calls.map((c) => c.method)).toEqual(["inventory", "inventory"]);

    const { t, provider } = await host();
    await expect(runMatrix(t, SCENARIO, { variants: ["light-default", "small-screen"], keepLease: true })).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/small-screen.*device of its own/) });
    await expect(runMatrix(t, validateScenario({ name: "Sign in", platform: "android", steps: [{ tap: { text: "Sign in" } }] }), { variants: ["light-default", "tablet"] })).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/device: block/) });
    await expect(runMatrix(t, SCENARIO, { variants: ["tablet", "small-screen"] })).rejects.toMatchObject({ code: "USAGE", message: expect.stringMatching(/tablet.*beside.*scenario's device/), hint: expect.stringMatching(/light-default/) });
    expect(provider.calls).toEqual([]);

    // A device the session holds would have to be released: it is left alone, with nothing changed on it.
    await t.lease({ platform: "android" });
    await expect(runMatrix(t, SCENARIO, { variants: ["light-default", "oldest-os"] })).rejects.toMatchObject({ code: "LEASE_ALREADY_HELD", message: expect.stringMatching(/oldest-os.*already holds Pixel 8/), hint: expect.stringMatching(/tapdance device release/) });
    expect(leases(provider)).toEqual(["lease any model"]);
    expect(await t.current()).toBeDefined();
    // The other variants still run there.
    expect((await runMatrix(t, SCENARIO, { variants: ["light-default", "landscape"] })).status).toBe("pass");
    await t.release();
  });

  it("a device that cannot be leased is a failed variant with the reason, and the others still run; every device is given back", async () => {
    const { t, provider, cwd } = await host();
    provider.noRoomFor = "Medium Tablet";
    const out = join(cwd, "matrix");
    const m = await runMatrix(t, SCENARIO, { artifactsDir: out, variants: ["light-default", "tablet", "small-screen"] });
    expect(m.status).toBe("fail");
    expect(m.error).toBeUndefined();
    expect(m.variants.map((v) => [v.name, v.status, v.verdictStatus])).toEqual([["light-default", "pass", "pass"], ["tablet", "fail", "fail"], ["small-screen", "pass", "pass"]]);
    expect(m.variants[1]).toMatchObject({ runDir: join(out, "tablet"), device: { model: "Medium Tablet", leased: false, released: false }, error: { code: "NO_CAPACITY", message: "The host has no room for Medium Tablet", hint: "Try again later." } });
    expect(m.variants[1]).not.toHaveProperty("screenshot");
    expect(m.variants[1]).not.toHaveProperty("restored");
    expect(leases(provider)).toEqual(["lease Pixel 8", ...RUN, "release", "lease Small Phone", ...RUN, "release"]);
    expect(provider.active.size).toBe(0);
    // The page says why, and links no proof page that was never written; the sheet has the two screens that were taken.
    const html = readFileSync(m.pagePath, "utf8");
    expect(html).toContain("No run: NO_CAPACITY: The host has no room for Medium Tablet Try again later.");
    expect(html).not.toContain('href="tablet/proof.html"');
    expect(html).toContain('href="small-screen/proof.html"');
    expect(pngSize(readFileSync(m.sheetPath))).toEqual({ width: 16 + 100 + 16, height: 16 + 2 * (200 + 16) });
  });

  it("a setting the other device refuses before its first step fails that variant only: what was changed is put back and the device given back", async () => {
    const { t, provider } = await host();
    // The first run makes two changes and the put-back two more: the sixth is the tablet's text size, after its appearance was set.
    provider.refuseAt = 6;
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "small-screen"] });
    expect(m.variants.map((v) => [v.name, v.status])).toEqual([["light-default", "pass"], ["tablet", "fail"], ["small-screen", "pass"]]);
    expect(m.variants[1]).toMatchObject({ device: { model: "Medium Tablet", osVersion: "34", leased: true, released: true }, error: { code: "DEVICE_ERROR", message: "text-size large was refused" }, restored: { textSize: { done: true }, appearance: { done: true } } });
    expect(leases(provider).slice(8, 15)).toEqual(["lease Medium Tablet", "text-size=?", "appearance=light", "text-size=large", "text-size=large", "appearance=light", "release"]);
    expect(provider.active.size).toBe(0);
  });

  it("a variant whose run fails on its own device is a failed variant, its device is given back, and the next one runs", async () => {
    const { t, provider } = await host();
    let taps = 0;
    const tap = provider.tap.bind(provider);
    provider.tap = async (...args) => {
      if (++taps === 2) throw new TapdanceError("ELEMENT_NOT_FOUND", 'No element matches text "Sign in"');
      return tap(...args);
    };
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "small-screen"] });
    expect(m.variants.map((v) => [v.name, v.status, v.device?.released])).toEqual([["light-default", "pass", undefined], ["tablet", "fail", true], ["small-screen", "pass", true]]);
    expect(m.variants[1]).not.toHaveProperty("error");
    expect(m.status).toBe("fail");
    expect(provider.active.size).toBe(0);
  });

  it("a device that is lost under such a variant fails that variant; nothing is leased in its place, and the next one runs", async () => {
    const { t, provider } = await host();
    let taps = 0;
    const tap = provider.tap.bind(provider);
    provider.tap = async (...args) => {
      if (++taps === 2) provider.active.clear();
      return tap(...args);
    };
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "small-screen"] });
    expect(m.variants.map((v) => [v.name, v.status])).toEqual([["light-default", "pass"], ["tablet", "fail"], ["small-screen", "pass"]]);
    expect(leases(provider).filter((c) => c.startsWith("lease"))).toEqual(["lease Pixel 8", "lease Medium Tablet", "lease Small Phone"]);
    expect(provider.active.size).toBe(0);
    expect(await t.current()).toBeUndefined();
  });

  it("a host that lists nothing refuses with what it says of itself, before anything is leased", async () => {
    const { t, provider } = await host([]);
    provider.notes = ["Tapdance Cloud machine (Android): Stopped. The next Android lease starts it."];
    await expect(runMatrix(t, SCENARIO, { variants: ["light-default", "tablet"] })).rejects.toMatchObject({ code: "NOT_SUPPORTED", message: expect.stringMatching(/lists no Android model\. Tapdance Cloud machine \(Android\): Stopped\./) });
    expect(provider.calls.map((c) => c.method)).toEqual(["inventory"]);
  });

  it("a put-back the other device refuses is said on its variant, and the device is still given back", async () => {
    const { t, provider } = await host();
    // The first run makes two changes and its put-back two, the tablet's run two more: the seventh is the tablet's text size put back.
    provider.refuseAt = 7;
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "small-screen"] });
    expect(m.variants.map((v) => [v.name, v.status])).toEqual([["light-default", "pass"], ["tablet", "pass"], ["small-screen", "pass"]]);
    expect(m.variants[1]).toMatchObject({ device: { model: "Medium Tablet", leased: true, released: true }, restored: { textSize: { value: "large", source: "read", done: false }, appearance: { value: "light", source: "read", done: true } } });
    expect(m.variants[1]).not.toHaveProperty("error");
    expect(m.restored.textSize.done).toBe(true);
    expect(readFileSync(m.pagePath, "utf8")).toContain("The device of <code>tablet</code> (Medium Tablet): Text size could not be put back to <code>large</code> (read before its run). Appearance put back to <code>light</code> (read before its run).");
    expect(leases(provider).filter((c) => c.startsWith("lease") || c === "release")).toEqual(["lease Pixel 8", "release", "lease Medium Tablet", "release", "lease Small Phone", "release"]);
    expect(provider.active.size).toBe(0);
  });

  it("an other device that cannot be released is said on its variant; the next variant is not leased while the session still holds it", async () => {
    const { t, provider } = await host();
    // The host does not answer the tablet's release, the second of the matrix: the session keeps its record of that lease.
    const release = provider.release.bind(provider);
    let releases = 0;
    provider.release = async (...args) => (++releases === 2 ? { released: false, unreachable: true } : release(...args));
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "small-screen"] });
    expect(m).toMatchObject({ status: "fail", released: true });
    expect(m.variants.slice(1).map((v) => [v.name, v.status, v.error?.code, v.device])).toEqual([
      ["tablet", "pass", undefined, { model: "Medium Tablet", osVersion: "34", leased: true, released: false }],
      ["small-screen", "fail", "LEASE_ALREADY_HELD", { model: "Small Phone", leased: false, released: false }],
    ]);
    expect(m.variants[2]!.error).toMatchObject({ message: expect.stringMatching(/still holds Medium Tablet.*small-screen was not leased/), hint: expect.stringMatching(/tapdance device release/) });
    // Nothing was changed on the tablet for the next variant, and it is still this session's to release.
    expect(leases(provider).slice(8)).toEqual(["lease Medium Tablet", ...RUN]);
    expect((await t.current())?.handle.model).toBe("Medium Tablet");
    const html = readFileSync(m.pagePath, "utf8");
    expect(html).toContain("Its device could not be released.");
    expect(html).toContain("No run: LEASE_ALREADY_HELD: This session still holds Medium Tablet");
  });

  it("an other device whose release the host refuses is said on its variant, and the next variant leases its own", async () => {
    const { t, provider } = await host();
    const release = provider.release.bind(provider);
    let releases = 0;
    provider.release = async (...args) => (++releases === 2 ? { released: false } : release(...args));
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "small-screen"] });
    expect(m.variants.slice(1).map((v) => [v.name, v.status, v.device])).toEqual([
      ["tablet", "pass", { model: "Medium Tablet", osVersion: "34", leased: true, released: false }],
      ["small-screen", "pass", { model: "Small Phone", osVersion: "34", leased: true, released: true }],
    ]);
    expect(m.status).toBe("pass");
    expect(await t.current()).toBeUndefined();
  });

  it("a run that throws between its lease and its first step still gives the other device back", async () => {
    const { t, provider } = await host();
    // The run reads the session's record once it holds its device: that read fails, before the matrix is told of the lease.
    const lease = provider.lease.bind(provider);
    let reads: number | undefined;
    provider.lease = async (...args) => {
      if (args[1].device === "Medium Tablet") reads = 0;
      return lease(...args);
    };
    const current = t.current.bind(t);
    t.current = async () => {
      if (reads !== undefined && ++reads === 1) throw new TapdanceError("INTERNAL", "The session record could not be read");
      return current();
    };
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "small-screen"] });
    expect(m.variants.slice(1).map((v) => [v.name, v.status, v.device])).toEqual([
      ["tablet", "fail", { model: "Medium Tablet", leased: true, released: true }],
      ["small-screen", "pass", { model: "Small Phone", osVersion: "34", leased: true, released: true }],
    ]);
    expect(m.variants[1]!.error).toMatchObject({ message: "The session record could not be read" });
    expect(provider.active.size).toBe(0);
    expect(await t.current()).toBeUndefined();
  });

  it("a throw right after the other device is leased still gives it back", async () => {
    const { t, provider } = await host();
    // The session's record is read twice once a run holds its device: by the run, then by the matrix before it changes a setting. The second read fails.
    const lease = provider.lease.bind(provider);
    let reads: number | undefined;
    provider.lease = async (...args) => {
      if (args[1].device === "Medium Tablet") reads = 0;
      return lease(...args);
    };
    const current = t.current.bind(t);
    t.current = async () => {
      if (reads !== undefined && ++reads === 2) throw new TapdanceError("INTERNAL", "The session record could not be read");
      return current();
    };
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet"] });
    expect(m.variants[1]).toMatchObject({ status: "fail", error: { message: "The session record could not be read" }, device: { model: "Medium Tablet", leased: true, released: true } });
    expect(provider.active.size).toBe(0);
  });

  it("a matrix that stops early on the scenario's device runs no variant on another device, and names the ones not run", async () => {
    const { t, provider } = await host();
    // The third change is the second run's first.
    provider.refuseAt = 3;
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "dark-default", "tablet", "light-largest", "small-screen"] });
    expect(m).toMatchObject({ status: "fail", error: { code: "DEVICE_ERROR", variant: "dark-default" }, notRun: ["light-largest", "tablet", "small-screen"] });
    expect(readFileSync(m.pagePath, "utf8")).toContain("Not run: <code>light-largest</code>, <code>tablet</code>, <code>small-screen</code>.");
    expect(JSON.parse(readFileSync(m.reportPath, "utf8")).notRun).toEqual(["light-largest", "tablet", "small-screen"]);
    expect(m.variants.map((v) => v.name)).toEqual(["light-default"]);
    expect(leases(provider).filter((c) => c.startsWith("lease") || c === "release")).toEqual(["lease Pixel 8", "release"]);
    expect(provider.active.size).toBe(0);
  });

  it("the first variant throwing before its first step throws, with its device given back and no other leased", async () => {
    const { t, provider } = await host();
    provider.refuseAt = 2;
    await expect(runMatrix(t, SCENARIO, { variants: ["light-default", "tablet"] })).rejects.toThrow(/text-size large was refused/);
    expect(leases(provider).filter((c) => c.startsWith("lease") || c === "release")).toEqual(["lease Pixel 8", "release"]);
    expect(provider.active.size).toBe(0);
  });

  it("when the scenario's device cannot be released, the variants on another device fail with the reason and nothing is changed on it", async () => {
    const { t, provider } = await host();
    // The host does not answer the release: the session keeps its record of the lease, so that it can be released later.
    provider.release = async () => ({ released: false, unreachable: true });
    const m = await runMatrix(t, SCENARIO, { variants: ["light-default", "tablet", "small-screen"] });
    expect(m).toMatchObject({ status: "fail", leased: true, released: false });
    expect(m.variants.slice(1).map((v) => [v.name, v.status, v.error?.code, v.device])).toEqual([
      ["tablet", "fail", "LEASE_ALREADY_HELD", { model: "Medium Tablet", leased: false, released: false }],
      ["small-screen", "fail", "LEASE_ALREADY_HELD", { model: "Small Phone", leased: false, released: false }],
    ]);
    expect(m.variants[1]!.error!.message).toMatch(/still holds Pixel 8/);
    expect(leases(provider)).toEqual(["lease Pixel 8", ...RUN]);
  });

  it("oldest-os reads the app's lowest version from the build file the scenario installs: an APK's minSdkVersion, a simulator app's MinimumOSVersion", async () => {
    // `aapt2 link` (build-tools 36.0.0) of a manifest with <uses-sdk android:minSdkVersion="26">, as in the provider's own test of the reader.
    const apk = "UEsDBAAAAAAIAAAAIQBserENBAIAAFQFAAATAAAAQW5kcm9pZE1hbmlmZXN0LnhtbJWTzW7TQBSFz9g1TaE/aUkRtF2yqJBwgQWqWBaxQEJZQMTeNJREbdIoDhVLHqFLHoIFK56JBU+AkOCbm3EztRIJxjoez5l7j8+9Y6dqqJNJTnvaT6U7mo1J9LwOdsAheA3OwCX4Dn6CXyBxUgu0QQ9cgh/gN1hPpCNwAb6AryBDpdA7vTe1JQ1ZDVhJa8x91m/U1anewo1VwpzDSbd0cY15zr1refWd9pVik2oKdj6wmizQ3dQxTwONYM7Ymx917x+iKkezijI9Vq4n4JHvFKunzMvsD4kcE99nlnZrTM57vLLvR3mln+sltXX0grNoc+9Y7QWxIzz1cVhQZeV4KzjOUfpkjkbmPA9dLq0C6YF6ZE3YfaYDrpK8HnEDckqi686mqgf23lPmMbGlra/X1DCFIasTi5hY5SO4Y/IKOxPprrnyvk/I9BUf6aP1uLugu/+TM/sSNogozcfDub31fmcRVW8cnfPjs2to39bOpWA1cW4X7IERGGfOlUCuiTt/0tIfxs3wDyXw3yLejw2eW1zL0b+Whv0Gn24auCXzZkgbgbsRxd0PnNdZCXErYb9pf9WUWwvcZi3XP29FXDP4PYz8+HE7+HWRX2df4FTfz2mov57n9V6FWiq+FfSSSC+JfOwELqv5rd5R16o8ZxG/OsezH9vB83akV89La2dZnZlbcMZ/AVBLAwQAAAAAAAAAACEAC1A2EygAAAAoAAAADgADAHJlc291cmNlcy5hcnNjAAAAAgAMACgAAAAAAAAAAQAcABwAAAAAAAAAAAAAAAABAAAcAAAAAAAAAFBLAQIAAAAAAAAIAAAAIQBserENBAIAAFQFAAATAAAAAAAAAAAAAAAAAAAAAABBbmRyb2lkTWFuaWZlc3QueG1sUEsBAgAAAAAAAAAAAAAhAAtQNhMoAAAAKAAAAA4AAAAAAAAAAAAAAAAANQIAAHJlc291cmNlcy5hcnNjUEsFBgAAAAACAAIAfQAAAIwCAAAAAA==";
    const android = await host([{ platform: "android", models: ["Pixel 8"], osVersions: ["24", "28", "34"], defaultOsVersion: "34" }]);
    await writeFile(join(android.cwd, "demo.apk"), Buffer.from(apk, "base64"));
    const file = join(android.cwd, "x.scenario.json");
    const m = await runMatrix(android.t, { ...SCENARIO, app: { id: "dev.tapdance.demo", path: "demo.apk" } }, { file, variants: ["light-default", "oldest-os"] });
    expect(m.variants[1]!.device).toMatchObject({ model: "Pixel 8", osVersion: "28" });
    // An install_app step counts the same way; a file that cannot be read leaves the lowest version the host offers.
    const step = await host(android.provider.catalog);
    const steps = [...validateScenario({ name: "Install", steps: [{ install_app: { path: join(android.cwd, "demo.apk") } }] }).steps, ...SCENARIO.steps];
    expect((await runMatrix(step.t, { ...SCENARIO, steps }, { variants: ["light-default", "oldest-os"] })).variants[1]!.device).toMatchObject({ osVersion: "28" });
    const unread = await host(android.provider.catalog);
    expect((await runMatrix(unread.t, { ...SCENARIO, app: { id: "dev.tapdance.demo", path: "missing.apk" } }, { file, variants: ["light-default", "oldest-os"] })).variants[1]!.device).toMatchObject({ osVersion: "24" });

    const ios = await host([{ platform: "ios", models: ["iPhone 16"], osVersions: ["17.5", "18.5", "26.5"], defaultOsVersion: "26.5" }]);
    await mkdir(join(ios.cwd, "Demo.app"));
    await writeFile(join(ios.cwd, "Demo.app", "Info.plist"), '<plist version="1.0"><dict><key>MinimumOSVersion</key><string>18.0</string></dict></plist>');
    const i = await runMatrix(ios.t, validateScenario({ name: "Sign in", device: { platform: "ios", device: "iPhone 16" }, app: { id: "dev.tapdance.demo", path: "Demo.app" }, steps: [{ launch_app: { app_id: "dev.tapdance.demo", relaunch: true } }] }), { resolvePath: (p) => join(ios.cwd, p), variants: ["light-default", "oldest-os"] });
    expect(i.variants[1]!.device).toMatchObject({ model: "iPhone 16", osVersion: "18.5" });
    expect(readFileSync(i.pagePath, "utf8")).toContain("on iPhone 16 (iOS 18.5)");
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
    // Nor one that ran on a device of its own: the two screens are of different devices.
    expect(clipFlags([{ name: "tablet", appearance: "light", textSize: "large", ownDevice: "tablet", screen: at(LARGEST) }, largest])).toEqual([]);
    expect(clipFlags([small, { name: "oldest-os", appearance: "light", textSize: LARGEST, ownDevice: "oldest-os", screen: at("large") }])).toEqual([]);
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
