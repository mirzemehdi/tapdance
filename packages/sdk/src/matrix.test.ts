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
  /** A read of the text size fails, as when the backend cannot answer. */
  unreadable = false;
  /** The setting change with this number fails (1 is the first change of the matrix; each run makes two). */
  refuseAt?: number;
  private changes = 0;
  /** The welcome text grows with the text size unless a test says otherwise. */
  screenFor: (textSize: string, appearance: string) => ScreenInspection = (size) => screenOf(text("Welcome, ada@example.com", size === "large" ? 63 : 85, { identifier: "result" }), { role: "button", label: "Sign in", rect: { x: 40, y: 400, width: 300, height: 126 } });

  async device(_handle: LeaseHandle, operation: DeviceOperation): Promise<DeviceOperationResult> {
    this.calls.push({ method: "device", args: [operation] });
    if (operation.kind === "shell") return { ok: true, message: "exit 0", data: { exitCode: 0, stdout: `Night mode: ${this.appearance === "dark" ? "yes" : "no"}\n`, stderr: "" } };
    if (operation.kind !== "setting") return { ok: true, message: "done" };
    const { name, value } = operation.change;
    if (value === undefined) {
      if (this.unreadable) throw new TapdanceError("DEVICE_ERROR", "The setting could not be read");
      return { ok: true, message: `Text size is ${this.textSize}`, data: { result: { setting: "text-size", category: this.textSize, platformValue: "1.0" } } };
    }
    if (++this.changes === this.refuseAt) throw new TapdanceError("DEVICE_ERROR", `${name} ${value} was refused`);
    if (name === "appearance") this.appearance = value;
    if (name === "text-size") this.textSize = value;
    return { ok: true, message: `${name} → ${value}` };
  }
  async inspect(handle: LeaseHandle) {
    this.screen = this.screenFor(this.textSize, this.appearance);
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

/** The setting changes and the first step of each run, in the order the provider saw them. */
function trace(provider: FakeProvider): string[] {
  return provider.calls.flatMap((c) => {
    if (c.method === "launchApp") return ["launch"];
    const op = c.args[0] as DeviceOperation | undefined;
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
