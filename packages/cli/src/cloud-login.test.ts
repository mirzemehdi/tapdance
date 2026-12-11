import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionStore } from "@tapdance/core";
import { SimlockProvider } from "@tapdance/provider-simlock";
import { registerCloudCommands } from "./commands-cloud.js";

// `tapdance login` / `logout` against a mock Tapdance Cloud API (a local HTTP server, no network).
const cli = fileURLToPath(new URL("../dist/main.js", import.meta.url));

// Built from parts so no secret scanner flags this file.
const KEY = ["7|tdc", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd"].join("_");

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** Serves GET /api/tapdance/v1/me: 200 for KEY, otherwise 401 with a message that echoes the key it got. */
async function mockApi(): Promise<{ url: string; auth: string[] }> {
  const auth: string[] = [];
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const header = req.headers.authorization ?? "";
    auth.push(header);
    res.setHeader("content-type", "application/json");
    if (req.method !== "GET" || req.url !== "/api/tapdance/v1/me") {
      res.writeHead(404).end(JSON.stringify({ error: { code: "invalid_request", message: "no such route" } }));
    } else if (header === `Bearer ${KEY}`) {
      res.writeHead(200).end(
        JSON.stringify({
          account: { id: "acc_1", email: "dev@example.com" },
          balance_cents: 1234,
          currency: "USD",
          low_balance: false,
          top_up_url: "https://example.com/top-up",
          platforms: ["android"],
          limits: { machines: 1, guard_tokens: 5 },
        }),
      );
    } else {
      res.writeHead(401).end(JSON.stringify({ error: { code: "unauthenticated", message: `Unknown key ${header.replace("Bearer ", "")}` } }));
    }
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/tapdance/v1`, auth };
}

/** Runs the built CLI without blocking this process, so the mock server can answer it. */
function tapdance(args: string[], env: Record<string, string>, input?: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [cli, ...args], {
      cwd: mkdtempSync(join(tmpdir(), "td-cwd-")),
      env: { PATH: process.env["PATH"] ?? "", TAPDANCE_SESSION_ID: "cloud-login-test", ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("close", (code) => done({ code, stdout, stderr }));
    child.stdin.end(input ?? "");
  });
}

const home = () => mkdtempSync(join(tmpdir(), "td-cloud-"));

describe("tapdance login / logout (mock API)", () => {
  it("checks the key with GET /me, saves it with mode 600 and never prints it", async () => {
    const api = await mockApi();
    const dir = home();
    const env = { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url };
    const text = await tapdance(["login", "--key-stdin"], env, `${KEY}\n`);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("dev@example.com");
    expect(text.stdout).toContain("12.34 USD");
    expect(api.auth).toEqual([`Bearer ${KEY}`]);
    const file = join(dir, "credentials.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ cloud: { apiKey: KEY, url: api.url } });

    // The key from TAPDANCE_API_KEY, with --json.
    const json = await tapdance(["--json", "login"], { ...env, TAPDANCE_API_KEY: KEY });
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({ account: { email: "dev@example.com" }, balanceCents: 1234, currency: "USD" });
    for (const r of [text, json]) expect(`${r.stdout}${r.stderr}`).not.toContain("tdc_");
  });

  it("checks a key from TAPDANCE_API_KEY and uses it without saving it; a key piped with --key-stdin is the one checked and saved", async () => {
    const api = await mockApi();
    const dir = home();
    const file = join(dir, "credentials.json");
    const env = { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url, TAPDANCE_API_KEY: KEY };
    const text = await tapdance(["login"], env);
    expect(text.code, text.stderr).toBe(0);
    expect(text.stdout).toContain("dev@example.com");
    expect(text.stdout).toContain("12.34 USD");
    expect(text.stdout).toContain("using the key in TAPDANCE_API_KEY; nothing saved on this computer");
    expect(text.stdout).not.toContain("key saved in");
    const json = await tapdance(["--json", "login"], env);
    expect(json.code).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({ account: { email: "dev@example.com" }, balanceCents: 1234, saved: false });
    expect(api.auth).toEqual([`Bearer ${KEY}`, `Bearer ${KEY}`]);
    expect(existsSync(file)).toBe(false);
    for (const r of [text, json]) expect(`${r.stdout}${r.stderr}`).not.toContain("tdc_");

    // Both given: the piped key is checked and saved, the environment's is not sent.
    const other = ["3|tdc", "WrongWrongWrongWrongWrong0123456789"].join("_");
    const both = await tapdance(["--json", "login", "--key-stdin"], { ...env, TAPDANCE_API_KEY: other }, `${KEY}\n`);
    expect(both.code).toBe(0);
    expect(JSON.parse(both.stdout)).toMatchObject({ saved: file });
    expect(api.auth).toHaveLength(3);
    expect(api.auth[2]).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ cloud: { apiKey: KEY, url: api.url } });
  });

  it("refuses a wrong key with AUTH_FAILED, exit 5, nothing saved and the key redacted", async () => {
    const api = await mockApi();
    const dir = home();
    const wrong = ["3|tdc", "WrongWrongWrongWrongWrong0123456789"].join("_");
    const r = await tapdance(["--json", "login", "--key-stdin"], { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url }, wrong);
    expect(r.code).toBe(5);
    expect(JSON.parse(r.stdout)).toMatchObject({ error: { code: "AUTH_FAILED" } });
    expect(`${r.stdout}${r.stderr}`).not.toContain("tdc_");
    const text = await tapdance(["login", "--key-stdin"], { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url, TAPDANCE_DEBUG: "1" }, wrong);
    expect(text.code).toBe(5);
    expect(text.stderr).toContain("AUTH_FAILED");
    expect(`${text.stdout}${text.stderr}`).not.toContain("tdc_");
    expect(existsSync(join(dir, "credentials.json"))).toBe(false);
    // No key at all, stdin not a terminal: a usage error instead of waiting for input.
    const none = await tapdance(["login"], { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url });
    expect(none.code).toBe(2);
    expect(api.auth).toHaveLength(2);
  });

  it("logout removes the saved key and keeps other credentials", async () => {
    const dir = home();
    const file = join(dir, "credentials.json");
    writeFileSync(file, JSON.stringify({ tokens: { "https://gw.example.com": "slk_keepkeepkeep" }, cloud: { apiKey: KEY, url: "https://example.com/v1" } }), { mode: 0o600 });
    const r = await tapdance(["logout"], { TAPDANCE_HOME: dir });
    expect(r.code).toBe(0);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ tokens: { "https://gw.example.com": "slk_keepkeepkeep" } });
    expect((await tapdance(["--json", "logout"], { TAPDANCE_HOME: dir })).stdout).toContain('"removed": false');
    for (const cmd of ["login", "logout"]) expect((await tapdance([cmd, "--help"], { TAPDANCE_HOME: dir })).code).toBe(0);
  });
});

// provider "cloud" through the built CLI, against a MOCKED API (local HTTP server): the error a person
// sees, and that only the guard token's hash leaves this computer. No device is leased.
describe("tapdance device lease with provider cloud (mock API)", () => {
  async function ensureApi(status: number, body: unknown): Promise<{ url: string; bodies: string[]; auth: string[] }> {
    const bodies: string[] = [];
    const auth: string[] = [];
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      let data = "";
      req.on("data", (d: Buffer) => (data += d.toString()));
      req.on("end", () => {
        bodies.push(`${req.method} ${req.url} ${data}`);
        auth.push(req.headers.authorization ?? "");
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      });
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/tapdance/v1`, bodies, auth };
  }

  it("says to top up when the balance is too low, and sends only the guard token's hash", async () => {
    const api = await ensureApi(402, { error: { code: "insufficient_credit", message: "Your balance is below the minimum", top_up_url: "https://example.com/top-up" } });
    const dir = home();
    writeFileSync(join(dir, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url: api.url } }), { mode: 0o600 });
    const env = { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url, TAPDANCE_PROVIDER: "cloud" };
    const r = await tapdance(["--json", "device", "lease", "--platform", "android"], env);
    expect(r.code).toBe(5);
    expect(JSON.parse(r.stdout).error).toMatchObject({ code: "FORBIDDEN", hint: "Top up at https://example.com/top-up, then lease again." });
    const text = await tapdance(["device", "lease", "--platform", "android"], env);
    expect(text.stderr).toContain("https://example.com/top-up");
    const secret = (JSON.parse(readFileSync(join(dir, "credentials.json"), "utf8")) as { cloudMachines: { android: { token: string } } }).cloudMachines.android.token;
    expect(secret).toMatch(/^tdg_/);
    expect(api.bodies).toHaveLength(2);
    for (const b of api.bodies) {
      expect(b).toMatch(/^POST \/api\/tapdance\/v1\/machines\/ensure \{/);
      expect(b).toMatch(/"guard_token_hash":"[0-9a-f]{64}"/);
      expect(b).not.toContain("tdg_");
    }
    expect(api.auth).toEqual([`Bearer ${KEY}`, `Bearer ${KEY}`]);
    for (const out of [r, text]) {
      expect(`${out.stdout}${out.stderr}`).not.toContain(secret);
      expect(`${out.stdout}${out.stderr}`).not.toContain("tdc_");
    }
  });

  it("refuses iOS before calling the API", async () => {
    const api = await ensureApi(500, {});
    const dir = home();
    writeFileSync(join(dir, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url: api.url } }), { mode: 0o600 });
    const r = await tapdance(["--json", "device", "lease", "--platform", "ios"], { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url, TAPDANCE_PROVIDER: "cloud" });
    expect(r.code).toBe(8);
    expect(JSON.parse(r.stdout).error.message).toContain("Android devices only");
    expect(api.bodies).toHaveLength(0);
  });
});

// doctor, devices, workers, logout and init with provider "cloud", through the built CLI against a
// MOCKED API (local HTTP server). Nothing is started: these commands may only send GET requests.
describe("provider cloud before the first lease (mock API)", () => {
  const me = (extra: Record<string, unknown> = {}) => ({ account: { id: "acc_1", email: "dev@example.com" }, balance_cents: 1234, currency: "USD", low_balance: false, top_up_url: "https://example.com/top-up", ...extra });
  /** Answers by "METHOD path"; anything else is a 404. Records every request. */
  async function routeApi(routes: Record<string, { status?: number; body: unknown }>): Promise<{ url: string; seen: string[] }> {
    const seen: string[] = [];
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      const key = `${req.method} ${(req.url ?? "").replace("/api/tapdance/v1", "")}`;
      seen.push(key);
      const route = routes[key];
      res.writeHead(route ? (route.status ?? 200) : 404, { "content-type": "application/json" }).end(JSON.stringify(route ? route.body : { error: { code: "invalid_request", message: "no such route" } }));
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/tapdance/v1`, seen };
  }
  const loggedIn = (url: string, extra: object = {}) => {
    const dir = home();
    writeFileSync(join(dir, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url }, ...extra }), { mode: 0o600 });
    return { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: url, TAPDANCE_PROVIDER: "cloud" };
  };
  type Check = { id: string; status: string; detail: string; fix?: string };
  const checks = (stdout: string) => Object.fromEntries((JSON.parse(stdout) as { checks: Check[] }).checks.map((c) => [c.id, c]));

  it("doctor when logged out says how to log in and calls nothing", async () => {
    const api = await routeApi({});
    const r = await tapdance(["--json", "doctor"], { TAPDANCE_HOME: home(), TAPDANCE_CLOUD_URL: api.url, TAPDANCE_PROVIDER: "cloud" });
    expect(r.code).toBe(10);
    expect(checks(r.stdout)["cloud.login"]).toMatchObject({ status: "fail", fix: expect.stringContaining("`tapdance login`") });
    expect(api.seen).toEqual([]);
  });

  it("doctor when logged in shows the account, the balance and that there is no machine yet, with GET calls only", async () => {
    const api = await routeApi({ "GET /me": { body: me() }, "GET /machines/current?platform=android": { body: { machine: null } } });
    const env = loggedIn(api.url);
    const r = await tapdance(["--json", "doctor"], env);
    expect(r.code, r.stdout).toBe(0);
    const c = checks(r.stdout);
    expect(c["cloud.login"]).toMatchObject({ status: "pass", detail: expect.stringContaining("dev@example.com") });
    expect(c["cloud.balance"]).toMatchObject({ status: "pass", detail: expect.stringContaining("12.34 USD") });
    expect(c["cloud.machine"]).toMatchObject({ status: "pass", detail: expect.stringContaining("first Android lease creates one") });
    const text = await tapdance(["doctor"], env);
    expect(text.stdout).toContain("dev@example.com");
    for (const out of [r, text]) expect(`${out.stdout}${out.stderr}`).not.toContain("tdc_");
    expect(api.seen.every((s) => s.startsWith("GET "))).toBe(true);
  });

  it("doctor with no credit warns and says where to top up; a stopped machine starts on the next lease", async () => {
    const api = await routeApi({
      "GET /me": { body: me({ balance_cents: 0, low_balance: true }) },
      "GET /machines/current?platform=android": { body: { machine: { id: "mch_1", platform: "android", state: "stopped", endpoint: null } } },
    });
    const r = await tapdance(["--json", "doctor"], loggedIn(api.url));
    expect(r.code, r.stdout).toBe(0);
    const c = checks(r.stdout);
    expect(c["cloud.balance"]).toMatchObject({ status: "warn", detail: expect.stringContaining("0.00 USD"), fix: expect.stringContaining("https://example.com/top-up") });
    expect(c["cloud.machine"]).toMatchObject({ status: "pass", detail: expect.stringContaining("next Android lease starts it") });
    expect(api.seen.every((s) => s.startsWith("GET "))).toBe(true);
  });

  it("doctor with a revoked key fails the login check with the lease's message and hint", async () => {
    const api = await routeApi({ "GET /me": { status: 401, body: { error: { code: "unauthenticated", message: "Unknown key" } } } });
    const r = await tapdance(["--json", "doctor"], loggedIn(api.url));
    expect(r.code).toBe(10);
    const c = checks(r.stdout);
    expect(c["cloud.login"]).toMatchObject({ status: "fail", detail: expect.stringContaining("did not accept this API key"), fix: expect.stringContaining("`tapdance login`") });
    expect(c["cloud.machine"]).toBeUndefined();
    expect(`${r.stdout}${r.stderr}`).not.toContain("tdc_");
  });

  it("devices and workers before the machine is ready say the first lease starts it, and start nothing", async () => {
    const api = await routeApi({ "GET /machines/current?platform=android": { body: { machine: null } } });
    const env = loggedIn(api.url);
    const devices = await tapdance(["--json", "devices"], env);
    expect(devices.code, devices.stdout).toBe(0);
    expect((JSON.parse(devices.stdout) as { notes: string[] }).notes.join(" ")).toContain("first Android lease");
    const text = await tapdance(["devices"], env);
    expect(text.stdout).toContain("first Android lease");
    const workers = await tapdance(["workers"], env);
    expect(workers.code, workers.stderr).toBe(0);
    expect(workers.stdout).toContain("first Android lease");
    expect(JSON.parse((await tapdance(["--json", "workers"], env)).stdout)).toEqual({ workers: [] });
    expect(api.seen.length).toBeGreaterThan(0);
    expect(api.seen.every((s) => s === "GET /machines/current?platform=android")).toBe(true);
  });

  it("doctor and devices work with only TAPDANCE_API_KEY set and an empty home, and save no key", async () => {
    const api = await routeApi({ "GET /me": { body: me() }, "GET /machines/current?platform=android": { body: { machine: null } } });
    const dir = home();
    const env = { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url, TAPDANCE_PROVIDER: "cloud", TAPDANCE_API_KEY: KEY };
    const r = await tapdance(["--json", "doctor"], env);
    expect(r.code, r.stdout).toBe(0);
    expect(checks(r.stdout)["cloud.login"]).toMatchObject({ status: "pass", detail: expect.stringContaining("using the key in TAPDANCE_API_KEY") });
    const devices = await tapdance(["--json", "devices"], env);
    expect(devices.code, devices.stdout).toBe(0);
    expect(api.seen.every((s) => s.startsWith("GET "))).toBe(true);
    expect(existsSync(join(dir, "credentials.json"))).toBe(false);
  });

  it("logout also removes this computer's cloud guard token and machine record, and nothing else", async () => {
    const guard = ["tdg", "GuardGuardGuardGuardGuardGuard00"].join("_");
    const dir = home();
    const file = join(dir, "credentials.json");
    const other = { "https://gw.example.com": "slk_keepkeepkeep", "https://mac.example.com": ["tdg", "OtherHostOtherHostOtherHost0000"].join("_") };
    writeFileSync(
      file,
      JSON.stringify({ tokens: { ...other, "https://abc.td.example.com": guard }, cloud: { apiKey: KEY, url: "https://example.com/v1" }, cloudMachines: { android: { endpoint: "https://abc.td.example.com", issuedAt: "2026-12-09T10:00:00Z", label: "laptop" } } }),
      { mode: 0o600 },
    );
    const r = await tapdance(["--json", "logout"], { TAPDANCE_HOME: dir });
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ removed: true, guardTokenRemoved: true });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ tokens: other });
    expect(`${r.stdout}${r.stderr}`).not.toContain(guard);
  });

  it("init --mode cloud writes the user config, and a project file that asks for cloud gets a clear error", async () => {
    const dir = home();
    const init = await tapdance(["init", "--mode", "cloud", "--yes"], { TAPDANCE_HOME: dir });
    expect(init.code, init.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(dir, "config.json"), "utf8"))).toMatchObject({ provider: "cloud" });
    expect(init.stdout).toContain(join(dir, "config.json"));

    const project = mkdtempSync(join(tmpdir(), "td-proj-"));
    writeFileSync(join(project, "tapdance.config.json"), JSON.stringify({ provider: "cloud" }));
    const r = await tapdance(["--json", "devices"], { TAPDANCE_HOME: home(), TAPDANCE_CONFIG: join(project, "tapdance.config.json") });
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stdout).error).toMatchObject({ code: "CONFIG_INVALID", hint: expect.stringContaining("tapdance config set --global provider cloud") });
  });
});

// `tapdance logout` while this session holds a lease on the Tapdance Cloud machine: run in this process
// against a MOCKED API (local HTTP server) with a MOCKED agent-device client on the guard side, so the
// release the provider sends can be seen. No device is leased.
describe("tapdance logout with a lease on the Tapdance Cloud machine (mock API, mocked agent-device client)", () => {
  afterEach(() => vi.restoreAllMocks());
  const TOKEN = ["tdg", "GuardGuardGuardGuardGuardGuard00"].join("_");
  const GUARD = "http://127.0.0.1:9";
  const handle = { provider: "simlock", leaseId: "l1", sessionId: "logout-test", platform: "android", model: "Pixel 8", osVersion: "15", physical: false, deviceId: "emulator-5554", location: { endpoint: GUARD }, ttlMs: 3_600_000, createdAt: "2026-12-09T10:00:00Z", expiresAt: "2026-12-09T11:00:00Z", providerData: { agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "t", runId: "r", clientId: "c" } };

  async function setup(apiUrl: string) {
    const dir = home();
    writeFileSync(join(dir, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url: apiUrl }, tokens: { [GUARD]: TOKEN }, cloudMachines: { android: { endpoint: GUARD, issuedAt: "2026-12-09T10:00:00Z", label: "x" } } }), { mode: 0o600 });
    await new SessionStore(dir).put({ sessionId: "logout-test", handle, updatedAt: "2026-12-09T10:00:00Z" } as never);
    return dir;
  }

  /** The agent-device client the provider releases through, faked; records which token the provider held. */
  function fakeClient(answer: () => Promise<unknown>) {
    const calls: Array<{ call: string; token: unknown }> = [];
    vi.spyOn(SimlockProvider.prototype as never, "agentClient").mockImplementation(function (this: { connection: { token?: string } }) {
      const token = this.connection.token;
      return { sessions: { close: async () => (calls.push({ call: "close", token }), answer()) }, leases: { release: async () => (calls.push({ call: "release", token }), answer()) } } as never;
    });
    return calls;
  }

  /** Runs `tapdance --json logout` in this process with these environment variables. */
  async function logout(env: Record<string, string>): Promise<{ code: number | undefined; json: Record<string, unknown> }> {
    const before = { ...process.env };
    Object.assign(process.env, { TAPDANCE_SESSION_ID: "logout-test", TAPDANCE_PROVIDER: "cloud", ...env });
    delete process.env["TAPDANCE_API_KEY"];
    const out: string[] = [];
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => (out.push(String(chunk)), true));
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    try {
      const program = new Command();
      registerCloudCommands(program, () => ({ json: true }));
      await program.parseAsync(["logout"], { from: "user" });
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
      Object.assign(process.env, before);
    }
    const code = process.exitCode === undefined ? undefined : Number(process.exitCode);
    process.exitCode = undefined;
    return { code, json: JSON.parse(out.join("")) as Record<string, unknown> };
  }

  it("releases the lease on the machine with the guard token before removing it, and leaves no session lease", async () => {
    const api = await mockApi();
    const dir = await setup(api.url);
    const calls = fakeClient(async () => ({ released: true }));
    const r = await logout({ TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url });
    expect(r.code).toBeUndefined();
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((c) => c.token === TOKEN)).toBe(true);
    expect(r.json).toMatchObject({ removed: true, guardTokenRemoved: true, lease: "Released this session's lease on Pixel 8 on the Tapdance Cloud machine." });
    expect(await new SessionStore(dir).get("logout-test")).toBeUndefined();
    expect(JSON.parse(readFileSync(join(dir, "credentials.json"), "utf8"))).toEqual({});
    expect(JSON.stringify(r.json)).not.toContain(TOKEN);
  });

  it("forgets the lease on this computer when the machine cannot be reached, and says it ends on its own", async () => {
    const api = await mockApi();
    // The machine is ready at the same address, so the release only failed to get through.
    server!.removeAllListeners("request");
    server!.on("request", (req: IncomingMessage, res: ServerResponse) => {
      const ok = req.url === "/api/tapdance/v1/machines/current?platform=android";
      res.writeHead(ok ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(ok ? { machine: { id: "mch_1", platform: "android", state: "ready", endpoint: GUARD } } : {}));
    });
    const dir = await setup(api.url);
    const calls = fakeClient(async () => Promise.reject(new Error("fetch failed")));
    const r = await logout({ TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: api.url });
    expect(r.code).toBeUndefined();
    expect(calls.map((c) => c.call)).toEqual(["close", "release"]);
    expect(r.json).toMatchObject({
      removed: true,
      guardTokenRemoved: true,
      lease: "Could not reach the Tapdance Cloud machine, so this computer forgot this session's lease on Pixel 8; it ends on its own at 2026-12-09T11:00:00Z.",
    });
    expect(await new SessionStore(dir).get("logout-test")).toBeUndefined();
    expect(JSON.parse(readFileSync(join(dir, "credentials.json"), "utf8"))).toEqual({});
  });
});

// doctor and `device release --stop-machine` with provider "cloud" once the machine exists, through the
// built CLI. One local HTTP server is both the MOCKED API (under /api/tapdance/v1) and a FAKE guard (any
// other path), which knows no lease: it answers 404. No device is leased and nothing real is stopped.
describe("provider cloud with a machine (mock API, fake guard)", () => {
  const TOKEN = ["tdg", "GuardGuardGuardGuardGuardGuard00"].join("_");
  const me = { account: { id: "acc_1", email: "dev@example.com" }, balance_cents: 1234, currency: "USD", low_balance: false };
  /** Records every request as "METHOD url body". `guard` is where the API says the machine is; default: this server. `status` is the fake guard's answer to GET /v1/status. */
  async function cloud(o: { guard?: string; stop?: { status: number; body: unknown }; status?: unknown } = {}): Promise<{ env: Record<string, string>; dir: string; origin: string; seen: string[] }> {
    const seen: string[] = [];
    server = createServer((req: IncomingMessage, res: ServerResponse) => {
      let data = "";
      req.on("data", (d: Buffer) => (data += d.toString()));
      req.on("end", () => {
        seen.push(`${req.method} ${req.url} ${data}`.trim());
        const machine = { id: "mch_1", platform: "android", state: "ready", endpoint: o.guard ?? `http://${req.headers.host}` };
        const answers: Record<string, { status: number; body: unknown }> = {
          "GET /api/tapdance/v1/me": { status: 200, body: me },
          "GET /api/tapdance/v1/machines/current?platform=android": { status: 200, body: { machine } },
          "POST /api/tapdance/v1/machines/stop": o.stop ?? { status: 202, body: { machine: { ...machine, state: "stopping", endpoint: null } } },
          ...(o.status ? { "GET /v1/status": { status: 200, body: o.status } } : {}),
        };
        const a = answers[`${req.method} ${req.url}`] ?? { status: 404, body: { error: { code: "NOT_FOUND", message: "no such lease" } } };
        res.writeHead(a.status, { "content-type": "application/json" }).end(JSON.stringify(a.body));
      });
    });
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    const origin = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const guard = o.guard ?? origin;
    const dir = home();
    writeFileSync(join(dir, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url: `${origin}/api/tapdance/v1` }, tokens: { [guard]: TOKEN }, cloudMachines: { android: { endpoint: guard, issuedAt: "2026-12-09T10:00:00Z", label: "x" } } }), { mode: 0o600 });
    return { env: { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: `${origin}/api/tapdance/v1`, TAPDANCE_PROVIDER: "cloud" }, dir, origin, seen };
  }
  /** A session record for the CLI's session: a lease this computer believes it holds on the machine. */
  const holdLease = (dir: string, guard: string, expiresAt: string) =>
    new SessionStore(dir).put({
      sessionId: "cloud-login-test",
      handle: { provider: "simlock", leaseId: "l1", sessionId: "cloud-login-test", platform: "android", model: "Pixel 8", osVersion: "15", physical: false, deviceId: "emulator-5554", location: { endpoint: guard }, ttlMs: 3_600_000, createdAt: "2020-01-01T00:00:00Z", expiresAt, providerData: { agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "t", runId: "r", clientId: "c" } },
      updatedAt: "2020-01-01T00:00:00Z",
    } as never);
  type Check = { id: string; status: string; detail: string; fix?: string };
  const leaseCheck = (stdout: string) => (JSON.parse(stdout) as { checks: Check[] }).checks.find((c) => c.id === "lease");

  it("doctor asks the ready machine for the session's lease: one that ended there is a warning and is forgotten, not a lease this session holds", async () => {
    const c = await cloud();
    await holdLease(c.dir, c.origin, "2020-01-01T01:00:00Z");
    const r = await tapdance(["--json", "doctor", "--no-host"], c.env);
    expect(r.code, r.stdout).toBe(0);
    expect(leaseCheck(r.stdout)).toEqual({
      id: "lease",
      title: "Device lease",
      status: "warn",
      detail: "this session's lease on Pixel 8 (android) has ended on the Tapdance Cloud machine",
      fix: "Lease a new device with `tapdance device lease --platform android`. Anything installed on the old one was wiped.",
    });
    expect(c.seen).toContain("GET /v1/leases/l1");
    expect(c.seen.every((s) => s.startsWith("GET "))).toBe(true);
    expect(await new SessionStore(c.dir).get("cloud-login-test")).toBeUndefined();
    expect(leaseCheck((await tapdance(["--json", "doctor", "--no-host"], c.env)).stdout)).toMatchObject({ status: "pass", detail: "none held by this session" });
    expect(`${r.stdout}${r.stderr}`).not.toContain(TOKEN);
  });

  it("doctor warns, and keeps the lease, when the machine does not list a lease that has not reached its time limit", async () => {
    const c = await cloud();
    await holdLease(c.dir, c.origin, "2999-01-01T00:00:00Z");
    const r = await tapdance(["--json", "doctor", "--no-host"], c.env);
    expect(r.code, r.stdout).toBe(0);
    expect(leaseCheck(r.stdout)).toEqual({
      id: "lease",
      title: "Device lease",
      status: "warn",
      detail: "the Tapdance Cloud machine does not list this session's lease on Pixel 8 (android) right now, so it may have ended",
      fix: "`tapdance device release` forgets it; then lease again with `tapdance device lease --platform android`.",
    });
    expect((await new SessionStore(c.dir).get("cloud-login-test"))?.handle.leaseId).toBe("l1");
  });

  it("doctor does not fail when the machine's guard cannot be reached: it says the lease could not be checked", async () => {
    const guard = "http://127.0.0.1:9";
    const c = await cloud({ guard });
    await holdLease(c.dir, guard, "2999-01-01T00:00:00Z");
    const r = await tapdance(["--json", "doctor", "--no-host"], c.env);
    expect(r.code, r.stdout).toBe(0);
    expect(leaseCheck(r.stdout)).toEqual({ id: "lease", title: "Device lease", status: "pass", detail: "holding Pixel 8 (android) lease l1; it could not be checked on the Tapdance Cloud machine" });
    expect((await new SessionStore(c.dir).get("cloud-login-test"))?.handle.leaseId).toBe("l1");
  });

  it("device release --stop-machine asks the API to stop the Android machine and says the next lease starts it", async () => {
    const c = await cloud();
    const text = await tapdance(["device", "release", "--stop-machine"], c.env);
    expect(text.code, text.stderr).toBe(0);
    expect(text.stdout).toBe("This session held no device\nThe Tapdance Cloud machine is stopping. The next lease starts it again in about a minute.\n");
    // The fake guard knows no /v1/status (404), so the machine's leases could not be checked: the stop goes ahead.
    expect(c.seen).toContain("GET /v1/status");
    const posts = () => c.seen.filter((s) => s.startsWith("POST "));
    expect(posts()).toEqual(['POST /api/tapdance/v1/machines/stop {"platform":"android"}']);
    const json = await tapdance(["--json", "device", "release", "--stop-machine"], c.env);
    expect(json.code, json.stdout).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual({ released: false, machine: "stopping" });
    // Without the flag nothing is stopped.
    expect((await tapdance(["device", "release"], c.env)).stdout).toBe("This session held no device\n");
    expect(posts()).toHaveLength(2);
    for (const out of [text, json]) expect(`${out.stdout}${out.stderr}`).not.toContain("tdc_");
  });

  it("device release --stop-machine still prints the release result when the stop is refused: the service's message is a warning, exit 4", async () => {
    const c = await cloud({ stop: { status: 409, body: { error: { code: "machine_busy", message: "The machine is being deleted.", retry_after_s: 20 } } } });
    const r = await tapdance(["device", "release", "--stop-machine"], c.env);
    expect(r.code).toBe(4);
    expect(r.stdout).toBe("This session held no device\n");
    expect(r.stderr).toContain("warning: The Tapdance Cloud machine was not stopped: Tapdance Cloud: The machine is being deleted.");
    expect(r.stderr).toContain("Wait 20 s and try again.");
    // --json: one document, the release result, not the error.
    const json = await tapdance(["--json", "device", "release", "--stop-machine"], c.env);
    expect(json.code).toBe(4);
    expect(JSON.parse(json.stdout)).toEqual({ released: false, machine: "not-stopped" });
    expect(json.stderr).toContain("The machine is being deleted.");
  });

  it("device release --stop-machine does not stop the machine while the guard shows another lease from this computer", async () => {
    const c = await cloud({ status: { devices: [], leases: [{ id: "l2", deviceId: "emulator-5554" }] } });
    const said = "The Tapdance Cloud machine was not stopped: another session still holds a device on it. Release that device first.";
    const text = await tapdance(["device", "release", "--stop-machine"], c.env);
    expect(text.code).toBe(4);
    expect(text.stdout).toBe("This session held no device\n");
    expect(text.stderr).toContain(`warning: ${said}`);
    const json = await tapdance(["--json", "device", "release", "--stop-machine"], c.env);
    expect(json.code).toBe(4);
    expect(JSON.parse(json.stdout)).toEqual({ released: false, machine: "not-stopped" });
    expect(json.stderr).toContain(said);
    expect(c.seen.filter((s) => s.startsWith("POST "))).toEqual([]);
  });

  it("device release --stop-machine stops the machine when the guard shows no lease", async () => {
    const c = await cloud({ status: { devices: [], leases: [] } });
    const json = await tapdance(["--json", "device", "release", "--stop-machine"], c.env);
    expect(json.code, json.stdout).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual({ released: false, machine: "stopping" });
    expect(c.seen.filter((s) => s.startsWith("POST "))).toEqual(['POST /api/tapdance/v1/machines/stop {"platform":"android"}']);
  });

  it("device release --stop-machine is refused outside Tapdance Cloud, before anything is released or sent", async () => {
    const c = await cloud();
    const { TAPDANCE_PROVIDER: _cloud, ...env } = c.env;
    const r = await tapdance(["--json", "device", "release", "--stop-machine"], env);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stdout).error).toMatchObject({ code: "USAGE", message: expect.stringContaining("Tapdance Cloud"), hint: expect.stringContaining("`tapdance machine stop`") });
    expect(c.seen).toEqual([]);
  });
});
