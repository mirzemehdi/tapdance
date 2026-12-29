import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Tapdance, TapdanceError, builtInPersonas, builtInTesterTypes, getPersona, getTesterType, parseScenario, personaBrief, personasDir, testerBrief, testerTypesDir, type LeaseHandle, type LeaseRequest } from "@tapdance/sdk";
import { FakeProvider } from "@tapdance/sdk/testing";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { crc32, deflateSync } from "node:zlib";
import { SERVER_INSTRUCTIONS, SERVER_VERSION, TOOLS, createMcpServer, createProgressRouter, runHttp, startRenewal } from "./index.js";

const REQUIRED = [
  "list_workers", "list_devices", "lease_device", "get_device_status", "release_device", "install_app", "launch_app", "stop_app",
  "inspect_screen", "tap", "swipe", "type_text", "press_key", "take_screenshot", "start_recording", "stop_recording",
  "get_logs", "get_crash_logs", "get_test_artifacts", "wait_for", "handle_alert", "list_tools", "execute_tool", "list_apps",
  "uninstall_app", "kill_app", "build_app", "clipboard", "tap_sequence", "clear_app_data", "set_device_setting", "push_file", "pull_file", "notifications", "measure_performance", "device_shell", "run_scenario", "run_screen_matrix", "request_human", "add_finding", "list_tester_types", "get_tester_brief",
  "replay_finding", "list_personas", "get_persona_brief",
];

/** Minimal valid arguments per tool, for the strictness check. */
const VALID_ARGS: Record<string, Record<string, unknown>> = {
  list_workers: {},
  list_devices: {},
  lease_device: { platform: "ios" },
  get_device_status: {},
  release_device: {},
  install_app: { path: "./build/App.app" },
  launch_app: { app_id: "com.example.app" },
  stop_app: { app_id: "com.example.app" },
  list_apps: {},
  inspect_screen: {},
  tap: { ref: "@e1" },
  swipe: { direction: "up" },
  wait_for: { text: "Welcome" },
  handle_alert: { action: "get" },
  type_text: { text: "hello" },
  press_key: { key: "enter" },
  take_screenshot: {},
  start_recording: {},
  stop_recording: {},
  get_logs: {},
  get_crash_logs: {},
  list_tools: {},
  execute_tool: { tool: "asc", args: ["--help"] },
  get_test_artifacts: {},
  uninstall_app: { app_id: "com.example.app" },
  kill_app: { app_id: "com.example.app" },
  build_app: { repo: "https://github.com/acme/app", ref: "main" },
  clipboard: { action: "get" },
  audit_screen: { app_id: "com.x" },
  opened_links: { minutes: 5 },
  crash_reports: { app_id: "com.x", pull: "latest" },
  tap_sequence: { steps: [{ t: 0, x: 10, y: 20 }] },
  clear_app_data: { app_id: "com.example.app" },
  set_device_setting: { name: "appearance", value: "dark" },
  push_file: { path: "./seed.json", destination: "downloads" },
  pull_file: { device_path: "/sdcard/Download/x.txt" },
  notifications: { action: "list" },
  measure_performance: { metric: "frames" },
  device_shell: { command: "getprop ro.build.version.sdk" },
  run_scenario: { scenario: { name: "x", steps: [{ press_key: { key: "home" } }] } },
  run_screen_matrix: { scenario: { name: "x", steps: [{ press_key: { key: "home" } }] } },
  request_human: { reason: "Sign in to the test account" },
  add_finding: { title: "The total is wrong" },
  list_tester_types: {},
  get_tester_brief: { name: "first-run" },
  replay_finding: { finding: "1", expect: { expect_visible: { text: "Total 21.00" } } },
  list_personas: {},
  get_persona_brief: { name: "new-and-in-a-hurry" },
};

const DEVICE_ACTIONS = ["launch_app", "stop_app", "install_app", "tap", "swipe", "type_text", "press_key", "handle_alert", "start_recording", "stop_recording"];

async function connect(provider: FakeProvider = new FakeProvider()) {
  const progress = createProgressRouter();
  const tapdance = await Tapdance.create({
    cwd: await mkdtemp(join(tmpdir(), "td-mcp-")),
    env: { TAPDANCE_HOME: await mkdtemp(join(tmpdir(), "td-mcp-home-")) },
    session: { id: "mcp-test", source: "test" },
    provider,
    onProgress: progress.emit,
  });
  const server = createMcpServer(tapdance, undefined, progress);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: Array<{ type: string; text?: string }>; isError?: boolean };
    const text = r.content.find((c) => c.type === "text")?.text ?? "{}";
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = { raw: text };
    }
    return { ...r, json: parsed };
  };
  return { client, call, provider, tapdance };
}

describe("MCP tool surface", () => {
  it("reports this package's version to clients, not a fixed one (MOCKED provider)", async () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(SERVER_VERSION).toBe(pkg.version);
    const { client } = await connect();
    expect(client.getServerVersion()?.version).toBe(pkg.version);
  });

  it("exposes every required tool and no host shell", () => {
    const names = TOOLS.map((t) => t.name);
    for (const n of REQUIRED) expect(names).toContain(n);
    // device_shell is the one shell, and it runs inside the leased emulator, never on the host.
    for (const n of names.filter((x) => x !== "device_shell")) expect(n).not.toMatch(/shell|^exec$|adb|simctl|run_on_device/);
    expect(TOOLS.find((t) => t.name === "device_shell")!.description).toMatch(/inside the leased emulator/);
  });

  it("describes every tool and refuses unknown keys", () => {
    for (const t of TOOLS) {
      expect(t.description.length).toBeGreaterThan(30);
      expect(t.input.safeParse({ nonsense: 1 }).success).toBe(false);
    }
  });

  it("every tool input is strict", () => {
    expect(Object.keys(VALID_ARGS).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const t of TOOLS) {
      const valid = VALID_ARGS[t.name]!;
      expect(t.input.safeParse(valid).success, t.name).toBe(true);
      expect(t.input.safeParse({ ...valid, nonsense: 1 }).success, t.name).toBe(false);
    }
  });

  // MOCKED: a FakeProvider whose clipboard holds a text. It answers the length alone only when asked to.
  it("clipboard get with length_only answers the length and nothing of the content; with set it is a usage error", async () => {
    const secret = "s3cret-token-1234";
    const asked: unknown[] = [];
    const provider = new (class extends FakeProvider {
      async device(_handle: LeaseHandle, operation: { kind: string; lengthOnly?: true }) {
        asked.push(operation);
        return operation.lengthOnly ? { ok: true, message: "The clipboard holds 17 character(s)", data: { length: 17 } } : { ok: true, message: `Clipboard: ${secret}`, data: { text: secret } };
      }
    })();
    const { call } = await connect(provider);
    await call("lease_device", { platform: "android" });
    const length = await call("clipboard", { action: "get", length_only: true });
    expect(length.json).toEqual({ ok: true, message: "The clipboard holds 17 character(s)", data: { length: 17 } });
    expect(JSON.stringify(length)).not.toContain("s3cret");
    expect(asked).toEqual([{ kind: "clipboard", action: "get", lengthOnly: true }]);
    expect((await call("clipboard", { action: "get" })).json).toMatchObject({ data: { text: secret } });
    expect(asked[1]).toEqual({ kind: "clipboard", action: "get" });
    expect((await call("clipboard", { action: "set", text: "x", length_only: true })).json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("length_only") } });
    expect(asked).toHaveLength(2);
  });

  it("takes a ref with its snapshot suffix written as -s or as ~s", () => {
    const tap = TOOLS.find((t) => t.name === "tap")!.input;
    for (const ref of ["@e4", "e4", "@e4-s9", "@e4~s9"]) expect(tap.safeParse({ ref }).success, ref).toBe(true);
    for (const ref of ["@e4-9", "@e4-s", "@e4-s9x"]) expect(tap.safeParse({ ref }).success, ref).toBe(false);
    expect(TOOLS.find((t) => t.name === "type_text")!.input.safeParse({ text: "a", into_ref: "@e4~s9" }).success).toBe(true);
  });

  it("set_device_setting says what animations is on each platform (text only, no device)", () => {
    const tool = TOOLS.find((t) => t.name === "set_device_setting")!;
    for (const word of ["Reduce Motion", "the iOS simulator uses the Mac's network"]) expect(tool.description, word).toContain(word);
    expect(tool.description).not.toContain("animations: on|off (Android;");
  });

  it("only tools that delete device state are destructive", () => {
    expect(TOOLS.filter((t) => t.annotations.destructiveHint === true).map((t) => t.name).sort()).toEqual(["clear_app_data", "release_device", "uninstall_app"]);
    for (const name of DEVICE_ACTIONS) {
      const t = TOOLS.find((x) => x.name === name)!;
      expect(t.annotations, name).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
    }
    for (const name of ["take_screenshot", "get_logs", "get_crash_logs"]) {
      expect(TOOLS.find((x) => x.name === name)!.annotations, name).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    }
  });

  it("lists tools with JSON schemas over the protocol", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    expect(tools.find((t) => t.name === "lease_device")?.inputSchema.required).toContain("platform");
  });

  it("the instructions say how a session ends in a proof (text only, no device)", () => {
    // What an agent needs for a run that is not UNSURE, and what to report from it.
    for (const word of ["run_scenario", "app.id", "checkpoint", "text or id", "before release_device", "proofPath", "session.scenario.yaml"]) {
      expect(SERVER_INSTRUCTIONS, word).toContain(word);
    }
    // A page sent alone does not play its recording, and a wait_for step needs no expect_visible after it.
    expect(SERVER_INSTRUCTIONS).toContain("send that file with it");
    // What goes to a chat: the text, and the picture and the recording of a run that has them.
    expect(SERVER_INSTRUCTIONS).toContain("send proof-message.txt (proofMessagePath) as plain text, with proof-pairs.png and the recording when the run has them");
    expect(TOOLS.find((t) => t.name === "run_scenario")!.description).toContain("A wait_for step whose text does not appear in time fails");
    expect(TOOLS.find((t) => t.name === "run_scenario")!.description).toContain("proofMessagePath is proof-message.txt");
  });

  it("the instructions name the two tester type tools and say that a brief is text the agent follows (text only, no device)", () => {
    expect(SERVER_INSTRUCTIONS).toContain("list_tester_types");
    expect(SERVER_INSTRUCTIONS).toContain("get_tester_brief");
    expect(SERVER_INSTRUCTIONS).toContain("Tapdance enforces none of it but the device settings the brief names");
    expect(TOOLS.find((t) => t.name === "get_tester_brief")!.description).toContain("calls no model");
    for (const name of ["list_tester_types", "get_tester_brief"]) expect(TOOLS.find((t) => t.name === name)!.annotations, name).toMatchObject({ readOnlyHint: true });
  });

  it("the instructions name the two persona tools, and the brief's tool says that a persona is only its tester types in a row (text only, no device)", () => {
    expect(SERVER_INSTRUCTIONS).toContain("A persona is a name and the tester types it is made of, done one after another in one session: list_personas, then get_persona_brief with a name.");
    const brief = TOOLS.find((t) => t.name === "get_persona_brief")!.description;
    expect(brief).toContain("calls no model");
    expect(brief).toContain("A persona is only its tester types in a row, and its budget is the sum of theirs");
    expect(brief).toContain("nothing has shown that a persona's wording changes what you find");
    for (const name of ["list_personas", "get_persona_brief"]) expect(TOOLS.find((t) => t.name === name)!.annotations, name).toMatchObject({ readOnlyHint: true });
  });
});

describe("MCP agent flow", () => {
  // MOCKED (a FakeProvider that writes a phone-sized PNG built here with zlib): what the tool sends, not a real screen.
  it("take_screenshot: the inline image is scaled to a long side of 1000 px, the file keeps its size, full_size sends the original", async () => {
    const png = (width: number, height: number, depth = 8) => {
      const raw = Buffer.alloc((width * 3 + 1) * height);
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw[y * (width * 3 + 1) + 1 + x * 3] = (x * y) & 0xff;
      const chunk = (type: string, body: Buffer) => {
        const out = Buffer.alloc(12 + body.length);
        out.writeUInt32BE(body.length, 0);
        out.write(type, 4, "latin1");
        body.copy(out, 8);
        out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
        return out;
      };
      const header = Buffer.alloc(13);
      header.writeUInt32BE(width, 0);
      header.writeUInt32BE(height, 4);
      header.set([depth, 2, 0, 0, 0], 8);
      return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
    };
    class PhoneProvider extends FakeProvider {
      bytes = png(1080, 2400);
      override async screenshot(handle: LeaseHandle, outPath: string) {
        await super.screenshot(handle, outPath);
        writeFileSync(outPath, this.bytes);
        return { path: outPath, width: 1080, height: 2400 };
      }
    }
    const provider = new PhoneProvider();
    const { call } = await connect(provider);
    await call("lease_device", { platform: "android" });
    const sizeOf = (b: Buffer) => [b.readUInt32BE(16), b.readUInt32BE(20)];
    const imageOf = (r: { content: Array<{ type: string; data?: string }> }) => Buffer.from(r.content.find((c) => c.type === "image")!.data!, "base64");

    const shot = await call("take_screenshot");
    expect(shot.json).toMatchObject({ image: { width: 450, height: 1000, fullWidth: 1080, fullHeight: 2400 } });
    const file = readFileSync((shot.json["artifact"] as { path: string }).path);
    expect(sizeOf(file)).toEqual([1080, 2400]);
    expect(sizeOf(imageOf(shot))).toEqual([450, 1000]);
    expect(imageOf(shot).length).toBeLessThan(file.length);

    const full = await call("take_screenshot", { full_size: true });
    expect(imageOf(full).equals(provider.bytes)).toBe(true);
    expect(full.json).not.toHaveProperty("image");

    const none = await call("take_screenshot", { include_image: false });
    expect(none.content.some((c) => c.type === "image")).toBe(false);
    expect(none.json).not.toHaveProperty("image");

    // A PNG this code cannot scale (16 bits per channel) is sent as it is, and the result says so.
    provider.bytes = png(1080, 2400, 16);
    const deep = await call("take_screenshot");
    expect(deep.isError).not.toBe(true);
    expect(imageOf(deep).equals(provider.bytes)).toBe(true);
    expect(deep.json).toMatchObject({ image: { note: expect.stringMatching(/full size.*16-bit/) } });
  });

  // MOCKED (FakeProvider): that the two folders reach the runner and obey the project-directory rule.
  it("run_scenario: out and baseline are folders inside the project; the verdict comes back with the report", async () => {
    const { call } = await connect();
    await call("lease_device", { platform: "android" });
    const scenario = { name: "x", steps: [{ checkpoint: { name: "home" } }] };
    // The real path: the temp folder is behind a symlink on macOS, and a folder that does not exist yet is not resolved.
    const outside = realpathSync(await mkdtemp(join(tmpdir(), "td-mcp-out-")));
    for (const key of ["out", "baseline"]) {
      const refused = await call("run_scenario", { scenario, [key]: outside });
      expect(refused.isError).toBe(true);
      expect(refused.json).toMatchObject({ error: { code: "FORBIDDEN" } });
    }
    const roots = process.env["TAPDANCE_ALLOWED_ROOTS"];
    process.env["TAPDANCE_ALLOWED_ROOTS"] = outside;
    try {
      const first = await call("run_scenario", { scenario, out: join(outside, "first") });
      expect(first.json).toMatchObject({ evidenceDir: expect.stringMatching(/first$/), verdict: { status: "unsure" } });
      const second = await call("run_scenario", { scenario, out: join(outside, "second"), baseline: join(outside, "first") });
      expect(second.json).toMatchObject({ baseline: expect.stringMatching(/first$/) });
      expect((second.json["verdict"] as { criteria: unknown[] }).criteria.at(-1)).toMatchObject({ kind: "checkpoint", name: "home", status: "pass" });
    } finally {
      if (roots === undefined) delete process.env["TAPDANCE_ALLOWED_ROOTS"];
      else process.env["TAPDANCE_ALLOWED_ROOTS"] = roots;
    }
  });

  // MOCKED (FakeProvider): where the finding goes and what the reply says, not a run on a device.
  it("add_finding: a claimed finding on the session's latest run, or on a run folder inside the project; no run and an outside folder are refused", async () => {
    const { call } = await connect();
    const none = await call("add_finding", { title: "The total is wrong" });
    expect(none.isError).toBe(true);
    expect(none.json).toMatchObject({ error: { code: "USAGE", hint: expect.stringContaining("run_scenario") } });
    await call("lease_device", { platform: "android" });
    const scenario = { name: "x", steps: [{ checkpoint: { name: "home" } }, { checkpoint: { name: "cart" } }] };
    const run = (await call("run_scenario", { scenario })).json as { evidenceDir: string; verdict: { status: string } };
    // No run named: the session's latest. No checkpoint named: the last one the run passed.
    const added = await call("add_finding", { title: "The total is wrong", detail: "12.00 where 21.00 is due" });
    expect(added.isError).toBeFalsy();
    expect(added.json).toMatchObject({
      finding: { title: "The total is wrong", detail: "12.00 where 21.00 is due", source: "agent", evidence: "screenshot", checkpoint: { name: "cart", step: 2 } },
      findingsPath: join(run.evidenceDir, "findings.json"),
      count: 1,
      proofPath: join(run.evidenceDir, "proof.html"),
      proofMessagePath: join(run.evidenceDir, "proof-message.txt"),
    });
    expect(added.json).not.toHaveProperty("notes");
    const named = await call("add_finding", { title: "No way back", checkpoint: "home" });
    expect(named.json).toMatchObject({ count: 2, finding: { checkpoint: { name: "home", step: 1 } } });
    expect(JSON.parse(readFileSync(join(run.evidenceDir, "findings.json"), "utf8"))).toMatchObject({ version: 1, findings: [{ title: "The total is wrong" }, { title: "No way back" }] });
    expect(readFileSync(join(run.evidenceDir, "proof.html"), "utf8")).toContain("Claimed by the agent");
    // A claim does not change the verdict the run had.
    expect(JSON.parse(readFileSync(join(run.evidenceDir, "report.json"), "utf8")).verdict.status).toBe(run.verdict.status);
    const unknown = await call("add_finding", { title: "x", checkpoint: "checkout" });
    expect(unknown.json).toMatchObject({ error: { code: "USAGE" } });
    // A folder named has to be inside the project, as for run_scenario's out.
    const outside = realpathSync(await mkdtemp(join(tmpdir(), "td-mcp-finding-")));
    const refused = await call("add_finding", { title: "x", run: outside });
    expect(refused.json).toMatchObject({ error: { code: "FORBIDDEN" } });
    const roots = process.env["TAPDANCE_ALLOWED_ROOTS"];
    process.env["TAPDANCE_ALLOWED_ROOTS"] = outside;
    try {
      const out = join(outside, "run");
      await call("run_scenario", { scenario, out: join(outside, "before") });
      await call("run_scenario", { scenario, out, baseline: join(outside, "before") });
      const inside = (await call("add_finding", { title: "In the folder named", run: out })).json;
      expect(inside).toMatchObject({ count: 1, findingsPath: join(out, "findings.json") });
      expect(inside).not.toHaveProperty("notes");
      // The latest run is now that one; the first run's file is as it was.
      expect(JSON.parse(readFileSync(join(run.evidenceDir, "findings.json"), "utf8")).findings).toHaveLength(2);
    } finally {
      if (roots === undefined) delete process.env["TAPDANCE_ALLOWED_ROOTS"];
      else process.env["TAPDANCE_ALLOWED_ROOTS"] = roots;
    }
    // The baseline's folder is no longer inside the project: the page is written without its screenshots, and the result says so.
    const less = (await call("add_finding", { title: "After the folder was taken away" })).json;
    expect(less).toMatchObject({ count: 2, notes: [expect.stringContaining("the page is written without the baseline's screenshots")] });
  });

  // MOCKED (FakeProvider): what the tool writes, runs and records, not a run on a device.
  it("replay_finding: writes the scenario that proves a finding beside the run's scenario file, runs it with run_now and records the outcome; the default run is never a replay's; paths outside the project are refused", async () => {
    const { call, provider } = await connect();
    const expect_ = { expect_visible: { text: "Total 21.00", timeout_ms: 100 } };
    const none = await call("replay_finding", { finding: "1", expect: expect_ });
    expect(none.json).toMatchObject({ error: { code: "USAGE", hint: expect.stringContaining("run_scenario") } });
    await call("lease_device", { platform: "android" });
    // A made-up password, not a real one.
    const scenario = { name: "Shop", steps: [{ type_text: { text: "hunter22x" } }, { checkpoint: { name: "home" } }, { tap: { text: "Cart" } }, { checkpoint: { name: "cart" } }, { tap: { text: "Pay" } }] };

    // A run that got its scenario inline names no file to take the steps from.
    await call("run_scenario", { scenario });
    await call("add_finding", { title: "The total is wrong", checkpoint: "cart" });
    expect((await call("replay_finding", { finding: "1", expect: expect_ })).json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("names no scenario file") } });

    // Paths outside the project directory.
    const outside = realpathSync(await mkdtemp(join(tmpdir(), "td-mcp-replay-")));
    const flows = join(outside, "flows");
    const file = join(flows, "shop.scenario.yaml");
    await mkdir(flows);
    await writeFile(file, JSON.stringify(scenario));
    const out = join(outside, "runs", "shop");
    for (const args of [{ expect: expect_, run: outside }, { expect: expect_, scenario: file }, { expect: expect_, out: join(outside, "x.scenario.yaml") }, { record: join(outside, "replay-1") }]) {
      expect((await call("replay_finding", { finding: "1", ...args })).json, JSON.stringify(args)).toMatchObject({ error: { code: "FORBIDDEN" } });
    }
    const roots = process.env["TAPDANCE_ALLOWED_ROOTS"];
    process.env["TAPDANCE_ALLOWED_ROOTS"] = outside;
    try {
      const run = (await call("run_scenario", { path: file, out })).json as { evidenceDir: string };
      expect(run.evidenceDir).toBe(out);
      await call("add_finding", { title: "The total is wrong", checkpoint: "cart", run: out });
      const report = readFileSync(join(out, "report.json"), "utf8");
      const held = readdirSync(out).sort();

      // The scenario file the report names obeys the project-directory rule too.
      process.env["TAPDANCE_ALLOWED_ROOTS"] = join(outside, "runs");
      expect((await call("replay_finding", { finding: "1", expect: expect_, run: out })).json).toMatchObject({ error: { code: "FORBIDDEN" } });
      process.env["TAPDANCE_ALLOWED_ROOTS"] = outside;

      // Without run_now: the file beside the scenario, nothing on the device, and nothing new in the run's folder.
      const calls = provider.calls.length;
      const beside = join(flows, "shop-finding-1-replay.scenario.yaml");
      const written = (await call("replay_finding", { finding: "1", expect: expect_ })).json;
      // The reply names the file and does not repeat it: what the scenario types is not in the reply.
      expect(written).not.toHaveProperty("scenario");
      expect(JSON.stringify(written)).not.toContain("hunter22x");
      expect(written).toMatchObject({ number: 1, steps: 4, scenarioPath: beside, expectation: 'expect_visible text "Total 21.00"', notes: [expect.stringContaining("typed text")], limits: expect.arrayContaining([expect.stringContaining("not the cause")]) });
      expect(parseScenario(readFileSync(beside, "utf8"), { filename: beside }).steps.map((s) => s.action)).toEqual(["type_text", "checkpoint", "tap", "checkpoint", "expect_visible"]);
      expect(provider.calls.length).toBe(calls);
      expect(readdirSync(out).sort()).toEqual(held);
      expect((await call("replay_finding", { finding: "1", expect: expect_, out: join(out, "x.scenario.yaml") })).json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("inside the run's folder") } });

      // With run_now: the screen does not show it, so the finding is reproduced. The replay fails a check, so it has findings of its own.
      provider.visibleText = ["Total 12.00"];
      provider.screen = { app: "com.example.app", elements: [{ ref: "@e1", role: "button" }], truncated: false, warnings: [] };
      const replayed = (await call("replay_finding", { finding: "The total is wrong", expect: expect_, run_now: true })).json;
      expect(replayed).toMatchObject({
        number: 1,
        status: "reproduced",
        finding: { evidence: "screenshot", replay: { status: "reproduced", scenario: "shop-finding-1-replay.scenario.yaml", run: "replay-1" } },
        replayProofPath: join(out, "replay-1", "proof.html"),
        proofPath: join(out, "proof.html"),
      });
      expect(JSON.stringify(replayed)).not.toContain("hunter22x");
      expect(existsSync(join(out, "replay-1", "findings.json"))).toBe(true);
      expect(readFileSync(join(out, "proof.html"), "utf8")).toContain("reproduced by replay");
      // The run's report and verdict are as they were.
      expect(readFileSync(join(out, "report.json"), "utf8")).toBe(report);
      // The default run is still the finding's run, not the replay's: a claim goes there, and so does the next replay.
      expect((await call("add_finding", { title: "Pay is too easy to hit", checkpoint: "home" })).json).toMatchObject({ findingsPath: join(out, "findings.json"), count: 2 });
      expect((await call("replay_finding", { finding: "2", expect: expect_, run_now: true })).json).toMatchObject({ number: 2, finding: { title: "Pay is too easy to hit" }, replayDir: join(out, "replay-2") });

      // Modes that do not go together.
      expect((await call("replay_finding", { finding: "1", expect: expect_, record: join(out, "replay-1") })).json).toMatchObject({ error: { code: "USAGE" } });
      expect((await call("replay_finding", { finding: "1", run: out })).json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("expect") } });

      // The replay run by itself, into a folder of the run's folder, then recorded: the fix is in.
      provider.visibleText = ["Total 21.00"];
      await call("run_scenario", { path: beside, out: join(out, "replay-1") });
      const recorded = (await call("replay_finding", { finding: "1", record: join(out, "replay-1") })).json;
      expect(recorded).toMatchObject({ status: "not-reproduced", finding: { replay: { status: "not-reproduced", run: "replay-1" } } });
      // A replay's folder that is not a folder of the run's folder is refused.
      await call("run_scenario", { path: beside, out: join(outside, "beside") });
      expect((await call("replay_finding", { finding: "1", run: out, record: join(outside, "beside") })).json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("not inside") } });
    } finally {
      if (roots === undefined) delete process.env["TAPDANCE_ALLOWED_ROOTS"];
      else process.env["TAPDANCE_ALLOWED_ROOTS"] = roots;
    }
  });

  // MOCKED (FakeProvider): what a host says each model can start is for the screen matrix, and is left out of the tool's answer.
  it("list_devices leaves out the OS versions of each model, for one host and for several", async () => {
    const provider = new FakeProvider();
    const entry = { platform: "android" as const, models: ["Pixel 8"], osVersions: ["34", "35"], modelOsVersions: { "Pixel 8": ["35"] } };
    const one = { catalog: [entry], capacity: [], devices: [], queueDepth: 0, notes: [] };
    provider.inventory = async () => ({ ...one, hosts: [{ target: "a", endpoint: "http://a.test", reachable: true, inventory: one }, { target: "b", endpoint: "http://b.test", reachable: false, error: "no answer" }] });
    const { call } = await connect(provider);
    const r = (await call("list_devices")).json as { catalog: unknown[]; hosts: Array<{ inventory?: { catalog: unknown[] } }> };
    expect(r.catalog).toEqual([{ platform: "android", models: ["Pixel 8"], osVersions: ["34", "35"], modelsTruncated: false }]);
    expect(r.hosts.map((h) => h.inventory?.catalog)).toEqual([[{ platform: "android", models: ["Pixel 8"], osVersions: ["34", "35"] }], undefined]);
  });

  // No device: the two tools read tester type files and answer text. The project is the folder the test server runs in.
  it("list_tester_types and get_tester_brief: the built-in types and the project's own, a brief with its calls filled, and no step in the session's scenario", async () => {
    const { call, tapdance } = await connect();
    const dir = testerTypesDir(tapdance.resolved);
    const listed = (await call("list_tester_types")).json as { folder: string; testerTypes: Array<Record<string, unknown>> };
    expect(listed.folder).toBe(dir);
    expect(listed.testerTypes.map((t) => t["name"])).toEqual((await builtInTesterTypes()).map((t) => t.name));
    expect(listed.testerTypes.find((t) => t["name"] === "reads-everything")).toEqual({
      name: "reads-everything",
      title: "A person who reads every word, at the largest text size",
      variant: "light-largest",
      budget: { steps: 60, minutes: 20 },
      source: "built-in",
    });
    const got = (await call("get_tester_brief", { name: "reads-everything", app_id: "dev.tapdance.demo", platform: "android" })).json as { testerType: Record<string, unknown>; brief: string };
    const type = await getTesterType(dir, "reads-everything");
    expect(got).toEqual({ testerType: type, brief: testerBrief(type, { appId: "dev.tapdance.demo", platform: "android" }) });
    expect(got.brief).toContain('launch_app {"app_id":"dev.tapdance.demo","relaunch":true}');
    // An answer goes through the redaction of secrets: no word of a brief is taken for one.
    for (const [tool, name] of [["get_tester_brief", "security"], ["get_persona_brief", "tries-to-get-in"]] as const) {
      const brief = ((await call(tool, { name })).json as { brief: string }).brief;
      expect(brief, tool).not.toContain("[REDACTED]");
      expect(brief, tool).toContain('clipboard {"action":"get"}  (shell: tapdance device clipboard get)');
    }
    // A type of the project replaces the built-in one, and both tools say so.
    mkdirSync(dir);
    writeFileSync(join(dir, "first-run.yaml"), "name: first-run\ntitle: Our own first run\nmission: [Sign up.]\nfinding: [No home screen.]\nbudget: { minutes: 5 }\n");
    const own = ((await call("list_tester_types")).json as { testerTypes: Array<Record<string, unknown>> }).testerTypes.find((t) => t["name"] === "first-run");
    expect(own).toMatchObject({ title: "Our own first run", source: "project", path: join(dir, "first-run.yaml"), replacesBuiltIn: true });
    expect(((await call("get_tester_brief", { name: "first-run" })).json as { brief: string }).brief).toContain("which replaces the built-in type of this name");
    // Asking for a brief is a read: the session's scenario gets no step and no comment for it.
    await call("lease_device", { platform: "android" });
    await call("launch_app", { app_id: "dev.tapdance.demo" });
    const session = readFileSync(join(tapdance.artifacts.sessionDir(tapdance.sessionId), "session.scenario.yaml"), "utf8");
    expect(session).toContain("launch_app");
    expect(session).not.toMatch(/tester/);
    const unknown = await call("get_tester_brief", { name: "nobody" });
    expect(unknown.isError).toBe(true);
    expect(unknown.json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("says-no") } });
    expect((await call("get_tester_brief", { name: "offline", platform: "ios" })).json).toMatchObject({ error: { code: "NOT_SUPPORTED" } });
  });

  // No device: the two tools read persona and tester type files and answer text. The project is the folder the test server runs in.
  it("list_personas and get_persona_brief: the built-in personas and the project's own, a brief with its calls filled, no folder but the project's, and no step in the session's scenario", async () => {
    const { call, tapdance } = await connect();
    const [dir, typesDir] = [personasDir(tapdance.resolved), testerTypesDir(tapdance.resolved)];
    const listed = (await call("list_personas")).json as { folder: string; personas: Array<Record<string, unknown>> };
    expect(listed.folder).toBe(dir);
    expect(listed.personas.map((p) => p["name"])).toEqual((await builtInPersonas()).map((p) => p.name));
    expect(listed.personas.find((p) => p["name"] === "on-the-move")).toEqual({
      name: "on-the-move",
      title: "Someone on the move, who is interrupted and loses the connection",
      types: ["interrupted", "offline"],
      platforms: ["android"],
      budget: { steps: 95, minutes: 35 },
      source: "built-in",
    });
    const got = (await call("get_persona_brief", { name: "reads-and-goes-back", app_id: "dev.tapdance.demo", platform: "android" })).json as { persona: Record<string, unknown>; brief: string };
    const { persona, testerTypes } = await getPersona(dir, typesDir, "reads-and-goes-back");
    expect(got).toEqual({ persona, brief: personaBrief(persona, testerTypes, { appId: "dev.tapdance.demo", platform: "android" }) });
    expect(got.brief).toContain('launch_app {"app_id":"dev.tapdance.demo","relaunch":true}');
    // The folders are the project's own: neither tool takes a path, a folder or a file.
    for (const extra of [{ folder: "/etc" }, { path: "../other" }, { dir: "/tmp" }]) {
      expect((await call("list_personas", extra)).isError, JSON.stringify(extra)).toBe(true);
      expect((await call("get_persona_brief", { name: "on-the-move", ...extra })).isError, JSON.stringify(extra)).toBe(true);
    }
    // A persona of the project is made of the project's own type, replaces the built-in one of its name, and both tools say so.
    mkdirSync(dir);
    mkdirSync(typesDir);
    writeFileSync(join(typesDir, "shopper.yaml"), "name: shopper\ntitle: A person who buys one thing\nmission: [Put one item into the cart.]\nfinding: [A wrong total.]\nbudget: { minutes: 5 }\n");
    writeFileSync(join(dir, "on-the-move.yaml"), "name: on-the-move\ntitle: Someone who buys on the way\ntypes: [shopper, in-a-hurry]\ntask: [Buy one thing.]\n");
    const own = ((await call("list_personas")).json as { personas: Array<Record<string, unknown>> }).personas.find((p) => p["name"] === "on-the-move");
    expect(own).toEqual({ name: "on-the-move", title: "Someone who buys on the way", types: ["shopper", "in-a-hurry"], budget: { steps: 50, minutes: 15 }, source: "project", path: join(dir, "on-the-move.yaml"), replacesBuiltIn: true });
    const mine = (await call("get_persona_brief", { name: "on-the-move" })).json as { persona: Record<string, unknown>; brief: string };
    expect(mine.persona).toMatchObject({ task: ["Buy one thing."], replacesBuiltIn: true });
    expect(mine.brief).toContain("which replaces the built-in persona of this name");
    expect(mine.brief).toContain(`Type 1 of 2: shopper (this project's file ${join(typesDir, "shopper.yaml")}). A person who buys one thing\n`);
    // Asking for a brief is a read: the session's scenario gets no step and no comment for it.
    await call("lease_device", { platform: "android" });
    await call("launch_app", { app_id: "dev.tapdance.demo" });
    const session = readFileSync(join(tapdance.artifacts.sessionDir(tapdance.sessionId), "session.scenario.yaml"), "utf8");
    expect(session).toContain("launch_app");
    expect(session).not.toMatch(/persona/);
    // A name is looked up in the list, never opened as a path.
    expect((await call("get_persona_brief", { name: "../tapdance-testers/first-run" })).json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("No persona is named") } });
    const unknown = await call("get_persona_brief", { name: "nobody" });
    expect(unknown.isError).toBe(true);
    expect(unknown.json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("new-and-says-no") } });
    // The built-in on-the-move was replaced above; a persona of the project that is for Android only is refused on iOS.
    writeFileSync(join(dir, "commuter.yaml"), "name: commuter\ntitle: Someone on a train\ntypes: [offline]\n");
    expect((await call("get_persona_brief", { name: "commuter", platform: "ios" })).json).toMatchObject({ error: { code: "NOT_SUPPORTED" } });
  });

  // MOCKED (FakeProvider, which has no device settings): the tool's arguments and the project-directory rule, not a matrix on a device.
  it("run_screen_matrix: path or scenario, out inside the project, and a device that takes no settings is an error, not a matrix", async () => {
    const { call } = await connect();
    const scenario = { name: "x", steps: [{ press_key: { key: "home" } }] };
    expect((await call("run_screen_matrix", {})).json).toMatchObject({ error: { code: "USAGE", message: "Give exactly one of path, scenario" } });
    expect((await call("run_screen_matrix", { scenario, path: "x.scenario.yaml" })).json).toMatchObject({ error: { code: "USAGE" } });
    await call("lease_device", { platform: "android" });
    const outside = realpathSync(await mkdtemp(join(tmpdir(), "td-mcp-out-")));
    expect((await call("run_screen_matrix", { scenario, out: outside })).json).toMatchObject({ error: { code: "FORBIDDEN" } });
    // The settings are set before the first step: a provider without them stops the matrix there, and the session's lease stays.
    const refused = await call("run_screen_matrix", { scenario });
    expect(refused.isError).toBe(true);
    expect(refused.json).toMatchObject({ error: { code: "NOT_SUPPORTED" } });
    expect((await call("get_device_status")).json).toMatchObject({ device: { platform: "android" } });
    // variants reaches the matrix, which refuses a name given twice; a name that is no variant does not pass the tool's input.
    expect((await call("run_screen_matrix", { scenario, variants: ["landscape", "landscape"] })).json).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("each once") } });
    expect((await call("run_screen_matrix", { scenario, variants: ["sideways"] })).isError).toBe(true);
    const tool = TOOLS.find((t) => t.name === "run_screen_matrix")!;
    expect(tool.input.safeParse({ scenario, variants: ["sideways"] }).success).toBe(false);
    expect(tool.input.safeParse({ scenario, variants: ["light-default", "landscape", "reduced-motion"] }).success).toBe(true);
    for (const word of ["matrix.png", "matrix.html", "matrix.json", "flags", "restored", "keep_lease", "error names the variant", "can keep its old text size", "variants", "landscape", "reduced-motion", "right-to-left", "long-words", "app.id", "Android 13"]) expect(tool.description, word).toContain(word);
    expect(tool.input.safeParse({ scenario, variants: ["right-to-left", "long-words"] }).success).toBe(true);
    for (const word of ["high-contrast", "high contrast text", "Increase Contrast", "restored.highContrast"]) expect(tool.description, word).toContain(word);
    expect(tool.input.safeParse({ scenario, variants: ["high-contrast"] }).success).toBe(true);
    // A variant on a device of its own reaches the matrix, which refuses it while the session holds a device: that device stays.
    expect(tool.input.safeParse({ scenario, variants: ["light-default", "small-screen", "tablet", "oldest-os"] }).success).toBe(true);
    expect((await call("run_screen_matrix", { scenario, variants: ["light-default", "tablet"] })).json).toMatchObject({ error: { code: "LEASE_ALREADY_HELD", message: expect.stringContaining("tablet") } });
    expect((await call("get_device_status")).json).toMatchObject({ device: { platform: "android" } });
    for (const word of ["small-screen", "tablet", "oldest-os", "list_devices", "variants[].device", "variants[].error", "not compared"]) expect(tool.description, word).toContain(word);
    expect(tool.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: false });
  });

  it("runs lease → install → launch → inspect → tap → screenshot → release", async () => {
    const { call, provider } = await connect();
    expect((await call("tap", { text: "Sign in" })).json).toMatchObject({ error: { code: "NO_ACTIVE_LEASE" } });
    const leased = await call("lease_device", { platform: "android", device: "Pixel 8" });
    expect(leased.json).toMatchObject({ device: { model: "Pixel 8", platform: "android" } });
    expect((await call("launch_app", { app_id: "com.example.app" })).json).toMatchObject({ ok: true });
    const screen = await call("inspect_screen");
    expect(screen.json).toMatchObject({ elements: [{ ref: "@e1", label: "Sign in" }] });
    const tapped = await call("tap", { ref: "@e1" });
    expect(tapped.json).toMatchObject({ ok: true, changes: ['+ @e2 [text-field] "Email"'] });
    expect(provider.calls.find((c) => c.method === "tap")?.args[0]).toEqual({ kind: "ref", ref: "e1" });
    const shot = await call("take_screenshot", { note: "after tap" });
    expect(shot.content.some((c) => c.type === "image")).toBe(true);
    // The first entry is the session's actions as a scenario, there since launch_app.
    expect((await call("get_test_artifacts")).json).toMatchObject({ artifacts: [{ kind: "other", path: expect.stringMatching(/session\.scenario\.yaml$/) }, { kind: "screenshot", note: "after tap" }] });
    expect((await call("wait_for", { text: "Welcome" })).json).toMatchObject({ found: true });
    expect((await call("handle_alert", { action: "get" })).json).toMatchObject({ present: true, buttons: ["Allow", "Don't Allow"] });
    expect((await call("lease_device", { platform: "android" })).json).toMatchObject({ reused: true });
    expect((await call("release_device")).json).toMatchObject({ released: true });
  });

  // MOCKED (FakeProvider): the screen's refs carry their snapshot suffix the way agent-device 0.22.15 takes it (-s).
  // An agent may still give one the earlier way (~s), from a saved scenario or from what it read before.
  it("taps a ref whose suffix is written -s or ~s as the screen printed it, and writes it to session.scenario.yaml as text or id", async () => {
    for (const s of ["-s", "~s"]) {
      const provider = new FakeProvider();
      provider.screen = {
        ...provider.screen,
        elements: [
          { ref: "@e1-s3", role: "button", label: "Sign in" },
          { ref: "@e2-s3", role: "text-field", label: "Email", identifier: "email_field" },
          { ref: "@e3-s3", role: "button", label: "Next" },
        ],
      };
      // Each tap's reply names @e3 again in its changes: from there @e3 is another element than the one inspected.
      const tap = provider.tap.bind(provider);
      provider.tap = async (handle, target) => ({ ...(await tap(handle, target)), changes: ['+ @e3-s3 [button] "Next"'] });
      const { call, tapdance } = await connect(provider);
      await call("lease_device", { platform: "android", device: "Pixel 8" });
      await call("launch_app", { app_id: "com.example.app" });
      await call("inspect_screen");
      expect((await call("tap", { ref: `@e1${s}3` })).isError, s).not.toBe(true);
      expect((await call("type_text", { text: "first", into_ref: `@e2${s}3` })).isError, s).not.toBe(true);
      await call("tap", { ref: `@e3${s}3` });
      expect(provider.calls.filter((c) => c.method === "tap").map((c) => c.args[0]), s).toEqual([{ kind: "ref", ref: "e1-s3" }, { kind: "ref", ref: "e3-s3" }]);
      expect(provider.calls.find((c) => c.method === "typeText")?.args[1], s).toEqual({ kind: "ref", ref: "e2-s3" });
      const scenario = parseScenario(readFileSync(join(tapdance.artifacts.sessionDir(tapdance.sessionId), "session.scenario.yaml"), "utf8"));
      expect(scenario.steps.slice(0, 4).map((x) => ({ [x.action]: x.args })), s).toEqual([
        { launch_app: { app_id: "com.example.app" } },
        { tap: { text: "Sign in" } },
        { type_text: { text: "first", into_id: "email_field" } },
        { tap: { ref: `@e3${s}3` } },
      ]);
    }
  });

  // MOCKED (FakeProvider): that the server writes down what the session did, in a form run_scenario takes back.
  // It does not prove that the replay drives a real app the same way.
  it("keeps the session's actions as session.scenario.yaml, with refs written as id or text, and run_scenario replays the file", async () => {
    const provider = new FakeProvider();
    provider.screen = {
      ...provider.screen,
      elements: [
        { ref: "@e1", role: "button", label: "Sign in" },
        { ref: "@e2", role: "text-field", label: "Email", identifier: "email_field" },
        { ref: "@e3", role: "button", label: "Next" },
        { ref: "@e4", role: "button", label: "Next" },
      ],
    };
    const { call, tapdance } = await connect(provider);
    const file = join(tapdance.artifacts.sessionDir(tapdance.sessionId), "session.scenario.yaml");
    await call("lease_device", { platform: "android", device: "Pixel 8" });
    await call("inspect_screen");
    // Leasing and reading are not steps: there is nothing to replay yet, so there is no file.
    expect(existsSync(file)).toBe(false);
    expect((await call("install_app", { path: "./build/App.app" })).isError).not.toBe(true);
    expect(existsSync(file)).toBe(true);
    await call("launch_app", { app_id: "com.example.app" });
    await call("inspect_screen");
    // The tap's reply names a new @e2 in its changes: from here @e2 is that element, not the one inspected.
    await call("tap", { ref: "@e1" });
    await call("type_text", { text: "first", into_ref: "@e2" });
    await call("inspect_screen");
    await call("type_text", { text: "ada@example.com", into_ref: "e2" });
    // Two elements are labelled "Next": neither text nor id names this one, so the ref stays, with a note.
    await call("tap", { ref: "@e4" });
    provider.failNext("tap", new Error("the device went away"));
    expect((await call("tap", { text: "Nope" })).isError).toBe(true);
    await call("wait_for", { text: "Welcome" });
    await call("take_screenshot", { note: "signed in" });

    const source = readFileSync(file, "utf8");
    const scenario = parseScenario(source);
    expect(scenario).toMatchObject({ device: { platform: "android", device: "Pixel 8" }, app: { id: "com.example.app" } });
    expect(scenario.steps.map((s) => ({ [s.action]: s.args }))).toEqual([
      // The whole path: a replay reads a relative one from the folder of the file, which is not the project.
      { install_app: { path: resolve("./build/App.app") } },
      { launch_app: { app_id: "com.example.app" } },
      { tap: { text: "Sign in" } },
      { type_text: { text: "first", into_ref: "@e2" } },
      { type_text: { text: "ada@example.com", into_id: "email_field" } },
      { tap: { ref: "@e4" } },
      { wait_for: { text: "Welcome" } },
      { checkpoint: { name: "signed in" } },
    ]);
    // What will not replay as it happened is said in the file itself, as comments.
    expect(source).toMatch(/^# .*targets a ref \(@e4\)/m);
    expect(source).toMatch(/^# .*\(tap\) failed/m);
    expect((await call("get_test_artifacts")).json).toMatchObject({ artifacts: expect.arrayContaining([expect.objectContaining({ kind: "other", path: file })]) });

    // The file is inside the artifacts folder of the project; the test's project is a temp folder, hence the root.
    const roots = process.env["TAPDANCE_ALLOWED_ROOTS"];
    process.env["TAPDANCE_ALLOWED_ROOTS"] = realpathSync(tapdance.artifacts.root);
    try {
      provider.calls.length = 0;
      const replay = await call("run_scenario", { path: file });
      expect(replay.isError).not.toBe(true);
      expect((replay.json["steps"] as Array<{ status: string }>).map((s) => s.status)).toEqual(["pass", "pass", "pass", "pass", "pass", "pass", "pass", "pass"]);
      expect(provider.calls.filter((c) => c.method === "tap").map((c) => c.args[0])).toEqual([{ kind: "text", text: "Sign in" }, { kind: "ref", ref: "e4" }]);
      expect(provider.calls.filter((c) => c.method === "installApp").map((c) => c.args[0])).toEqual([resolve("./build/App.app")]);
    } finally {
      if (roots === undefined) delete process.env["TAPDANCE_ALLOWED_ROOTS"];
      else process.env["TAPDANCE_ALLOWED_ROOTS"] = roots;
    }
    // The replay is not an action of the session: the file still holds the eight steps.
    expect(parseScenario(readFileSync(file, "utf8")).steps).toHaveLength(8);
  });

  // MOCKED (FakeProvider): the reply's text, not a real screen.
  it("inspect_screen answers compact JSON that holds every field of the screen; other tools keep their indented JSON", async () => {
    const { call, provider } = await connect();
    await call("lease_device", { platform: "android" });
    provider.screen = {
      ...provider.screen,
      viewport: { width: 393, height: 852 },
      elements: [{ ref: "@e1", role: "button", label: "Sign in", identifier: "sign-in", enabled: false, states: ["focused"], rect: { x: 16, y: 640, width: 361, height: 48 }, depth: 3 }],
    };
    const text = (await call("inspect_screen", { all: true })).content.find((c) => c.type === "text")!.text!;
    expect(JSON.parse(text)).toEqual(provider.screen);
    expect(text).toBe(JSON.stringify(provider.screen));
    expect(text).not.toContain("\n");
    expect((await call("get_device_status")).content.find((c) => c.type === "text")!.text).toContain('{\n "device": {\n');
  });

  it("install_app from_ci: exactly one of path and from_ci, strict inside, passed to the provider (FakeProvider, mocked)", async () => {
    const input = TOOLS.find((t) => t.name === "install_app")!.input;
    expect(input.safeParse({ from_ci: { repo: "acme/app", artifact: "app-debug", run: "42" } }).success).toBe(true);
    for (const bad of [
      { from_ci: { repo: "acme/app", artifact: "app-debug", url: "https://evil.example/x.apk" } },
      { from_ci: { repo: "acme/app", artifact: "app-debug", path: "/etc/passwd" } },
      { from_ci: { repo: "acme/app", artifact: "--paginate" } },
      { from_ci: { repo: "acme/app", artifact: "a", run: "42; id" } },
      { from_ci: { repo: "acme/app" } },
    ]) {
      expect(input.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
    const seen: unknown[] = [];
    class CiProvider extends FakeProvider {
      async installFromCi(_handle: unknown, request: unknown) {
        seen.push(request);
        return { repo: "acme/app", runId: "42", sha: "d".repeat(40), branch: "main", artifact: "app-debug", apkSha256: "0123456789ab", cached: false, installed: true };
      }
    }
    const { call } = await connect(new CiProvider());
    await call("lease_device", { platform: "android" });
    expect((await call("install_app", {})).json).toMatchObject({ error: { code: "USAGE" } });
    expect((await call("install_app", { path: "./app.apk", from_ci: { repo: "acme/app", artifact: "app-debug" } })).json).toMatchObject({ error: { code: "USAGE" } });
    expect((await call("install_app", { from_ci: { repo: "acme/app", artifact: "app-debug", run: "42", branch: "main" } })).json).toMatchObject({ error: { code: "USAGE" } });
    expect(seen).toHaveLength(0);
    const r = await call("install_app", { from_ci: { repo: "acme/app", artifact: "app-debug", branch: "main" } });
    expect(r.json).toMatchObject({ installed: { runId: "42", installed: true } });
    expect(seen).toEqual([{ repo: "acme/app", artifact: "app-debug", branch: "main" }]);
    // The plain FakeProvider cannot install from CI: refused, not faked.
    const plain = await connect();
    await plain.call("lease_device", { platform: "android" });
    expect((await plain.call("install_app", { from_ci: { repo: "acme/app", artifact: "app-debug" } })).json).toMatchObject({ error: { code: "NOT_SUPPORTED" } });
  });

  it("install_app and build_app: launch relaunches the app, replies name the package, reused and the next call; refusals use MCP syntax (FakeProvider, mocked; #88 #89)", async () => {
    const launched: string[] = [];
    let refuse = false;
    class HostProvider extends FakeProvider {
      async installFromCi() {
        return { repo: "acme/app", runId: "42", sha: "d".repeat(40), branch: "main", artifact: "app-debug", apkSha256: "0123456789ab", cached: true, installed: true, appId: "com.measify.pianolune", versionCode: 3 };
      }
      async buildApp() {
        if (refuse) {
          throw new TapdanceError("DEVICE_ERROR", "Installing the build failed: Failure [INSTALL_FAILED_VERSION_DOWNGRADE]", {
            hint: 'Uninstall com.measify.pianolune first (MCP uninstall_app {app_id: "com.measify.pianolune"}; CLI `tapdance app uninstall com.measify.pianolune`; its data goes), then install again.',
            details: { reason: "INSTALL_DOWNGRADE", appId: "com.measify.pianolune" },
          });
        }
        // A guard from before #88 leaves `reused` out of a fresh build's reply.
        return { sha: "b".repeat(40), seconds: 15, artifact: "androidApp-debug.apk", installed: true, appId: "com.measify.pianolune" };
      }
      override async launchApp(handle: Parameters<FakeProvider["launchApp"]>[0], appId: string) {
        launched.push(appId);
        return super.launchApp(handle, appId);
      }
    }
    const input = (name: string) => TOOLS.find((t) => t.name === name)!.input;
    expect(input("build_app").safeParse({ repo: "https://github.com/acme/app", ref: "main", launch: "com.measify.pianolune" }).success).toBe(true);
    expect(input("build_app").safeParse({ repo: "https://github.com/acme/app", ref: "main", launch: "com.x; reboot" }).success).toBe(false);
    expect(input("install_app").safeParse({ from_ci: { repo: "acme/app", artifact: "app-debug" }, launch: "com.measify.pianolune" }).success).toBe(true);
    const { call } = await connect(new HostProvider());
    await call("lease_device", { platform: "android" });

    const ci = await call("install_app", { from_ci: { repo: "acme/app", artifact: "app-debug" } });
    expect(ci.json).toMatchObject({ installed: { appId: "com.measify.pianolune", cached: true }, next: 'launch_app {app_id: "com.measify.pianolune"}' });
    expect(launched).toEqual([]);
    const ciLaunched = await call("install_app", { from_ci: { repo: "acme/app", artifact: "app-debug" }, launch: "com.measify.pianolune" });
    expect(ciLaunched.json).toMatchObject({ launched: "com.measify.pianolune", next: "inspect_screen" });
    expect(launched).toEqual(["com.measify.pianolune"]);

    const built = await call("build_app", { repo: "https://github.com/acme/app", ref: "main", launch: "com.other.app" });
    expect(built.json).toMatchObject({ sha: "b".repeat(40), ref: "main", reused: false, appId: "com.measify.pianolune", launched: "com.other.app", warning: expect.stringContaining("com.measify.pianolune") });
    expect(launched.at(-1)).toBe("com.other.app");

    refuse = true;
    const refused = await call("build_app", { repo: "https://github.com/acme/app", ref: "main" });
    const error = (refused.json as { error: { code: string; hint: string } }).error;
    expect(error.code).toBe("DEVICE_ERROR");
    expect(error.hint).toContain('uninstall_app {app_id: "com.measify.pianolune"}');
    expect(error.hint).not.toContain("tapdance");
  });

  it("confines install paths to the project", async () => {
    const { call } = await connect();
    await call("lease_device", { platform: "android" });
    const r = await call("install_app", { path: "/etc/hosts" });
    expect(r.json).toMatchObject({ error: { code: "FORBIDDEN" } });
  });

  it("returns structured, actionable errors", async () => {
    const { call } = await connect();
    await call("lease_device", { platform: "android" });
    const both = await call("tap", { text: "a", ref: "@e1" });
    expect(both.isError).toBe(true);
    expect(both.json).toMatchObject({ error: { code: "USAGE" } });
    const swipe = await call("swipe", { direction: "up", from_x: 1 });
    expect(swipe.json).toMatchObject({ error: { code: "USAGE" } });
    const bad = await call("launch_app", { app_id: "rm -rf /" });
    expect(bad.isError).toBe(true);
    expect(String(bad.json["raw"])).toMatch(/app_id/);
  });

  it("types into a named field", async () => {
    const { call, provider } = await connect();
    await call("lease_device", { platform: "ios" });
    await call("type_text", { text: "hello@example.com", into_text: "Email" });
    expect(provider.calls.find((c) => c.method === "typeText")?.args).toEqual(["hello@example.com", { kind: "text", text: "Email" }]);
  });
});

describe("execute_tool (MOCKED executable: proves pass-through, not asc itself)", () => {
  async function withFakeAsc(config: Record<string, unknown> = {}) {
    const { mkdtemp, writeFile, chmod } = await import("node:fs/promises");
    const bin = await mkdtemp(join(tmpdir(), "td-fake-bin-"));
    await writeFile(
      join(bin, "asc"),
      '#!/bin/sh\necho "args:$*"\necho "ro:${ASC_READ_ONLY:-unset}"\necho "leak:${SECRET_FROM_PARENT:-none}"\necho "-----BEGIN PRIVATE KEY-----"\necho "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC"\necho "-----END PRIVATE KEY-----"\nexit 3\n',
    );
    await chmod(join(bin, "asc"), 0o755);
    const cwd = await mkdtemp(join(tmpdir(), "td-tool-"));
    const home = await mkdtemp(join(tmpdir(), "td-tool-home-"));
    // tools.* are user-only settings: a project's tapdance.config.json cannot set them.
    await writeFile(join(home, "config.json"), JSON.stringify(config));
    const tapdance = await Tapdance.create({
      cwd,
      env: { TAPDANCE_HOME: home, PATH: `${bin}:/usr/bin:/bin`, SECRET_FROM_PARENT: "s3cr3t", ASC_KEY_ID: "KEYID" },
      session: { id: "tool-test", source: "test" },
      provider: new FakeProvider(),
    });
    const server = createMcpServer(tapdance);
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "test", version: "0" });
    await Promise.all([server.connect(a), client.connect(b)]);
    return async (args: Record<string, unknown>) => {
      const r = (await client.callTool({ name: "execute_tool", arguments: args })) as { content: Array<{ text?: string }>; isError?: boolean };
      return { isError: r.isError, json: JSON.parse(r.content[0]!.text!) as Record<string, unknown> };
    };
  }

  it("forwards a subcommand Tapdance has never heard of, unchanged", async () => {
    const exec = await withFakeAsc();
    const r = await exec({ tool: "asc", args: ["brand-new-2027-command", "--flag", "value with spaces", "$(rm -rf /)"] });
    expect(r.json["exitCode"]).toBe(3);
    expect(r.json["stdout"]).toContain("args:brand-new-2027-command --flag value with spaces $(rm -rf /)");
  });

  it("runs asc read-only for agents and keeps parent secrets and keys out", async () => {
    const exec = await withFakeAsc();
    const r = await exec({ tool: "asc", args: ["apps", "list"] });
    expect(r.json).toMatchObject({ readOnly: true });
    expect(r.json["stdout"]).toContain("ro:1");
    expect(r.json["stdout"]).toContain("leak:none");
    expect(r.json["stdout"]).not.toContain("MIIEvQIBADANBg");
  });

  it("allows mutation only when the user authorized it in config", async () => {
    const denied = await (await withFakeAsc())({ tool: "asc", args: ["publish"], allow_mutation: true });
    expect(denied.json["stdout"]).toContain("ro:1");
    const allowed = await (await withFakeAsc({ tools: { allowMutation: ["asc"] } }))({ tool: "asc", args: ["publish"], allow_mutation: true });
    expect(allowed.json["stdout"]).toContain("ro:unset");
  }, 20_000); // two fake-tool spawns; slow when the whole suite runs in parallel

  it("refuses tools the user has not enabled and remote targets", async () => {
    const exec = await withFakeAsc({ tools: { mcpEnabled: [] } });
    expect((await exec({ tool: "asc", args: ["--help"] })).json).toMatchObject({ error: { code: "FORBIDDEN" } });
    const exec2 = await withFakeAsc();
    expect((await exec2({ tool: "asc", args: ["--help"], target: "mac-worker-1" })).json).toMatchObject({ error: { code: "NOT_SUPPORTED" } });
    expect((await exec2({ tool: "fastlane", args: ["supply"] })).json).toMatchObject({ error: { code: "FORBIDDEN" } });
  });
});

/** A fake provider whose logs are long, for the inline-size limits. */
class LongLogProvider extends FakeProvider {
  constructor(private readonly count: number, private readonly width = 60) {
    super();
  }
  override async logs(handle: LeaseHandle) {
    await super.logs(handle);
    const lines = Array.from({ length: this.count }, (_, i) =>
      `01-01 12:00:00.000  1234  1234 ${i % 100 === 0 ? "E" : "I"} App: line ${i} ${i % 7 === 0 ? "needle" : "hay"} ${"x".repeat(this.width)}`,
    );
    return { source: "fake", lines, truncated: false };
  }
}

describe("MCP logs and apps", () => {
  it("returns at most 50 log lines inline and saves the rest", async () => {
    const { call } = await connect(new LongLogProvider(3000));
    await call("lease_device", { platform: "android" });
    const r = await call("get_logs");
    const lines = r.json["lines"] as string[];
    expect(lines.length).toBeLessThanOrEqual(50);
    expect(lines.at(-1)).toContain("line 2999");
    expect(r.json["omittedLines"]).toBeGreaterThan(0);
    expect(r.json["artifact"]).toMatchObject({ kind: "log" });
    expect(r.content.find((c) => c.type === "text")!.text!.length).toBeLessThan(12_000);
  });

  it("never returns more than 12,000 characters, even when asked for many lines", async () => {
    const { call } = await connect(new LongLogProvider(3000, 500));
    await call("lease_device", { platform: "android" });
    const r = await call("get_logs", { lines: 2000 });
    expect(r.content.find((c) => c.type === "text")!.text!.length).toBeLessThan(12_000);
    expect(r.json["omittedLines"]).toBeGreaterThan(0);
  });

  it("filters by contains and level", async () => {
    const { call, provider } = await connect(new LongLogProvider(3000));
    await call("lease_device", { platform: "android" });
    const needles = await call("get_logs", { contains: "NEEDLE", app_id: "com.example.app" });
    const lines = needles.json["lines"] as string[];
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.includes("needle"))).toBe(true);
    const errors = await call("get_logs", { level: "error" });
    expect((errors.json["lines"] as string[]).every((l) => / E App:/.test(l))).toBe(true);
    expect((errors.json["lines"] as string[]).length).toBe(30);
    expect(provider.calls.filter((c) => c.method === "lease")).toHaveLength(1);
  });

  it("lists installed apps", async () => {
    const { call } = await connect();
    await call("lease_device", { platform: "android" });
    expect((await call("list_apps")).json).toEqual({ apps: ["com.example.app"] });
  });
});

/** A fake provider that reports progress while it leases, as a booting worker would. */
class ProgressProvider extends FakeProvider {
  override async lease(sessionId: string, request: LeaseRequest, options?: { onProgress?: (m: string) => void }): Promise<LeaseHandle> {
    options?.onProgress?.("Waiting for a device");
    options?.onProgress?.("Booting Pixel 8");
    return super.lease(sessionId, request);
  }
}

describe("MCP server lifecycle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends progress notifications during a long call", async () => {
    const { client } = await connect(new ProgressProvider());
    const seen: Array<{ progress: number; message?: string }> = [];
    const r = (await client.callTool({ name: "lease_device", arguments: { platform: "android" } }, undefined, { onprogress: (p) => seen.push(p) })) as { isError?: boolean };
    expect(r.isError).toBeFalsy();
    expect(seen.length).toBeGreaterThanOrEqual(1);
    expect(seen[0]).toMatchObject({ progress: 1, message: "Waiting for a device" });
  });

  // Overlapping calls each keep their own sink; a call without a token sends to none (review).
  it("routes progress to the call it comes from", async () => {
    const router = createProgressRouter();
    const a: string[] = [];
    const b: string[] = [];
    let releaseA!: () => void;
    const first = router.run((m) => a.push(m), async () => {
      await new Promise<void>((r) => (releaseA = r));
      router.emit("from A");
    });
    await router.run((m) => b.push(m), async () => router.emit("from B"));
    await router.run(undefined, async () => router.emit("from a call without a token"));
    releaseA();
    await first;
    router.emit("outside any call");
    expect({ a, b }).toEqual({ a: ["from A"], b: ["from B"] });
  });

  it("a failing renewal check is logged, never an unhandled rejection (MOCKED current)", async () => {
    const tapdance = await Tapdance.create({
      cwd: await mkdtemp(join(tmpdir(), "td-mcp-")),
      env: { TAPDANCE_HOME: await mkdtemp(join(tmpdir(), "td-mcp-home-")) },
      session: { id: "renew-test", source: "test" },
      provider: new FakeProvider(),
    });
    vi.spyOn(tapdance, "current").mockRejectedValue(new TapdanceError("TIMEOUT", "session lock busy"));
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    vi.useFakeTimers();
    const log = vi.fn();
    const stop = startRenewal(tapdance, log);
    try {
      await vi.advanceTimersByTimeAsync(15_000);
      await vi.advanceTimersByTimeAsync(15_000);
    } finally {
      stop();
      vi.useRealTimers();
    }
    await new Promise((r) => setImmediate(r));
    process.off("unhandledRejection", onUnhandled);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("tapdance: renewal check failed: session lock busy"));
    expect(log).toHaveBeenCalledTimes(2);
    expect(unhandled).toEqual([]);
  });

  // A taken port used to be an uncaught exception and a promise that never settled (review).
  it("runHttp rejects with USAGE when the port is already in use", async () => {
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(0, "127.0.0.1", resolve));
    const address = taken.address();
    const port = typeof address === "object" && address ? address.port : 0;
    try {
      const error = await runHttp({ host: "127.0.0.1", port, authToken: "test-token" }).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(TapdanceError);
      expect(error).toMatchObject({ code: "USAGE", message: expect.stringContaining(`Port ${port}`) });
    } finally {
      await new Promise<void>((resolve) => taken.close(() => resolve()));
    }
  });
});
