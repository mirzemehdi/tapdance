import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { describe, expect, it, vi } from "vitest";
import { Tapdance, type CallOptions, type LeaseHandle, type LeaseRequest } from "@tapdance/sdk";
import { FakeProvider } from "../../sdk/src/testing.js";
import { selfTestLease } from "./commands-host.js";
import { leaseWithNotices } from "./context.js";
import { Output } from "./output.js";

/**
 * MOCKED provider (a FakeProvider subclass): proves when the CLI prints a lease's notices, not how a
 * real device settles. The fake lease ends like an Android one after the change for field run 2d: a
 * settle line, the busy notice as soon as the settle wait ends, then the rest of the lease (the
 * snapshot-helper warm-up) with a progress line, then the handle with the same notice.
 */
const NOTICE = "The device is still busy with its start-up work after 5 s (guest CPU 96 %)";

class NoticeProvider extends FakeProvider {
  constructor(private readonly early: boolean) {
    super();
  }
  override async lease(sessionId: string, request: LeaseRequest, options: CallOptions = {}): Promise<LeaseHandle> {
    options.onProgress?.("Waiting for the device to settle (guest CPU 96 %; 2 s, at most 15 s)");
    if (this.early) options.onNotice?.(NOTICE);
    options.onProgress?.("Still reading the screen once so the first inspect is quick (5 s more, at most 15 s in all)");
    return { ...(await super.lease(sessionId, request)), notices: [NOTICE] };
  }
}

async function setup(early: boolean) {
  const lines: string[] = [];
  const home = await mkdtemp(join(tmpdir(), "td-notice-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-notice-proj-"));
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "n1", source: "test" }, provider: new NoticeProvider(early), onProgress: (m) => lines.push(`› ${m}`) });
  const out = { progress: (m: string) => lines.push(`› ${m}`), warn: (m: string) => lines.push(`warning: ${m}`) };
  return { t, out, lines, cwd };
}

describe("lease notices in CLI output (field run 2d; MOCKED provider)", () => {
  it("device lease prints the notice when the provider knows it, before the rest of the lease, and once", async () => {
    const { t, out, lines } = await setup(true);
    const result = await leaseWithNotices(t, { platform: "android" }, out);
    expect(result.notices).toEqual([NOTICE]);
    expect(lines).toEqual([
      "› Waiting for the device to settle (guest CPU 96 %; 2 s, at most 15 s)",
      `warning: ${NOTICE}`,
      "› Still reading the screen once so the first inspect is quick (5 s more, at most 15 s in all)",
    ]);
    await t.close();
  });

  it("still prints notices a provider only returns with the handle", async () => {
    const { t, out, lines } = await setup(false);
    await leaseWithNotices(t, { platform: "android" }, out);
    expect(lines.filter((l) => l.startsWith("warning:"))).toEqual([`warning: ${NOTICE}`]);
    expect(lines.at(-1)).toBe(`warning: ${NOTICE}`);
    await t.close();
  });

  // #169: what auto mode did for the lease is information, not a warning.
  it("prints auto mode's notices as progress, other notices as warnings", async () => {
    const lines: string[] = [];
    const out = { progress: (m: string) => lines.push(`› ${m}`), warn: (m: string) => lines.push(`warning: ${m}`) };
    const started = "Started machine android for this lease in 41 s; it stops itself again when idle.";
    const t = { lease: async () => ({ notices: [started, NOTICE] }) } as unknown as Parameters<typeof leaseWithNotices>[0];
    await leaseWithNotices(t, { platform: "android" }, out);
    expect(lines).toEqual([`› ${started}`, `warning: ${NOTICE}`]);
  });

  it("prints Tapdance Cloud's wait for the machine as progress, not as a warning", async () => {
    const lines: string[] = [];
    const out = { progress: (m: string) => lines.push(`› ${m}`), warn: (m: string) => lines.push(`warning: ${m}`) };
    const waited = "Tapdance Cloud: this call waited 412 s for the Android machine.";
    const t = { lease: async () => ({ notices: [waited, NOTICE] }) } as unknown as Parameters<typeof leaseWithNotices>[0];
    await leaseWithNotices(t, { platform: "android" }, out);
    expect(lines).toEqual([`› ${waited}`, `warning: ${NOTICE}`]);
  });

  // MOCKED: FakeProvider, and the CLI's `run` wrapper replaced so the command's action gets this test's session.
  it("tapdance run leases its scenario's device with the long wait for a Tapdance Cloud machine (600 s)", async () => {
    const home = await mkdtemp(join(tmpdir(), "td-run-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-run-proj-"));
    const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "run-wait", source: "test" }, provider: new FakeProvider() });
    const lease = vi.spyOn(t, "lease");
    const file = join(cwd, "x.scenario.json");
    await writeFile(file, JSON.stringify({ name: "x", device: { platform: "android" }, app: { path: "app.apk" }, steps: [{ press_key: { key: "home" } }] }));
    vi.doMock("./context.js", async (original) => ({
      ...(await original<typeof import("./context.js")>()),
      run: async (_opts: unknown, body: (session: Tapdance, out: Output) => Promise<void>) => body(t, new Output(true, false)),
    }));
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const progress: string[] = [];
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => (progress.push(String(chunk)), true));
    try {
      const { registerRunCommand } = await import("./commands-run.js");
      const program = new Command();
      registerRunCommand(program, () => ({}));
      await program.parseAsync(["node", "tapdance", "run", file]);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
      vi.doUnmock("./context.js");
    }
    expect(lease.mock.calls[0]![0]).toMatchObject({ platform: "android", machineWaitSeconds: 600 });
    // Installing app.path is a step of the run, so the count names it too: two step lines follow.
    expect(progress.join("")).toContain('Running "x" (2 steps)');
    await t.close();
  });

  // MOCKED: FakeProvider, a lease made to refuse once, and the CLI's `run` wrapper replaced so the command's action gets this test's session.
  it("tapdance run tries its scenario's lease again after a refusal that passes by itself, and says so", async () => {
    const home = await mkdtemp(join(tmpdir(), "td-run-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-run-proj-"));
    const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "run-retry", source: "test" }, provider: new FakeProvider() });
    const file = join(cwd, "x.scenario.json");
    await writeFile(file, JSON.stringify({ name: "x", device: { platform: "android" }, steps: [{ press_key: { key: "home" } }] }));
    // The test above left commands-run.js loaded with its own session; load it again with this one.
    vi.resetModules();
    // The error class of the SDK as loaded again: the run recognises a refusal by it.
    const { TapdanceError } = await import("@tapdance/sdk");
    const lease = vi.spyOn(t, "lease").mockRejectedValueOnce(new TapdanceError("NO_CAPACITY", "Tapdance Cloud has no free machine right now", { retryAfterMs: 1 }));
    vi.doMock("./context.js", async (original) => ({
      ...(await original<typeof import("./context.js")>()),
      run: async (_opts: unknown, body: (session: Tapdance, out: Output) => Promise<void>) => body(t, new Output(true, false)),
    }));
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const progress: string[] = [];
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => (progress.push(String(chunk)), true));
    try {
      const { registerRunCommand } = await import("./commands-run.js");
      const program = new Command();
      registerRunCommand(program, () => ({}));
      await program.parseAsync(["node", "tapdance", "run", file]);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
      vi.doUnmock("./context.js");
    }
    expect(lease).toHaveBeenCalledTimes(2);
    expect(progress.join("")).toContain("Tapdance Cloud has no free machine right now. Trying the lease again in 1 s (for up to 10 minutes from the first try).");
    await t.close();
  });

  // MOCKED: FakeProvider, and the CLI's `run` wrapper replaced so the command's action gets this test's session.
  it("tapdance run --out writes the run to that folder, --baseline compares with it, and an unsure verdict prints UNSURE with exit 0", async () => {
    const home = await mkdtemp(join(tmpdir(), "td-run-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-run-proj-"));
    const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "run-out", source: "test" }, provider: new FakeProvider() });
    const file = join(cwd, "x.scenario.json");
    await writeFile(file, JSON.stringify({ name: "x", device: { platform: "android" }, steps: [{ checkpoint: { name: "home" } }] }));
    // The test above left commands-run.js loaded with its own session; load it again with this one.
    vi.resetModules();
    vi.doMock("./context.js", async (original) => ({
      ...(await original<typeof import("./context.js")>()),
      run: async (_opts: unknown, body: (session: Tapdance, out: Output) => Promise<void>) => body(t, new Output(false, true)),
    }));
    const printed: string[] = [];
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => (printed.push(String(chunk)), true));
    const exitBefore = process.exitCode;
    try {
      const { registerRunCommand } = await import("./commands-run.js");
      const program = new Command();
      registerRunCommand(program, () => ({}));
      await program.parseAsync(["node", "tapdance", "run", file, "--out", join(cwd, "first")]);
      await program.parseAsync(["node", "tapdance", "run", file, "--out", join(cwd, "second"), "--baseline", join(cwd, "first")]);
    } finally {
      stdout.mockRestore();
      vi.doUnmock("./context.js");
    }
    expect(existsSync(join(cwd, "first", "report.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(cwd, "second", "report.json"), "utf8"))).toMatchObject({ baseline: join(cwd, "first"), verdict: { status: "unsure" } });
    const text = printed.join("");
    expect(text).toContain('checkpoint "home": The same UI tree as the baseline');
    // The scenario names no app, so the crash check cannot decide: nothing failed, and it is not a pass.
    expect(text).toMatch(/UNSURE.* x /);
    expect(text).not.toMatch(/PASS|FAIL/);
    // The last line counts what the verdict counts (steps, checks, compared checkpoints), as the proof page does.
    expect(text).toMatch(/UNSURE.* x .*0 failed, 3 unsure, 3 passed/);
    expect(text).not.toContain("skipped");
    // The page a person opens, named after the report.
    expect(text).toContain(`proof: ${join(cwd, "second", "proof.html")}`);
    // Only the run with a baseline has before and after to put side by side.
    expect(text).toContain(`pairs: ${join(cwd, "second", "proof-pairs.png")}`);
    expect(text).not.toContain(join(cwd, "first", "proof-pairs.png"));
    expect(existsSync(join(cwd, "second", "proof.html"))).toBe(true);
    expect(process.exitCode).toBe(exitBefore);
    await t.close();
  });

  // #169 (2026-11-09 VPS run): auto mode's "Started machine android for this lease in 41 s" came out
  // as `warning: ...`; it is information, not a warning. MOCKED: FakeProvider and a fake auto-mode hook.
  // Fixed in #170.
  it("#169: prints auto mode's 'Started machine' notice as information, not as a warning", async () => {
    const lines: string[] = [];
    const home = await mkdtemp(join(tmpdir(), "td-notice-"));
    const cwd = await mkdtemp(join(tmpdir(), "td-notice-proj-"));
    const started = "Started machine android for this lease in 41 s; it stops itself again when idle.";
    const t = await Tapdance.create({
      cwd,
      // SIMLOCK_HOME points at the temp dir, so a real local worker on this computer does not count.
      env: { TAPDANCE_HOME: home, SIMLOCK_HOME: home },
      session: { id: "n169", source: "test" },
      provider: new FakeProvider(),
      onProgress: (m) => lines.push(`› ${m}`),
      machineAuto: { handles: () => true, ensure: async () => ({ notice: started }) },
    });
    const out = { progress: (m: string) => lines.push(`› ${m}`), warn: (m: string) => lines.push(`warning: ${m}`) };
    await leaseWithNotices(t, { platform: "android" }, out);
    expect(lines.some((l) => l.includes(started))).toBe(true);
    expect(lines).not.toContain(`warning: ${started}`);
    await t.close();
  });

  it("host up's self-test prints the lease notices instead of dropping them", async () => {
    const { t, out, lines, cwd } = await setup(true);
    await selfTestLease(t, "android", cwd, out);
    expect(lines).toEqual([
      "› Leasing an android device through the guard (the first boot can take minutes)",
      "› Waiting for the device to settle (guest CPU 96 %; 2 s, at most 15 s)",
      `warning: ${NOTICE}`,
      "› Still reading the screen once so the first inspect is quick (5 s more, at most 15 s in all)",
      "› Taking a screenshot through the guard",
    ]);
    // The self-test released its lease.
    await expect(t.status()).rejects.toMatchObject({ code: "NO_ACTIVE_LEASE" });
    await t.close();
  });
});
