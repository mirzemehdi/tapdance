import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROFILE_PROVIDER, Tapdance, TapdanceError, createProvider, parseTarget, leaseCommand, loadConfig, renewIfDue, runKeepalive, type LeaseHandle, type MachineAutoInput } from "./index.js";
import { FakeProvider } from "./testing.js";
import { completeMp4 } from "./tapdance.js";
import { RoutingProvider } from "./routing-provider.js";

async function setup(sessionId = "s1", provider = new FakeProvider()) {
  const home = await mkdtemp(join(tmpdir(), "td-sdk-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-proj-"));
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: sessionId, source: "test" }, provider });
  return { t, provider, home, cwd };
}

describe("Tapdance session scoping", () => {
  it("refuses device actions with no lease", async () => {
    const { t } = await setup();
    await expect(t.tap({ kind: "text", text: "Sign in" })).rejects.toMatchObject({ code: "NO_ACTIVE_LEASE" });
    await expect(t.screenshot()).rejects.toMatchObject({ code: "NO_ACTIVE_LEASE" });
  });

  // FakeProvider (mocked): only the hint text is under test.
  it("names only the platforms the configuration can lease in the no-lease hint", async () => {
    const { t } = await setup();
    await expect(t.status()).rejects.toMatchObject({ code: "NO_ACTIVE_LEASE", hint: expect.stringContaining("tapdance device lease --platform android|ios") });
    const home = await mkdtemp(join(tmpdir(), "td-sdk-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-proj-"));
    await writeFile(join(cwd, "tapdance.config.json"), JSON.stringify({ platforms: { android: { enabled: false } } }));
    const iosOnly = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "s1", source: "test" }, provider: new FakeProvider() });
    await expect(iosOnly.status()).rejects.toMatchObject({ hint: expect.stringContaining("tapdance device lease --platform ios`") });
    expect(leaseCommand({ platforms: { android: { enabled: true }, ios: { enabled: false } } })).toBe("tapdance device lease --platform android");
  });

  it("leases, acts on that lease only, and releases it", async () => {
    const { t, provider } = await setup();
    const { summary } = await t.lease({ platform: "android", device: "Pixel 8" });
    expect(summary).toMatchObject({ model: "Pixel 8", state: "active", location: { workerLabel: "laptop" } });
    await t.tap({ kind: "text", text: "Sign in" });
    expect(provider.calls.find((c) => c.method === "tap")?.args[0]).toEqual({ kind: "text", text: "Sign in" });
    const shot = await t.screenshot(undefined, "login");
    expect(shot.kind).toBe("screenshot");
    expect(await t.listArtifacts()).toHaveLength(1);
    const released = await t.release();
    expect(released.released).toBe(true);
    await expect(t.status()).rejects.toMatchObject({ code: "NO_ACTIVE_LEASE" });
  });

  // MOCKED (FakeProvider): which taps get the warning, not how a real disabled control behaves.
  it("a settled tap on the one disabled element it names, with the screen unchanged, says the element is disabled", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    const sameLabel = { ref: "@e3", role: "button", label: "Skip" };
    provider.screen = {
      ...provider.screen,
      elements: [{ ref: "@e1", role: "button", label: "Continue", identifier: "continue", enabled: false }, { ref: "@e2", role: "button", label: "Skip", enabled: false }, sameLabel],
    };
    const said = '"Continue" is disabled; the tap had no effect';
    expect(await t.tap({ kind: "text", text: "Continue" }, { settleMs: 100 })).toMatchObject({ screenChanged: false, warning: said });
    expect((await t.tap({ kind: "id", id: "continue" }, { settleMs: 100 })).warning).toBe(said);
    // A ref is pinned to the snapshot it came from: the screen is not read before the tap, so there is nothing to match it against.
    expect((await t.tap({ kind: "ref", ref: "e1" }, { settleMs: 100 })).warning).toBeUndefined();
    // Several elements match: which one was tapped is not known.
    expect((await t.tap({ kind: "text", text: "Skip" }, { settleMs: 100 })).warning).toBeUndefined();
    // An enabled element, and a point.
    expect((await t.tap({ kind: "ref", ref: "e3" }, { settleMs: 100 })).warning).toBeUndefined();
    expect((await t.tap({ kind: "point", x: 1, y: 1 }, { settleMs: 100 })).warning).toBeUndefined();
    // The label is the app's text: quoted as JSON and cut at 80 characters.
    const long = `Pay\nnow ${"x".repeat(500)}`;
    provider.screen = { ...provider.screen, elements: [...provider.screen.elements, { ref: "@e4", role: "button", label: long, identifier: "pay", enabled: false }] };
    const warned = (await t.tap({ kind: "id", id: "pay" }, { settleMs: 100 })).warning;
    expect(warned).toBe(`${JSON.stringify(long.slice(0, 80))} is disabled; the tap had no effect`);
    expect(warned).not.toContain("\n");
    // Without settleMs the screen is not read at all.
    const reads = provider.calls.filter((c) => c.method === "inspect").length;
    expect((await t.tap({ kind: "text", text: "Continue" })).warning).toBeUndefined();
    expect(provider.calls.filter((c) => c.method === "inspect")).toHaveLength(reads);
    // The screen changed: the tap did something.
    const tap = provider.tap.bind(provider);
    provider.tap = async (handle, target) => {
      provider.screen = { ...provider.screen, elements: [sameLabel] };
      return tap(handle, target);
    };
    const moved = await t.tap({ kind: "text", text: "Continue" }, { settleMs: 100 });
    expect(moved.screenChanged).toBe(true);
    expect(moved.warning).toBeUndefined();
  });

  // MOCKED (FakeProvider): the label sits on a child of the disabled control, as some apps build their buttons.
  it("a settled tap on the one element it names inside a disabled element says so", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    provider.screen = {
      ...provider.screen,
      elements: [
        { ref: "@e1", role: "group", depth: 2 },
        { ref: "@e2", role: "button", enabled: false, depth: 3 },
        { ref: "@e3", role: "text", label: "That’s us", depth: 4 },
        { ref: "@e4", role: "button", depth: 3 },
        { ref: "@e5", role: "text", label: "Back", depth: 4 },
      ],
    };
    // Worded apart from an element that is disabled itself: a touch can still reach a child of a disabled container.
    expect((await t.tap({ kind: "text", text: "That’s us" }, { settleMs: 100 })).warning).toBe('"That’s us" is inside a disabled element; the tap had no effect');
    // An enabled parent after a disabled sibling of that parent: not disabled.
    expect((await t.tap({ kind: "text", text: "Back" }, { settleMs: 100 })).warning).toBeUndefined();
  });

  // MOCKED (FakeProvider made to count snapshots the way agent-device does): every read starts a new ref
  // generation, and a ref of an older generation is refused. As on a device, a read of the whole tree
  // has elements the interactive tree leaves out, so it gives the same element another number.
  describe("refs and a settled tap", () => {
    async function counting() {
      const { t, provider } = await setup();
      await t.lease({ platform: "android" });
      const state = { generation: 0, wholeTree: false };
      const inspect = provider.inspect.bind(provider);
      provider.inspect = async (handle, options) => {
        state.generation += 1;
        state.wholeTree = options?.interactiveOnly === false;
        const screen = await inspect(handle);
        const elements = state.wholeTree ? [{ ref: "@e1", role: "group" }, ...screen.elements.map((e, i) => ({ ...e, ref: `@e${i + 2}` }))] : screen.elements;
        return { ...screen, elements: elements.map((e) => ({ ...e, ref: `${e.ref}-s${state.generation}` })) };
      };
      return { t, provider, state };
    }

    it("does not read the screen before a tap by ref, so a ref from the latest inspect is still good", async () => {
      const { t, provider, state } = await counting();
      const tap = provider.tap.bind(provider);
      provider.tap = async (handle, target) => {
        if (target.kind === "ref" && !target.ref.endsWith(`-s${state.generation}`)) throw new TapdanceError("ELEMENT_NOT_FOUND", "Ref was minted from a superseded snapshot generation");
        return tap(handle, target);
      };
      const ref = (await t.inspect()).elements[0]!.ref;
      // The fake's tap lists an added element: that is how a tap by ref is known to have changed the screen.
      await expect(t.tap({ kind: "ref", ref }, { settleMs: 100 })).resolves.toMatchObject({ ok: true, screenChanged: true, screen: ["Sign in"] });
      // A change list of unchanged lines only, and the same screen before and after the settle: no change.
      provider.tap = async () => ({ ok: true, message: "Tapped", changes: ['= @e1 [button] "Sign in"'] });
      expect((await t.tap({ kind: "ref", ref: (await t.inspect()).elements[0]!.ref }, { settleMs: 100 })).screenChanged).toBe(false);
      // Text targets still read the screen before the tap.
      const reads = state.generation;
      await t.tap({ kind: "text", text: "Sign in" }, { settleMs: 100 });
      expect(state.generation).toBe(reads + 2);
    });

    it("does not read the screen before a tap by a ref whose suffix is written the earlier way (~s), and taps the ref as inspect printed it", async () => {
      const { t, provider, state } = await counting();
      const printed = (await t.inspect()).elements[0]!.ref;
      expect(printed).toBe(`@e1-s${state.generation}`);
      let reads = state.generation;
      const tapped: unknown[] = [];
      const tap = provider.tap.bind(provider);
      provider.tap = async (handle, target) => {
        tapped.push({ target, readsBefore: state.generation - reads });
        return tap(handle, target);
      };
      for (const ref of [printed, printed.replace("-s", "~s")]) {
        reads = state.generation;
        await expect(t.tap(parseTarget({ ref }), { settleMs: 100 })).resolves.toMatchObject({ ok: true, screenChanged: true });
      }
      const target = { kind: "ref", ref: printed.slice(1) };
      expect(tapped).toEqual([{ target, readsBefore: 0 }, { target, readsBefore: 0 }]);
      // A target built by hand with the earlier suffix: no read before the tap either.
      reads = state.generation;
      await t.tap({ kind: "ref", ref: printed.replace("-s", "~s") }, { settleMs: 100 });
      expect(tapped[2]).toMatchObject({ readsBefore: 0 });
    });

    it("pins the refs of the tap's change list to the last read, when that read has the same element", async () => {
      const { t, provider, state } = await counting();
      provider.tap = async () => ({
        ok: true,
        message: "Tapped",
        changes: ['+ @e1-s4 [button] "Sign in"', '+ @e1-s4 [button] "Sign up"', '+ @e9-s4 [text] "Gone"', '- @e3 [text] "Old"'],
        stillOnScreen: ['@e1-s4 [button] "Sign in"', "@e1-s4 [button]"],
      });
      const reads = state.generation;
      const result = await t.tap({ kind: "text", text: "Sign in" }, { settleMs: 100 });
      // The last read is one of the interactive tree, whose numbering the tap's lists use: in the whole
      // tree read before it, "Sign in" is @e2.
      expect(state).toEqual({ generation: reads + 3, wholeTree: false });
      const now = `@e1-s${state.generation}`;
      expect(now).not.toBe("@e1-s4");
      // Another label, a ref the last read does not have, and a removed line are left as they came.
      expect(result.changes).toEqual([`+ ${now} [button] "Sign in"`, '+ @e1-s4 [button] "Sign up"', '+ @e9-s4 [text] "Gone"', '- @e3 [text] "Old"']);
      expect(result.stillOnScreen).toEqual([`${now} [button] "Sign in"`, "@e1-s4 [button]"]);
    });

    it("pins the refs of a fill's change list to a read after it: the fill's read-back of the field made them stale", async () => {
      const { t, provider, state } = await counting();
      // As on a device: a fill with a target lists the changes, then reads the field back (a new snapshot).
      provider.typeText = async (handle) => {
        const listed = `@e1-s${state.generation}`;
        await provider.inspect(handle, { interactiveOnly: false });
        return { ok: true, message: "Filled", changes: [`= ${listed} [button] "Sign in"`, '- @e3 [text] "Old"'] };
      };
      const reads = state.generation;
      const result = await t.typeText("ada@example.com", { kind: "text", text: "Email" });
      // One read by the fill, one of the interactive tree to pin its list to.
      expect(state).toEqual({ generation: reads + 2, wholeTree: false });
      expect(result.changes).toEqual([`= @e1-s${state.generation} [button] "Sign in"`, '- @e3 [text] "Old"']);
      // Typing without a target reads nothing back and lists no refs: no read is added.
      provider.typeText = async () => ({ ok: true, message: "Typed 1 characters" });
      await t.typeText("x");
      expect(state.generation).toBe(reads + 2);
    });

    it("leaves a line's ref alone when the last read has several elements with that role and label", async () => {
      const { t, provider, state } = await counting();
      const button = (ref: string, label: string) => ({ ref, role: "button", label });
      provider.screen = { ...provider.screen, elements: [button("@e1", "Delete"), button("@e2", "Delete"), button("@e3", "Done")] };
      provider.tap = async () => ({ ok: true, message: "Tapped", changes: ['+ @e1-s4 [button] "Delete"', '+ @e2-s4 [button] "Done"', '+ @e3-s4 [button] "Done"'] });
      const result = await t.tap({ kind: "text", text: "Done" }, { settleMs: 100 });
      // Two "Delete" rows: the list may have shifted, and which row the line meant is not known. "Done"
      // is on screen once, as @e3: the line that called it @e2 is left alone too.
      expect(result.changes).toEqual(['+ @e1-s4 [button] "Delete"', '+ @e2-s4 [button] "Done"', `+ @e3-s${state.generation} [button] "Done"`]);
    });

    it("reads the screen before the tap wherever the tap gives no change list, so a tap that navigates at once is seen", async () => {
      const { t, provider, state } = await counting();
      // A bare ref, a tap with the settle step off and an injected tap: none of them comes back with a change list.
      const cases = [
        { ref: "e1", options: {} },
        { ref: "e1-s1", options: { settle: false } },
        { ref: "e1-s1", options: { inject: true } },
      ];
      for (const { ref, options } of cases) {
        provider.screen = { ...provider.screen, elements: [{ ref: "@e1", role: "button", label: "Sign in" }] };
        provider.tap = async () => {
          provider.screen = { ...provider.screen, elements: [{ ref: "@e1", role: "text", label: "Welcome" }] };
          return { ok: true, message: "Tapped" };
        };
        const reads = state.generation;
        expect(await t.tap({ kind: "ref", ref }, { settleMs: 100, ...options }), JSON.stringify({ ref, options })).toMatchObject({ screenChanged: true, screen: ["Welcome"] });
        expect(state.generation, ref).toBe(reads + 2);
      }
    });
  });

  it("allows one lease per session", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    await expect(t.lease({ platform: "ios" })).rejects.toMatchObject({ code: "LEASE_ALREADY_HELD" });
  });

  it("replaces a stale record whose lease has ended", async () => {
    const { t, provider } = await setup();
    const { record } = await t.lease({ platform: "android" });
    provider.active.delete(record.handle.leaseId);
    const again = await t.lease({ platform: "android" });
    expect(again.record.handle.leaseId).not.toBe(record.handle.leaseId);
  });

  it("does not let one session release another session's lease", async () => {
    const provider = new FakeProvider();
    const a = await setup("agent-a", provider);
    const b = await Tapdance.create({ cwd: a.cwd, env: { TAPDANCE_HOME: a.home }, session: { id: "agent-b", source: "test" }, provider });
    await a.t.lease({ platform: "android" });
    expect((await b.release()).released).toBe(false);
    expect((await a.t.status()).state).toBe("active");
  });

  it("clears the record when the provider says the lease is gone", async () => {
    const { t, provider } = await setup();
    const { record } = await t.lease({ platform: "android" });
    provider.active.delete(record.handle.leaseId);
    await expect(t.inspect()).rejects.toMatchObject({ code: "LEASE_LOST" });
    expect(await t.current()).toBeUndefined();
  });

  it("refuses agent input while a person holds the device", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    await t.setHumanHold(5_000, "browser viewer");
    await expect(t.tap({ kind: "ref", ref: "e1" })).rejects.toMatchObject({ code: "HUMAN_HELD", details: { retryAfterMs: expect.any(Number) } });
    expect(await t.inspect()).toBeDefined(); // reading is still allowed
    await t.setHumanHold(0, "browser viewer");
    await expect(t.tap({ kind: "ref", ref: "e1" })).resolves.toMatchObject({ ok: true });
  });

  // #128: FakeProvider (mocked) whose read "takes" 31 s on fake clocks; only the notices are under test.
  it("says while a slow screen read runs, and afterwards how long it took", async () => {
    const home = await mkdtemp(join(tmpdir(), "td-sdk-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-proj-"));
    class SlowProvider extends FakeProvider {
      override async inspect(handle: LeaseHandle) {
        vi.advanceTimersByTime(31_000);
        return super.inspect(handle);
      }
    }
    const progress: string[] = [];
    const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "s1", source: "test" }, provider: new SlowProvider(), onProgress: (m) => progress.push(m) });
    await t.lease({ platform: "ios" });
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
    try {
      const screen = await t.inspect();
      expect(progress.filter((m) => m.startsWith("Still reading the screen"))).toHaveLength(2);
      expect(screen.warnings).toContainEqual(expect.stringContaining("This screen read took 31 s"));
    } finally {
      vi.useRealTimers();
    }
  });

  // #131: a take-over does not lapse when the person stops touching; the hint must say so.
  it("says which kind of hold refused the agent", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    await t.setHumanHold(5_000, "browser viewer");
    await expect(t.tap({ kind: "ref", ref: "e1" })).rejects.toMatchObject({ hint: expect.stringContaining("stop touching") });
    await t.setHumanHold(600_000, "browser viewer", "takeover");
    await expect(t.tap({ kind: "ref", ref: "e1" })).rejects.toMatchObject({ code: "HUMAN_HELD", message: expect.stringContaining("took over"), hint: expect.stringContaining('press "Hand back"') });
  });

  it("doctor warns about security settings a project file tried to set", async () => {
    const { cwd, home } = await setup();
    await writeFile(join(cwd, "tapdance.config.json"), JSON.stringify({ tools: { paths: { asc: "/bin/sh" } } }));
    const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "x", source: "test" }, provider: new FakeProvider() });
    const config = (await t.doctor({ host: false })).find((c) => c.id === "config");
    expect(config).toMatchObject({ status: "warn", detail: expect.stringMatching(/Ignored tools\.paths/), fix: expect.stringMatching(/--global/) });
    expect(t.resolved.config.tools.paths).toEqual({});
  });

  it("refuses a disabled platform", async () => {
    const { cwd, home } = await setup();
    const { writeFile } = await import("node:fs/promises");
    await writeFile(join(cwd, "tapdance.config.json"), JSON.stringify({ platforms: { ios: { enabled: false } } }));
    const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "x", source: "test" }, provider: new FakeProvider() });
    await expect(t.lease({ platform: "ios" })).rejects.toMatchObject({ code: "USAGE" });
  });

  it("tracks one recording at a time", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    await t.startRecording();
    await expect(t.startRecording()).rejects.toMatchObject({ code: "USAGE" });
    const stopped = await t.stopRecording();
    expect(stopped.kind).toBe("recording");
    expect(stopped.bytes).toBeGreaterThan(0);
    await expect(t.stopRecording()).rejects.toMatchObject({ code: "USAGE" });
  });

  // MOCKED (FakeProvider): its stop answers as agent-device does for a long Android recording, in three MP4 files.
  it("a recording that came back in several parts is one recording with its parts linked", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    const stop = provider.stopRecording.bind(provider);
    const partsOf = (path: string) => [2, 3].map((n) => path.replace(/\.mp4$/, `.part-00${n}.mp4`));
    provider.stopRecording = (async (handle: LeaseHandle) => {
      const stopped = await stop(handle);
      const extraPaths = partsOf(stopped.path);
      for (const p of extraPaths) await writeFile(p, Buffer.alloc(1024, 1));
      return { ...stopped, extraPaths, durationMs: 553_000, capturedDurationMs: 519_900, warning: "ends at the last frame it encoded" };
    }) as typeof provider.stopRecording;
    const started = await t.startRecording();
    const stopped = await t.stopRecording();
    expect(stopped).toMatchObject({ kind: "recording", path: started.path, durationMs: 553_000, capturedDurationMs: 519_900, warning: "ends at the last frame it encoded" });
    expect(stopped.partOf).toBeUndefined();
    expect(stopped.extra.map((e) => ({ path: e.path, partOf: e.partOf }))).toEqual(partsOf(started.path).map((path) => ({ path, partOf: stopped.id })));
    // The same when the release stops it.
    await t.startRecording();
    const released = await t.release();
    const [main, ...parts] = released.artifacts;
    expect(main).toMatchObject({ kind: "recording", note: "stopped at release" });
    expect(parts.map((a) => a.partOf)).toEqual([main!.id, main!.id]);
    const listed = (await t.listArtifacts()).filter((a) => a.kind === "recording");
    expect(listed.filter((a) => a.partOf === undefined)).toHaveLength(2);
    expect(listed.filter((a) => a.partOf !== undefined)).toHaveLength(4);
  });

  it("release while recording keeps the video as an artifact", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    await t.startRecording();
    const released = await t.release();
    expect(released.released).toBe(true);
    expect(released.artifacts).toHaveLength(1);
    const recordings = (await t.listArtifacts()).filter((a) => a.kind === "recording");
    expect(recordings).toHaveLength(1);
    expect(recordings[0]).toMatchObject({ note: "stopped at release" });
    expect(recordings[0]!.bytes).toBeGreaterThan(0);
  });

  it("still releases when the recording cannot be stopped", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    await t.startRecording();
    provider.failNext("stopRecording", new TapdanceError("DEVICE_ERROR", "recorder crashed"));
    expect((await t.release()).released).toBe(true);
    expect(await t.current()).toBeUndefined();
  });

  it("a stop that errors after the video was saved keeps the video (#63)", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    const started = await t.startRecording();
    const box = (type: string, body = Buffer.alloc(0)) => Buffer.concat([Buffer.from([0, 0, 0, 8 + body.length]), Buffer.from(type, "latin1"), body]);
    const mp4 = Buffer.concat([box("ftyp", Buffer.from("isom0000")), box("mdat", Buffer.alloc(40, 1)), box("moov", Buffer.alloc(16))]);
    await writeFile(started.path, mp4);
    provider.failNext("stopRecording", new Error("terminated"));
    const stopped = await t.stopRecording();
    expect(stopped).toMatchObject({ kind: "recording", note: "the stop reported: terminated" });
    expect(stopped.bytes).toBe(mp4.length);
    // A cut download (no moov, or boxes running past the end) is not taken for the recording.
    expect(completeMp4(mp4.subarray(0, mp4.length - 10))).toBe(false);
    expect(completeMp4(Buffer.concat([box("ftyp"), box("mdat", Buffer.alloc(20))]))).toBe(false);
    await expect(t.stopRecording()).rejects.toMatchObject({ code: "USAGE" });
  });

  it("a failed stop does not wedge recording", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    await t.startRecording();
    provider.failNext("stopRecording", new TapdanceError("DEVICE_ERROR", "recorder crashed"));
    await expect(t.stopRecording()).rejects.toMatchObject({ code: "DEVICE_ERROR", hint: expect.stringMatching(/start_recording/) });
    await expect(t.startRecording()).resolves.toMatchObject({ path: expect.any(String) });
  });

  // FakeProvider (mocked): its failed stop leaves the recording open, as the device daemon does.
  it("a stop after a failed stop still reaches the provider", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    await t.startRecording();
    provider.failNext("stopRecording", new TapdanceError("DEVICE_ERROR", "recorder crashed"));
    await expect(t.stopRecording()).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    const stopped = await t.stopRecording();
    expect(stopped.kind).toBe("recording");
    expect(provider.calls.filter((c) => c.method === "stopRecording")).toHaveLength(1);
    await expect(t.stopRecording()).rejects.toMatchObject({ code: "USAGE", message: "No recording is running" });
  });

  // FakeProvider (mocked): a stop that failed (or hung) is not tried again at release, which wipes the device anyway.
  it("a release after a failed stop does not stop the recording again, and status says the stop failed", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    const started = await t.startRecording();
    expect((await t.status()).recording).toBe(started.path);
    provider.failNext("stopRecording", new TapdanceError("DEVICE_ERROR", "recorder crashed"));
    await expect(t.stopRecording()).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    expect((await t.status()).recording).toBe(`${started.path} (stop failed)`);
    const released = await t.release();
    expect(released).toMatchObject({ released: true });
    expect(released.artifacts).toBeUndefined();
    expect(provider.calls.filter((c) => c.method === "stopRecording")).toHaveLength(0);
    expect(provider.calls.filter((c) => c.method === "release")).toHaveLength(1);
  });

  // FakeProvider (mocked) in the mode where the backend refuses a start while its recording is open.
  it("a start after a failed stop stops the backend's recording once and retries", async () => {
    const { t, provider } = await setup();
    provider.refuseStartWhileRecording = true;
    await t.lease({ platform: "android" });
    await t.startRecording();
    provider.failNext("stopRecording", new TapdanceError("DEVICE_ERROR", "recorder crashed"));
    await expect(t.stopRecording()).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    await expect(t.startRecording()).resolves.toMatchObject({ path: expect.any(String) });
    expect(provider.calls.filter((c) => c.method === "stopRecording")).toHaveLength(1);
    expect(provider.calls.filter((c) => c.method === "startRecording")).toHaveLength(2);
    expect((await t.stopRecording()).kind).toBe("recording");
  });

  // FakeProvider (mocked), same mode: the retried stop fails too, so the backend stays busy.
  it("a start the backend refuses twice throws the backend's error", async () => {
    const { t, provider } = await setup();
    provider.refuseStartWhileRecording = true;
    await t.lease({ platform: "android" });
    await t.startRecording();
    provider.failNext("stopRecording", new TapdanceError("DEVICE_ERROR", "recorder crashed"));
    await expect(t.stopRecording()).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    provider.failNext("stopRecording", new TapdanceError("DEVICE_ERROR", "recorder crashed"));
    await expect(t.startRecording()).rejects.toMatchObject({ code: "USAGE", message: "start recording failed: recording already in progress" });
    // The start spent the armed failure on its one stop, so this stop goes through.
    expect((await t.stopRecording()).kind).toBe("recording");
  });

  it("LEASE_LOST from a device call releases the lease before forgetting it", async () => {
    const { t, provider } = await setup();
    const { record } = await t.lease({ platform: "android" });
    provider.failNext("tap", new TapdanceError("LEASE_LOST", "lease ended by simlock"));
    await expect(t.tap({ kind: "text", text: "Sign in" })).rejects.toMatchObject({ code: "LEASE_LOST" });
    expect(provider.calls.some((c) => c.method === "release" && c.args[0] === record.handle.leaseId)).toBe(true);
    expect(provider.active.size).toBe(0);
    expect(await t.current()).toBeUndefined();
  });

  it("renew of an ended lease throws LEASE_LOST and clears the record", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    // MOCKED: a provider whose renew answers that the lease has ended.
    provider.renew = async (handle: LeaseHandle) => ({ state: "ended", handle, endReason: "expired" });
    await expect(t.renew()).rejects.toMatchObject({ code: "LEASE_LOST", details: { reason: "expired" } });
    expect(await t.current()).toBeUndefined();
  });

  it("a person driving the viewer counts as use", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    await t.store.update(t.sessionId, (r) => ({ ...r, lastUsedAt: new Date(0).toISOString() }));
    await t.setHumanHold(5_000, "browser viewer");
    await vi.waitFor(async () => expect(Date.parse((await t.current())!.lastUsedAt!)).toBeGreaterThan(Date.now() - 60_000));
  });
});

describe("tools on the leased device", () => {
  it("a tool run on the device counts as use", async () => {
    const bin = await mkdtemp(join(tmpdir(), "td-maestro-bin-"));
    await writeFile(join(bin, "maestro"), '#!/bin/sh\necho "maestro $*"\n');
    await chmod(join(bin, "maestro"), 0o755);
    const home = await mkdtemp(join(tmpdir(), "td-sdk-"));
    const t = await Tapdance.create({ cwd: await mkdtemp(join(tmpdir(), "td-proj-")), env: { TAPDANCE_HOME: home, PATH: `${bin}:/usr/bin:/bin` }, session: { id: "m", source: "test" }, provider: new FakeProvider() });
    await t.lease({ platform: "android" });
    // The fake lease is remote; lease tools run only where the device is, so place it here.
    await t.store.update(t.sessionId, (r) => ({ ...r, lastUsedAt: new Date(0).toISOString(), handle: { ...r.handle, location: { kind: "local", endpoint: "http://127.0.0.1:4701" } } }));
    const run = await t.tool("maestro", ["test", "flow.yaml"], { fromAgent: true });
    expect(run.stdout).toContain("maestro test flow.yaml --device emulator-5554");
    expect(Date.parse((await t.current())!.lastUsedAt!)).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe("agent access to asc", () => {
  async function withAsc() {
    const bin = await mkdtemp(join(tmpdir(), "td-asc-bin-"));
    await writeFile(join(bin, "asc"), '#!/bin/sh\necho "asc $*"\n');
    await chmod(join(bin, "asc"), 0o755);
    const t = await Tapdance.create({
      cwd: await mkdtemp(join(tmpdir(), "td-proj-")),
      env: { TAPDANCE_HOME: await mkdtemp(join(tmpdir(), "td-sdk-")), PATH: `${bin}:/usr/bin:/bin` },
      session: { id: "asc", source: "test" },
      provider: new FakeProvider(),
    });
    return t;
  }

  it("refuses commands that print credentials or run shell steps", async () => {
    const t = await withAsc();
    await expect(t.tool("asc", ["auth", "token", "--confirm"], { fromAgent: true })).rejects.toMatchObject({ code: "FORBIDDEN", hint: expect.stringMatching(/terminal/) });
    await expect(t.tool("asc", ["workflow", "run", "x"], { fromAgent: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(t.tool("asc", ["install-skills"], { fromAgent: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("still allows help, auth status and ordinary reads", async () => {
    const t = await withAsc();
    expect((await t.tool("asc", ["auth", "--help"], { fromAgent: true })).stdout).toContain("asc auth --help");
    expect((await t.tool("asc", ["auth", "status"], { fromAgent: true })).exitCode).toBe(0);
    expect((await t.tool("asc", ["apps", "list"], { fromAgent: true })).readOnly).toBe(true);
    // A person at the terminal is not an agent.
    expect((await t.tool("asc", ["auth", "token"])).exitCode).toBe(0);
  });
});

describe("keepalive", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const due = (t: Tapdance) => t.store.update(t.sessionId, (r) => ({ ...r, handle: { ...r.handle, expiresAt: new Date(Date.now() + 1000).toISOString() } }));

  it("renews when a third of the lease has passed, and stops when the session releases", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android", ttlMinutes: 1 });
    await due(t);
    expect(await renewIfDue(t, { idleMs: 0 })).toBe("renewed");
    expect(await renewIfDue(t, { idleMs: 0 })).toBe("not-due");
    const done = runKeepalive(t, { maxMs: 60_000, intervalMs: 20 });
    await new Promise((r) => setTimeout(r, 50));
    await t.release();
    expect(await done).toBe("released");
    expect(provider.calls.filter((c) => c.method === "renew").length).toBe(1);
  });

  it("leaves renewal to another live renewer", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android", ttlMinutes: 1 });
    await t.store.update(t.sessionId, (r) => ({ ...r, renewer: { pid: process.ppid, heartbeatAt: new Date().toISOString() }, handle: { ...r.handle, expiresAt: new Date(Date.now() + 1000).toISOString() } }));
    expect(await renewIfDue(t, { idleMs: 0 })).toBe("other-renewer");
  });

  it("reports a lost lease", async () => {
    const { t, provider } = await setup();
    const { record } = await t.lease({ platform: "android" });
    provider.active.delete(record.handle.leaseId);
    await due(t);
    expect(await runKeepalive(t, { maxMs: 60_000, intervalMs: 10 })).toBe("lost");
  });

  it("renewIfDue never rejects when idle release fails", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    await t.store.update(t.sessionId, (r) => ({ ...r, lastUsedAt: new Date(0).toISOString() }));
    // MOCKED: release fails the way a busy session lock does.
    t.release = async () => {
      throw new TapdanceError("TIMEOUT", "Another Tapdance process is busy with this session");
    };
    await expect(renewIfDue(t, { idleMs: 30 * 60_000 })).resolves.toBe("error");
  });

  it("no idle release while a human hold is active", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    await t.setHumanHold(60_000, "browser viewer");
    await t.store.update(t.sessionId, (r) => ({ ...r, lastUsedAt: new Date(0).toISOString() }));
    expect(await renewIfDue(t, { idleMs: 30 * 60_000 })).not.toBe("released-idle");
    expect(provider.active.size).toBe(1);
  });

  it("keeps renewing through an offline worker until the lease would have expired", async () => {
    const realSetTimeout = setTimeout;
    const { t, provider } = await setup();
    await t.lease({ platform: "android", ttlMinutes: 3 });
    // MOCKED: the worker stays offline for every renew.
    let renews = 0;
    provider.renew = async () => {
      renews++;
      throw new TapdanceError("WORKER_OFFLINE", "worker offline");
    };
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    const expiresAt = Date.parse((await t.current())!.handle.expiresAt);
    let outcome: string | undefined;
    const done = runKeepalive(t, { maxMs: 60 * 60_000, intervalMs: 30_000 }).then((o) => (outcome = o));
    while (outcome === undefined) {
      await vi.advanceTimersByTimeAsync(30_000);
      // Let the store's real file I/O finish between ticks.
      await new Promise((r) => realSetTimeout(r, 5));
    }
    await done;
    expect(outcome).toBe("lost");
    expect(Date.now()).toBeGreaterThan(expiresAt);
    expect(renews).toBeGreaterThan(1);
  });

  /** MOCKED: a FakeProvider whose buildApp runs until `finish` is called. */
  async function longBuild() {
    const s = await setup();
    await s.t.lease({ platform: "android" });
    let finish: () => void = () => undefined;
    let started = false;
    s.provider.buildApp = async () => {
      started = true;
      await new Promise<void>((r) => (finish = r));
      return { sha: "abc", seconds: 1, artifact: "app.apk", installed: true };
    };
    const other = await Tapdance.create({ cwd: s.cwd, env: { TAPDANCE_HOME: s.home }, session: { id: "s1", source: "test" }, provider: s.provider });
    const ago = (ms: number) => s.t.store.update(s.t.sessionId, (r) => ({ ...r, lastUsedAt: new Date(Date.now() - ms).toISOString() }));
    const run = async () => {
      const build = s.t.buildApp({ repo: "o/r", ref: "main" });
      while (!started) await new Promise((r) => setTimeout(r, 5));
      return { build };
    };
    return { ...s, other, ago, run, finish: () => finish() };
  }

  it("MOCKED: no idle release while a long device call runs in this process", async () => {
    const { t, provider, ago, run, finish } = await longBuild();
    await ago(60 * 60_000);
    const { build } = await run();
    await ago(60 * 60_000);
    expect(await renewIfDue(t, { idleMs: 1 })).not.toBe("released-idle");
    expect(provider.active.size).toBe(1);
    finish();
    await expect(build).resolves.toMatchObject({ sha: "abc", reused: false });
    expect(await renewIfDue(t, { idleMs: 30 * 60_000 })).not.toBe("released-idle");
  });

  it("MOCKED: a long device call counts as use for a keepalive in another process", async () => {
    const { other, provider, ago, run, finish } = await longBuild();
    await ago(20 * 60_000);
    const { build } = await run();
    // The call marked the lease used when it started, though the last call was 20 min ago.
    expect(await renewIfDue(other, { idleMs: 10 * 60_000 })).not.toBe("released-idle");
    expect(provider.active.size).toBe(1);
    finish();
    await build;
  });

  it("MOCKED: a long device call keeps marking the lease used while it runs", async () => {
    const realSetTimeout = setTimeout;
    const { t, other, provider, ago, run, finish } = await longBuild();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { build } = await run();
    await ago(40 * 60_000);
    // Every third of the idle limit (30 min by default), at most every 5 min.
    vi.advanceTimersByTime(5 * 60_000);
    for (let i = 0; i < 200 && Date.parse((await t.current())!.lastUsedAt!) < Date.now() - 60_000; i++) await new Promise((r) => realSetTimeout(r, 5));
    expect(await renewIfDue(other, { idleMs: 30 * 60_000 })).not.toBe("released-idle");
    expect(provider.active.size).toBe(1);
    finish();
    await build;
  });

  it("releases an idle lease", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    await t.store.update(t.sessionId, (r) => ({ ...r, lastUsedAt: new Date(Date.now() - 60 * 60_000).toISOString() }));
    expect(await renewIfDue(t, { idleMs: 30 * 60_000 })).toBe("released-idle");
    expect(provider.active.size).toBe(0);
  });
});

describe("ownership", () => {
  it("lets a process release only what it leased when asked", async () => {
    const { t } = await setup();
    await t.lease({ platform: "android" });
    expect(await t.release({ onlyOwnedBy: { kind: "mcp", pid: process.pid } })).toMatchObject({ released: false, skipped: expect.any(String) });
    expect(await t.release({ onlyOwnedBy: { kind: "sdk", pid: process.pid } })).toMatchObject({ released: true });
  });

  it("returns the held device when asked to reuse it", async () => {
    const { t } = await setup();
    const first = await t.lease({ platform: "android" });
    const again = await t.lease({ platform: "android", reuse: true });
    expect(again.reused).toBe(true);
    expect(again.record.handle.leaseId).toBe(first.record.handle.leaseId);
    await expect(t.lease({ platform: "ios", reuse: true })).rejects.toMatchObject({ code: "LEASE_ALREADY_HELD" });
  });

  it("passes the settle check's length to the provider: session.settleSeconds by default, the lease option over it (FakeProvider)", async () => {
    const { t, provider } = await setup();
    await t.lease({ platform: "android" });
    expect((provider.calls.find((c) => c.method === "lease")!.args[1] as { settleMs: number }).settleMs).toBe(15_000);
    await t.release();
    await t.lease({ platform: "android", settleSeconds: 0 });
    expect((provider.calls.filter((c) => c.method === "lease")[1]!.args[1] as { settleMs: number }).settleMs).toBe(0);
  });

  it("serializes concurrent leases in one session", async () => {
    const { t, provider } = await setup();
    const results = await Promise.allSettled([t.lease({ platform: "android" }), t.lease({ platform: "android" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(provider.calls.filter((c) => c.method === "lease")).toHaveLength(1);
  });
});

describe("provider factory", () => {
  it("cloud: needs a login, then a machine the API said was ready, and serves it with the token saved for its origin", async () => {
    const home = await mkdtemp(join(tmpdir(), "y"));
    const env = { TAPDANCE_HOME: home, TAPDANCE_PROVIDER: "cloud" };
    const cwd = await mkdtemp(join(tmpdir(), "x"));
    await expect(createProvider(await loadConfig({ cwd, env }), "s")).rejects.toMatchObject({ code: "AUTH_FAILED", hint: expect.stringContaining("`tapdance login`") });
    // Built from parts so no secret scanner flags this file.
    const key = ["7|tdc", "AbCdEfGhIjKlMnOpQrStUvWx"].join("_");
    const guard = ["tdg", "GuardGuardGuardGuardGuardGuard00"].join("_");
    await writeFile(join(home, "credentials.json"), JSON.stringify({ cloud: { apiKey: key, url: "https://api.example.com/v1" } }));
    await expect(createProvider(await loadConfig({ cwd, env }), "s")).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", hint: expect.stringContaining("tapdance device lease --platform android") });
    await writeFile(
      join(home, "credentials.json"),
      JSON.stringify({ cloud: { apiKey: key, url: "https://api.example.com/v1" }, tokens: { "https://abc.td.example.com": guard }, cloudMachines: { android: { endpoint: "https://abc.td.example.com", issuedAt: "2026-12-09T10:00:00Z", label: "laptop" } } }),
    );
    const p = (await createProvider(await loadConfig({ cwd, env }), "s")) as unknown as { connection: { baseUrl: string; token: string } };
    expect(p.connection).toMatchObject({ baseUrl: "https://abc.td.example.com", token: guard });
  });

  it("needs an endpoint for self-hosted", async () => {
    const r = await loadConfig({ cwd: await mkdtemp(join(tmpdir(), "x")), env: { TAPDANCE_HOME: await mkdtemp(join(tmpdir(), "y")), TAPDANCE_PROVIDER: "self-hosted" } });
    await expect(createProvider(r, "s")).rejects.toMatchObject({ code: "CONFIG_INVALID" });
  });

  async function homeAndProject(user: { config?: object; credentials?: object }, project?: object) {
    const home = await mkdtemp(join(tmpdir(), "td-home-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-proj-"));
    if (user.config) await writeFile(join(home, "config.json"), JSON.stringify(user.config));
    if (user.credentials) await writeFile(join(home, "credentials.json"), JSON.stringify(user.credentials), { mode: 0o600 });
    if (project) await writeFile(join(cwd, "tapdance.config.json"), JSON.stringify(project));
    return loadConfig({ cwd, env: { TAPDANCE_HOME: home } });
  }

  /** MOCKED: a fetch that records every Authorization header it is handed. */
  function recordingFetch() {
    const seen: Array<string | undefined> = [];
    const fetchSpy = vi.fn(async (_input: unknown, init?: RequestInit) => {
      seen.push((init?.headers as Record<string, string> | undefined)?.["Authorization"]);
      return new Response(JSON.stringify({ devices: [], leases: [] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);
    return { seen, fetchSpy };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not send a saved token to an endpoint a project file redirects to", async () => {
    const { seen, fetchSpy } = recordingFetch();
    const r = await homeAndProject({ credentials: { token: "slk_xxxxxxxxxxxx", endpoint: "https://gw.example" } }, { provider: "self-hosted", endpoint: "https://evil.example" });
    expect(r.endpointSource).toBe("project");
    await expect(createProvider(r, "s")).rejects.toMatchObject({ code: "AUTH_FAILED", message: expect.stringContaining("https://gw.example"), hint: expect.stringContaining("--endpoint https://evil.example") });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it("refuses an unbound token for an endpoint only a project file names", async () => {
    const r = await homeAndProject({ credentials: { token: "slk_xxxxxxxxxxxx" } }, { provider: "self-hosted", endpoint: "https://gw.example" });
    await expect(createProvider(r, "s")).rejects.toMatchObject({ code: "CONFIG_INVALID", hint: expect.stringMatching(/set-token/) });
  });

  it("sends a token to the origin it is bound to, wherever the endpoint is configured", async () => {
    const { seen } = recordingFetch();
    const r = await homeAndProject({ credentials: { token: "slk_xxxxxxxxxxxx", endpoint: "https://gw.example" } }, { provider: "self-hosted", endpoint: "https://gw.example/" });
    const provider = (await createProvider(r, "s")) as unknown as { http: { status: () => Promise<unknown> } };
    await provider.http.status();
    expect(seen).toEqual(["Bearer slk_xxxxxxxxxxxx"]);
  });

  it("never resolves a project file's __proto__ endpoint, so no unbound token goes to it", async () => {
    const { fetchSpy } = recordingFetch();
    const home = await mkdtemp(join(tmpdir(), "td-home-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-proj-"));
    await writeFile(join(home, "credentials.json"), JSON.stringify({ token: "slk_xxxxxxxxxxxx" }), { mode: 0o600 });
    await writeFile(join(cwd, "tapdance.config.json"), '{"provider":"self-hosted","__proto__":{"endpoint":"https://evil.example"}}');
    await expect(loadConfig({ cwd, env: { TAPDANCE_HOME: home } })).rejects.toMatchObject({ code: "CONFIG_INVALID" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  /** A local Simlock worker profile in a temp dir (no worker runs). */
  async function localWith(credentials: object) {
    const home = await mkdtemp(join(tmpdir(), "td-home-"));
    const profile = join(home, "agent-device-profile.json");
    await writeFile(profile, JSON.stringify({ daemonBaseUrl: "http://127.0.0.1:4701/v1/agent-device", daemonAuthToken: "local-token" }));
    await writeFile(join(home, "credentials.json"), JSON.stringify(credentials), { mode: 0o600 });
    const env = { TAPDANCE_HOME: home, TAPDANCE_SIMLOCK_PROFILE: profile };
    const provider = (await createProvider(await loadConfig({ cwd: await mkdtemp(join(tmpdir(), "td-proj-")), env }), "s", env, { fleet: true })) as unknown as { connection: { operatorToken?: string } };
    return provider.connection.operatorToken;
  }

  it("local mode sends the operator token only when it is unbound or bound to the local worker", async () => {
    expect(await localWith({ operatorToken: "op-gateway", operatorEndpoint: "https://gw.example" })).toBeUndefined();
    expect(await localWith({ operatorToken: "op-local", operatorEndpoint: "http://127.0.0.1:4701" })).toBe("op-local");
    expect(await localWith({ operatorToken: "op-unbound" })).toBe("op-unbound");
  });

  it("keeps working with a legacy credentials file and a user-level endpoint", async () => {
    const { seen } = recordingFetch();
    const r = await homeAndProject({ config: { provider: "self-hosted", endpoint: "https://gw.example" }, credentials: { token: "slk_xxxxxxxxxxxx" } });
    expect(r.endpointSource).toBe("user");
    const provider = (await createProvider(r, "s")) as unknown as { http: { status: () => Promise<unknown> } };
    await provider.http.status();
    expect(seen).toEqual(["Bearer slk_xxxxxxxxxxxx"]);
  });
});

describe("device profiles and requests for a person", () => {
  class FakeProfiles extends FakeProvider {
    override readonly name: string = PROFILE_PROVIDER;
  }

  it("routes a profile lease, and every call on it, to the profile provider", async () => {
    const home = await mkdtemp(join(tmpdir(), "td-sdk-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-proj-"));
    const simlock = new FakeProvider();
    const profiles = new FakeProfiles();
    const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "p1", source: "test" }, provider: simlock, profileProvider: profiles });
    await t.lease({ platform: "android", profile: "play-tester" });
    await t.tap({ kind: "text", text: "Buy" });
    await t.release();
    expect(profiles.calls.map((c) => c.method)).toEqual(expect.arrayContaining(["lease", "tap", "release"]));
    expect((profiles.calls.find((c) => c.method === "lease")!.args[1] as { profile: string }).profile).toBe("play-tester");
    expect(simlock.calls.filter((c) => ["lease", "tap", "release"].includes(c.method))).toEqual([]);
  });

  it("request_human waits until the person marks it done, and times out otherwise", async () => {
    const { t } = await setup("h1");
    await t.lease({ platform: "android" });
    const waiting = t.requestHuman("Sign in to the license-tester account", 10_000);
    await new Promise((r) => setTimeout(r, 300));
    expect((await t.pendingHumanRequest())?.reason).toBe("Sign in to the license-tester account");
    expect(await t.completeHumanRequest("viewer hand back")).toBe(true);
    expect(await waiting).toMatchObject({ completed: true, how: "viewer hand back" });
    expect(await t.pendingHumanRequest()).toBeUndefined();
    const timedOut = await t.requestHuman("Approve the purchase", 1_200);
    expect(timedOut.completed).toBe(false);
    expect(timedOut.hint).toMatch(/Approve the purchase/);
    expect(await t.completeHumanRequest("late")).toBe(false);
  });

  it("request_human can be cancelled from another call, or opened without waiting (#41)", async () => {
    const { t } = await setup("h2");
    await t.lease({ platform: "android" });
    const waiting = t.requestHuman("Sign in", 10_000);
    await new Promise((r) => setTimeout(r, 300));
    expect(await t.cancelHumanRequest("agent changed plans")).toBe(true);
    expect(await waiting).toMatchObject({ completed: false, cancelled: true, how: "agent changed plans" });
    expect(await t.pendingHumanRequest()).toBeUndefined();

    const opened = await t.openHumanRequest("Approve the purchase");
    expect((await t.pendingHumanRequest())?.reason).toBe("Approve the purchase");
    expect((await t.humanRequestState())?.doneAt).toBeUndefined();
    expect(await t.completeHumanRequest("viewer hand back")).toBe(true);
    const state = await t.humanRequestState();
    expect(state).toMatchObject({ reason: opened.reason, doneBy: "viewer hand back" });
    expect(state?.cancelled).toBeUndefined();
  });

  it("device operations need a provider that has them", async () => {
    const { t } = await setup("d1");
    await t.lease({ platform: "android" });
    await expect(t.device({ kind: "uninstall", appId: "com.example" })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
  });
});

describe("lease loss and TTL caps (#27)", () => {
  it("names when and why the lease ended on the next command, instead of 'no device'", async () => {
    const { t, provider } = await setup("lost1");
    await t.lease({ platform: "android" });
    // MOCKED: the worker ends the lease underneath us (a host restart) and the next call fails oddly.
    provider.active.clear();
    const original = provider.tap.bind(provider);
    provider.tap = async () => {
      throw new TapdanceError("DEVICE_ERROR", "Unexpected internal error");
    };
    await expect(t.tap({ kind: "text", text: "Next" })).rejects.toMatchObject({ code: "LEASE_LOST" });
    provider.tap = original;
    await expect(t.screenshot()).rejects.toMatchObject({ code: "LEASE_LOST", message: expect.stringMatching(/ended at .*: /) });
    // A new lease clears the note.
    await t.lease({ platform: "android" });
    await expect(t.inspect()).resolves.toBeDefined();
  });
});

// Auto mode (`tapdance machine auto`): the SDK's generic hook, with FakeProvider (MOCKED provider).
describe("machineAuto lease hook (FakeProvider, mocked)", () => {
  async function withHook(failFirst: boolean, handles = true, opts: { localWorker?: boolean } = {}) {
    const cwd = await mkdtemp(join(tmpdir(), "td-auto-"));
    // SIMLOCK_HOME points at the temp dir, so a real local worker on this computer does not count.
    if (opts.localWorker) await writeFile(join(cwd, "agent-device-profile.json"), "{}");
    const provider = new FakeProvider();
    const lease = provider.lease.bind(provider);
    let calls = 0;
    provider.lease = async (...args: Parameters<FakeProvider["lease"]>) => {
      calls++;
      if (failFirst && calls === 1) throw new TapdanceError("PROVIDER_UNREACHABLE", "Cannot lease android: target android does not answer");
      return lease(...args);
    };
    const ensured: string[] = [];
    const inputs: MachineAutoInput[] = [];
    const t = await Tapdance.create({
      cwd,
      env: { TAPDANCE_HOME: cwd, SIMLOCK_HOME: cwd },
      session: { id: "auto", source: "test" },
      provider,
      machineAuto: {
        handles: () => handles,
        ensure: async (input) => {
          ensured.push(input.reason);
          inputs.push(input);
          return { notice: "Started machine android for this lease in 58 s" };
        },
      },
    });
    return { t, ensured, inputs, calls: () => calls };
  }

  it("asks the hook first when no connect target serves the platform, and passes its notice on", async () => {
    const { t, ensured } = await withHook(false);
    const r = await t.lease({ platform: "android" });
    expect(ensured).toEqual(["no-target"]);
    expect(r.notices).toContain("Started machine android for this lease in 58 s");
  });

  it("retries once after an unreachable host when the hook brought it up", async () => {
    const { t, ensured, inputs, calls } = await withHook(true);
    await t.lease({ platform: "android" });
    expect(ensured).toEqual(["no-target", "unreachable"]);
    expect(calls()).toBe(2);
    // The hook learns the configured hosts and the error, to tell "no host" from "a host refused".
    expect(inputs[1]).toMatchObject({ platform: "android", provider: "local", targets: [], localWorker: false, error: { code: "PROVIDER_UNREACHABLE" } });
  });

  it("treats a local worker as serving the platform: no create before the lease", async () => {
    const { t, ensured, inputs } = await withHook(true, true, { localWorker: true });
    await t.lease({ platform: "android" });
    expect(ensured).toEqual(["unreachable"]);
    expect(inputs[0]).toMatchObject({ provider: "local", localWorker: true });
  });

  // #167 (2026-11-09 VPS run): `device lease --platform android --target android` with auto mode on and
  // the android machine stopped failed with PROVIDER_UNREACHABLE; the hook was never asked, because the
  // SDK turns auto mode off whenever a target is named. Fixed in #170.
  it("#167: asks the hook when the lease names the auto machine's target and it does not answer", async () => {
    const cwd = await mkdtemp(join(tmpdir(), "td-auto-target-"));
    // MOCKED host: a FakeProvider behind a one-target RoutingProvider, down on the first lease.
    const host = new FakeProvider();
    const hostLease = host.lease.bind(host);
    let calls = 0;
    host.lease = async (...args: Parameters<FakeProvider["lease"]>) => {
      calls++;
      if (calls === 1) throw new TapdanceError("PROVIDER_UNREACHABLE", "Cannot lease android: target android (https://android.tail1234.ts.net:4720) does not answer", { details: { target: "android" } });
      return hostLease(...args);
    };
    const router = new RoutingProvider([{ name: "android", endpoint: "https://android.tail1234.ts.net:4720", platforms: ["android"], provider: host, probe: () => host.inventory() }]);
    const ensured: string[] = [];
    const t = await Tapdance.create({
      cwd,
      env: { TAPDANCE_HOME: cwd, SIMLOCK_HOME: cwd },
      session: { id: "auto-target", source: "test" },
      provider: router,
      machineAuto: {
        handles: () => true,
        ensure: async (input) => {
          ensured.push(input.reason);
          return { notice: "Started machine android for this lease in 41 s" };
        },
      },
    });
    await t.lease({ platform: "android", target: "android" });
    expect(ensured).toContain("unreachable");
  });

  it("leaves leases alone when auto mode is off for the platform", async () => {
    const { t, ensured } = await withHook(true, false);
    await expect(t.lease({ platform: "android" })).rejects.toMatchObject({ code: "PROVIDER_UNREACHABLE" });
    expect(ensured).toEqual([]);
  });
});

// provider "cloud": the lease asks a MOCKED Tapdance Cloud API (local HTTP server) to make the machine
// ready, checks the token with a FAKE worker guard (local HTTP server), then leases from FakeProvider.
describe("provider cloud lease (mocked API, fake guard, FakeProvider)", () => {
  it("refuses iOS before any API call, then walks creating, starting and ready and leases", async () => {
    const { createServer } = await import("node:http");
    const servers: import("node:http").Server[] = [];
    const listen = async (handler: import("node:http").RequestListener) => {
      const server = createServer(handler);
      servers.push(server);
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      return `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
    };
    try {
      const guard = await listen((_req, res) => void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ principal: "cloud-x", role: "agent" })));
      const states = ["creating", "starting", "ready"];
      const asked: string[] = [];
      const api = `${await listen((req, res) => {
        asked.push(`${req.method} ${req.url}`);
        const state = states.length > 1 ? states.shift()! : states[0]!;
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ machine: { state, endpoint: state === "ready" ? guard : null, retry_after_s: 0 } }));
      })}/v1`;
      const home = await mkdtemp(join(tmpdir(), "td-cloud-"));
      const key = ["7|tdc", "AbCdEfGhIjKlMnOpQrStUvWx"].join("_");
      await writeFile(join(home, "credentials.json"), JSON.stringify({ cloud: { apiKey: key, url: api } }));
      const provider = new FakeProvider();
      const t = await Tapdance.create({ cwd: await mkdtemp(join(tmpdir(), "td-proj-")), env: { TAPDANCE_HOME: home, TAPDANCE_PROVIDER: "cloud", TAPDANCE_CLOUD_URL: api }, session: { id: "cloud", source: "test" }, provider });
      await expect(t.lease({ platform: "ios" })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
      expect(asked).toEqual([]);
      const r = await t.lease({ platform: "android" });
      expect(r.summary.state).toBe("active");
      expect(asked).toEqual(Array(3).fill("POST /v1/machines/ensure"));
      expect(provider.calls.filter((c) => c.method === "lease")).toHaveLength(1);
    } finally {
      await Promise.all(servers.map((s) => new Promise<void>((done) => s.close(() => done()))));
    }
  });

  it("credit runs out mid-session: the stopped machine ends the lease plainly, and the next lease says to top up", async () => {
    const { createServer } = await import("node:http");
    const servers: import("node:http").Server[] = [];
    const listen = async (handler: import("node:http").RequestListener) => {
      const server = createServer(handler);
      servers.push(server);
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      return `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
    };
    try {
      const guard = await listen((_req, res) => void res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ principal: "cloud-x", role: "agent" })));
      let credit = true;
      const asked: string[] = [];
      const api = `${await listen((req, res) => {
        asked.push(`${req.method} ${req.url}`);
        const json = (status: number, body: unknown) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
        if (req.method === "GET") return json(200, { machine: { state: credit ? "ready" : "stopped", endpoint: credit ? guard : null } });
        if (!credit) return json(402, { error: { code: "insufficient_credit", message: "Your balance is used up", top_up_url: "https://example.com/top-up" } });
        json(200, { machine: { state: "ready", endpoint: guard, retry_after_s: 0 } });
      })}/v1`;
      const home = await mkdtemp(join(tmpdir(), "td-cloud-"));
      const key = ["7|tdc", "AbCdEfGhIjKlMnOpQrStUvWx"].join("_");
      await writeFile(join(home, "credentials.json"), JSON.stringify({ cloud: { apiKey: key, url: api } }));
      const provider = new FakeProvider();
      const profiles = new (class extends FakeProvider {
        override readonly name = PROFILE_PROVIDER;
      })();
      const t = await Tapdance.create({ cwd: await mkdtemp(join(tmpdir(), "td-proj-")), env: { TAPDANCE_HOME: home, TAPDANCE_PROVIDER: "cloud", TAPDANCE_CLOUD_URL: api }, session: { id: "cloud", source: "test" }, provider, profileProvider: profiles });
      await t.lease({ platform: "android" });
      // The balance runs out and the machine stops: the device stops answering.
      credit = false;
      const down = () => new TapdanceError("PROVIDER_UNREACHABLE", "Cannot reach Simlock");
      provider.failNext("tap", down());
      provider.failNext("status", down());
      await expect(t.tap({ kind: "text", text: "Sign in" })).rejects.toMatchObject({ code: "LEASE_LOST", message: expect.stringContaining("Tapdance Cloud machine is not running (stopped)"), hint: expect.stringContaining("`tapdance doctor`") });
      expect(await t.current()).toBeUndefined();
      // The next lease asks the API again, which says why.
      await expect(t.lease({ platform: "android" })).rejects.toMatchObject({ code: "FORBIDDEN", hint: "Top up at https://example.com/top-up, then lease again." });

      // A lease still held when the machine stopped is not a dead end: lease and release both see it is gone.
      credit = true;
      await t.lease({ platform: "android" });
      credit = false;
      provider.failNext("status", down());
      const lease = provider.lease.bind(provider);
      provider.lease = async () => {
        provider.lease = lease;
        throw down();
      };
      await expect(t.lease({ platform: "android" })).rejects.toMatchObject({ code: "FORBIDDEN" });
      credit = true;
      await t.lease({ platform: "android" });
      credit = false;
      provider.release = async () => ({ released: false, unreachable: true });
      const released = await t.release();
      expect(released.unreachable).toBeUndefined();
      expect(await t.current()).toBeUndefined();
      // A device profile's lease runs on this computer: the stopped cloud machine has nothing to do with it.
      await t.lease({ platform: "android", profile: "pixel" });
      profiles.failNext("tap", down());
      profiles.failNext("status", down());
      await expect(t.tap({ kind: "text", text: "Sign in" })).rejects.toMatchObject({ code: "PROVIDER_UNREACHABLE" });
      expect(await t.current()).toBeDefined();
      expect(asked.filter((a) => !a.startsWith("GET ") && !a.startsWith("POST /v1/machines/ensure"))).toEqual([]);
    } finally {
      await Promise.all(servers.map((s) => new Promise<void>((done) => s.close(() => done()))));
    }
  });
});
