import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionStore, TapdanceError } from "@tapdance/core";
import { SimlockProvider } from "@tapdance/provider-simlock";
import { CLOUD_WAIT_MS, CloudMachines, GUARD_ACCEPT_MS, cloudMachineHook, guardHash, guardLabel } from "./machine.js";
import { Tapdance, type MachineAutoInput } from "../tapdance.js";

// The cloud provider's ensure hook against a MOCKED Tapdance Cloud API and a FAKE worker guard (both
// local HTTP servers on 127.0.0.1), with an injected clock: no network, no device, no real waiting.

// Built from parts so no secret scanner flags this file.
const KEY = ["7|tdc", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd"].join("_");
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((done) => s.close(() => done()))));
});

async function listen(handler: (req: IncomingMessage, body: string, res: ServerResponse) => void): Promise<string> {
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d: Buffer) => (body += d.toString()));
    req.on("end", () => handler(req, body, res));
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

interface Seen {
  method: string;
  url: string;
  auth: string;
  body: string;
}

/** The mock API: answers `POST /machines/ensure` from a script (the last answer repeats). */
async function mockApi(answers: Array<{ status?: number; body: unknown }>) {
  const seen: Seen[] = [];
  const base = await listen((req, body, res) => {
    seen.push({ method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization ?? "", body });
    const a = answers.length > 1 ? answers.shift()! : answers[0]!;
    res.writeHead(a.status ?? 200, { "content-type": "application/json" }).end(JSON.stringify(a.body));
  });
  return { url: `${base}/api/tapdance/v1`, seen };
}

/** The fake guard: `GET /v1/identity` answers 401 until `acceptAfter` refusals, or always (Infinity). */
async function fakeGuard(acceptAfter = 0) {
  const auth: string[] = [];
  let refused = 0;
  const url = await listen((req, _body, res) => {
    auth.push(req.headers.authorization ?? "");
    if (req.url === "/v1/identity" && refused >= acceptAfter) return res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ principal: "cloud-x", role: "agent" }));
    refused++;
    res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "unknown token" } }));
  });
  return { url, auth };
}

const machine = (state: string, extra: Record<string, unknown> = {}) => ({ body: { machine: { id: "mch_1", platform: "android", state, endpoint: null, retry_after_s: 0, ...extra }, balance_cents: 1000, low_balance: false } });
const ready = (endpoint: string) => machine("ready", { endpoint, progress: { step: "ready", percent: 100 } });
const input: MachineAutoInput = { platform: "android", reason: "no-target", provider: "cloud", targets: [], localWorker: false };

function setup(apiUrl: string, credentials: object = { cloud: { apiKey: KEY, url: apiUrl } }, envUrl = apiUrl) {
  const home = mkdtempSync(join(tmpdir(), "td-cloud-"));
  writeFileSync(join(home, "credentials.json"), JSON.stringify(credentials), { mode: 0o600 });
  let t = Date.parse("2026-12-09T10:00:00Z");
  const sleeps: number[] = [];
  const progress: string[] = [];
  const hook = cloudMachineHook({
    env: { TAPDANCE_HOME: home, TAPDANCE_CLOUD_URL: envUrl },
    sessionId: "s1",
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    hostname: () => "Dev's MacBook Pro.local",
  });
  const saved = () => JSON.parse(readFileSync(join(home, "credentials.json"), "utf8")) as { tokens?: Record<string, string>; cloudMachines?: { android?: Record<string, string> } };
  return { home, hook, sleeps, progress, saved, ensure: (i: MachineAutoInput = input) => hook.ensure(i, (m) => progress.push(m)) };
}

const ensureBodies = (seen: Seen[]) => seen.filter((s) => s.method === "POST" && s.url === "/api/tapdance/v1/machines/ensure").map((s) => JSON.parse(s.body) as Record<string, string>);

describe("Tapdance Cloud ensure hook (mocked API, fake guard)", () => {
  it("walks creating, starting and ready, sends only the token's hash, and keeps the token under the machine's origin", async () => {
    const guard = await fakeGuard();
    const api = await mockApi([machine("creating", { progress: { step: "installing", percent: 40 }, retry_after_s: 10 }), machine("starting", { retry_after_s: 5 }), ready(guard.url)]);
    const s = setup(api.url);
    await s.ensure();
    const bodies = ensureBodies(api.seen);
    expect(bodies).toHaveLength(3);
    expect(s.sleeps).toEqual([10_000, 5_000]);
    expect(s.progress.join("\n")).toContain("creating (installing, 40%)");
    const secret = s.saved().tokens?.[guard.url];
    expect(secret).toMatch(/^tdg_[A-Za-z0-9_-]{32}$/);
    for (const b of bodies) expect(b).toMatchObject({ platform: "android", guard_token_hash: guardHash(secret!), guard_token_label: "Dev-s-MacBook-Pro.local" });
    expect(guardHash(secret!)).toBe(createHash("sha256").update(secret!).digest("hex"));
    expect(guardHash(secret!)).toMatch(/^[0-9a-f]{64}$/);
    // The API gets the key and the hash, never the secret; the guard gets the secret, never the key.
    for (const r of api.seen) {
      expect(r.auth).toBe(`Bearer ${KEY}`);
      expect(`${r.url}${r.body}`).not.toContain("tdg_");
    }
    expect(guard.auth).toEqual([`Bearer ${secret}`]);
    expect(s.saved().cloudMachines?.android).toEqual({ endpoint: guard.url, issuedAt: "2026-12-09T10:00:00.000Z", label: "Dev-s-MacBook-Pro.local" });
    // The next lease sends the same hash: no new token while this one is good.
    await s.ensure();
    expect(ensureBodies(api.seen)[3]!.guard_token_hash).toBe(guardHash(secret!));
  });

  it("asks a guard that refuses the new token again for up to 90 s (it applies hashes with a delay)", async () => {
    const guard = await fakeGuard(2);
    const api = await mockApi([ready(guard.url)]);
    const s = setup(api.url);
    await s.ensure();
    expect(guard.auth).toHaveLength(3);
    expect(s.sleeps).toEqual([5_000, 5_000]);
  });

  it("makes a new token and sends its hash when the guard still refuses after 90 s", async () => {
    const guard = await fakeGuard(Number.POSITIVE_INFINITY);
    const api = await mockApi([ready(guard.url)]);
    const s = setup(api.url);
    const error = await s.ensure().catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true, hint: expect.stringContaining("Lease again") });
    expect(s.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(GUARD_ACCEPT_MS);
    const [first, ...rest] = ensureBodies(api.seen);
    const last = rest.at(-1)!;
    expect(last.guard_token_hash).not.toBe(first!.guard_token_hash);
    const pending = s.saved().cloudMachines?.android?.["token"];
    expect(guardHash(pending!)).toBe(last.guard_token_hash);
    expect(JSON.stringify(error)).not.toContain("tdg_");
  });

  it("replaces a token that is older than its lifetime before the lease", async () => {
    const guard = await fakeGuard();
    const api = await mockApi([ready(guard.url)]);
    const old = ["tdg", "OldOldOldOldOldOldOldOldOldOldOld"].join("_");
    const s = setup(api.url, { cloud: { apiKey: KEY, url: api.url }, tokens: { [guard.url]: old }, cloudMachines: { android: { endpoint: guard.url, issuedAt: "2026-12-01T10:00:00Z", label: "x" } } });
    await s.ensure();
    expect(ensureBodies(api.seen)[0]!.guard_token_hash).not.toBe(guardHash(old));
    expect(s.saved().tokens?.[guard.url]).not.toBe(old);
  });

  it("reports a machine still being created as retryable, with its progress, and keeps its token for the next lease", async () => {
    const api = await mockApi([machine("creating", { progress: { step: "vm", percent: 10 }, retry_after_s: 30 })]);
    const s = setup(api.url);
    await expect(s.ensure()).rejects.toMatchObject({
      code: "PROVIDER_UNAVAILABLE",
      retryable: true,
      message: expect.stringContaining("still creating (vm, 10%)"),
      details: { state: "creating", progress: { step: "vm", percent: 10 } },
    });
    expect(s.sleeps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(CLOUD_WAIT_MS);
    const hashes = new Set(ensureBodies(api.seen).map((b) => b.guard_token_hash));
    await expect(s.ensure()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(new Set(ensureBodies(api.seen).map((b) => b.guard_token_hash))).toEqual(hashes);
    expect(hashes.size).toBe(1);
  });

  it("waits past 120 s for a machine being created when the caller gives a longer wait, and still gives up at 120 s without one", async () => {
    const guard = await fakeGuard();
    const creating = machine("creating", { progress: { step: "installing", percent: 40 }, retry_after_s: 30 });
    const api = await mockApi([...Array.from({ length: 10 }, () => creating), ready(guard.url)]);
    const s = setup(api.url);
    await s.ensure({ ...input, waitMs: 600_000 });
    expect(s.sleeps.reduce((a, b) => a + b, 0)).toBe(300_000);
    expect(s.progress.filter((m) => m.includes("creating (installing, 40%)"))).toHaveLength(10);
    const short = await mockApi([...Array.from({ length: 10 }, () => creating), ready(guard.url)]);
    const d = setup(short.url);
    await expect(d.ensure()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true, message: expect.stringContaining("still creating") });
    expect(d.sleeps.reduce((a, b) => a + b, 0)).toBe(CLOUD_WAIT_MS);
  });

  it("says how long this call waited for the machine, not how long the machine took", async () => {
    const guard = await fakeGuard();
    const api = await mockApi([machine("starting", { retry_after_s: 10 }), ready(guard.url)]);
    expect(await setup(api.url).ensure()).toEqual({ notice: "Tapdance Cloud: this call waited 10 s for the Android machine." });
  });

  it("passes on the server's hint for a refused request (the guard-token limit), and keeps its own when the server gives none", async () => {
    const error = { code: "invalid_request", message: "This account already has 5 guard tokens from the last 7 days.", hint: "Delete the machine (its guard tokens go with it)\nor wait until one expires." };
    const api = await mockApi([{ status: 422, body: { error } }, { status: 422, body: { error: { ...error, hint: "" } } }]);
    const s = setup(api.url);
    await expect(s.ensure()).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining(error.message), hint: "Delete the machine (its guard tokens go with it) or wait until one expires." });
    await expect(s.ensure()).rejects.toMatchObject({ code: "USAGE", hint: expect.stringContaining("Update Tapdance") });
  });

  it("maps every error code of the API contract to a Tapdance error with a next step", async () => {
    const cases: Array<[number, Record<string, unknown>, string, RegExp, boolean]> = [
      [401, { code: "unauthenticated", message: "bad key" }, "AUTH_FAILED", /^Make a new key in your Tapdance Cloud account \(a key is shown only once\), then run `tapdance login`\. If TAPDANCE_API_KEY is set, put the new key there\.$/, false],
      [402, { code: "insufficient_credit", message: "Balance too low", top_up_url: "https://example.com/top-up" }, "FORBIDDEN", /Top up at https:\/\/example\.com\/top-up, then lease again/, false],
      [403, { code: "cloud_disabled", message: "off" }, "NOT_SUPPORTED", /`tapdance machine create`/, false],
      [403, { code: "account_suspended", message: "Suspended" }, "FORBIDDEN", /Contact Tapdance Cloud support/, false],
      [409, { code: "machine_busy", message: "Deleting", retry_after_s: 20 }, "PROVIDER_UNAVAILABLE", /Wait 20 s and lease again/, true],
      [422, { code: "invalid_request", message: "guard_token_label is invalid" }, "USAGE", /Update Tapdance/, false],
      [422, { code: "platform_unavailable", message: "ios is not offered" }, "NOT_SUPPORTED", /Android devices only/, false],
      [429, { code: "rate_limited", message: "Slow down", retry_after_s: 7 }, "PROVIDER_UNAVAILABLE", /Wait 7 s and lease again/, true],
      [503, { code: "capacity", message: "Fleet full", retry_after_s: 60 }, "NO_CAPACITY", /Wait 60 s and lease again/, true],
      [500, { code: "machine_error", message: "Create failed" }, "PROVIDER_UNAVAILABLE", /Tapdance Cloud has been told/, true],
    ];
    for (const [status, error, code, hint, retryable] of cases) {
      const api = await mockApi([{ status, body: { error } }]);
      const e = (await setup(api.url).ensure().catch((x: unknown) => x)) as TapdanceError;
      expect(e, String(error["code"])).toBeInstanceOf(TapdanceError);
      expect({ code: e.code, retryable: e.retryable }, String(error["code"])).toEqual({ code, retryable });
      expect(e.hint, String(error["code"])).toMatch(hint);
      if (typeof error["retry_after_s"] === "number") expect(e.retryAfterMs).toBe(error["retry_after_s"] * 1000);
      if (code !== "AUTH_FAILED" && code !== "NOT_SUPPORTED") expect(e.message).toContain(String(error["message"]));
    }
  });

  it("says no capacity once, in the server's words, or in its own when the server gives none", async () => {
    for (const [error, message] of [
      [{ code: "capacity", message: "No machine is free right now.", retry_after_s: 30 }, "Tapdance Cloud: No machine is free right now."],
      [{ code: "capacity", retry_after_s: 30 }, "Tapdance Cloud has no free machine right now"],
    ] as const) {
      const api = await mockApi([{ status: 503, body: { error } }]);
      const e = (await setup(api.url).ensure().catch((x: unknown) => x)) as TapdanceError;
      expect({ code: e.code, message: e.message, hint: e.hint, retryable: e.retryable, retryAfterMs: e.retryAfterMs }).toEqual({ code: "NO_CAPACITY", message, hint: "Wait 30 s and lease again.", retryable: true, retryAfterMs: 30_000 });
    }
  });

  it("refuses iOS before any API call", async () => {
    const api = await mockApi([machine("creating")]);
    await expect(setup(api.url).ensure({ ...input, platform: "ios" })).rejects.toMatchObject({ code: "NOT_SUPPORTED", message: expect.stringContaining("Android devices only") });
    expect(api.seen).toHaveLength(0);
  });

  it("points at `tapdance login` when not logged in, and never sends a key saved for another URL", async () => {
    const api = await mockApi([machine("creating")]);
    await expect(setup(api.url, {}).ensure()).rejects.toMatchObject({ code: "AUTH_FAILED", hint: expect.stringContaining("`tapdance login`") });
    await expect(setup(api.url, { cloud: { apiKey: KEY, url: "https://example.com/api/tapdance/v1" } }).ensure()).rejects.toMatchObject({ code: "AUTH_FAILED" });
    expect(api.seen).toHaveLength(0);
  });

  it("asks ensure again once when a lease found the ready machine unreachable, and leaves other lease errors alone", async () => {
    const api = await mockApi([{ status: 402, body: { error: { code: "insufficient_credit", message: "Out of credit", top_up_url: "https://example.com/top-up" } } }]);
    const s = setup(api.url);
    const down = new TapdanceError("PROVIDER_UNREACHABLE", "no answer");
    await expect(s.ensure({ ...input, reason: "unreachable", error: down })).rejects.toMatchObject({ code: "FORBIDDEN", hint: expect.stringContaining("https://example.com/top-up") });
    expect(api.seen).toHaveLength(1);
    const other = new TapdanceError("DEVICE_UNAVAILABLE", "unknown model");
    await expect(s.ensure({ ...input, reason: "unreachable", error: other })).rejects.toBe(other);
    expect(api.seen).toHaveLength(1);
  });

  it("lets two processes leasing at once share one token", async () => {
    const guard = await fakeGuard();
    const api = await mockApi([ready(guard.url)]);
    const s = setup(api.url);
    // The same clock as `s`: on the real one the token `s` saved looks a week old from 2026-12-15 and is replaced.
    const other = cloudMachineHook({ env: { TAPDANCE_HOME: s.home, TAPDANCE_CLOUD_URL: api.url }, sessionId: "s2", sleep: async () => undefined, now: () => Date.parse("2026-12-09T10:00:00Z") });
    await Promise.all([s.ensure(), other.ensure(input, () => undefined)]);
    expect(new Set(ensureBodies(api.seen).map((b) => b.guard_token_hash)).size).toBe(1);
    expect(guardHash(s.saved().tokens![guard.url]!)).toBe(ensureBodies(api.seen)[0]!.guard_token_hash);
  });

  it("refuses a private plain-HTTP address for the machine when the API itself is https (fake fetch)", async () => {
    const apiUrl = "https://cloud.example.com/api/tapdance/v1";
    const s = setup(apiUrl);
    const asked: string[] = [];
    const hook = cloudMachineHook({
      env: { TAPDANCE_HOME: s.home, TAPDANCE_CLOUD_URL: apiUrl },
      sessionId: "s1",
      sleep: async () => undefined,
      // The API's answer for the API URL; any other address answers like a guard that takes the token.
      fetch: (async (url: string) => {
        asked.push(url);
        return new Response(JSON.stringify(url.startsWith(apiUrl) ? ready("http://10.0.0.5:4720").body : { principal: "cloud-x", role: "agent" }), { headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });
    await expect(hook.ensure(input, () => undefined)).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", message: expect.stringContaining("unexpected") });
    expect(asked).toEqual([`${apiUrl}/machines/ensure`]);
  });

  it("never overwrites a token another host keeps at the address the API names, and refuses a public plain-HTTP address", async () => {
    const guard = await fakeGuard();
    const pairing = ["tdg", "PairingPairingPairingPairing0000"].join("_");
    const api = await mockApi([ready(guard.url)]);
    const s = setup(api.url, { cloud: { apiKey: KEY, url: api.url }, tokens: { [guard.url]: pairing } });
    await expect(s.ensure()).rejects.toMatchObject({ code: "CONFIG_INVALID", hint: expect.stringContaining("`tapdance disconnect`") });
    expect(s.saved().tokens?.[guard.url]).toBe(pairing);
    expect(guard.auth).toEqual([]);
    const plain = await mockApi([ready("http://203.0.113.7:4720")]);
    await expect(setup(plain.url).ensure()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", message: expect.stringContaining("unexpected") });
  });

  it("recovers when the machine was deleted since the last lease: ensures again, sends a new token once the stale one is refused, and does not loop", async () => {
    // The new machine's guard has never seen the old token's hash: it refuses it and takes any other.
    const old = ["tdg", "StaleStaleStaleStaleStaleStale00"].join("_");
    const auth: string[] = [];
    const guardUrl = await listen((req, _body, res) => {
      auth.push(req.headers.authorization ?? "");
      if (req.headers.authorization === `Bearer ${old}`) return res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "unknown token" } }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ principal: "cloud-x", role: "agent" }));
    });
    const gone = "https://gone.td.example.com";
    const api = await mockApi([machine("creating", { retry_after_s: 10 }), ready(guardUrl)]);
    const s = setup(api.url, { cloud: { apiKey: KEY, url: api.url }, tokens: { [gone]: old }, cloudMachines: { android: { endpoint: gone, issuedAt: "2026-12-09T09:00:00Z", label: "x" } } });
    // First lease: the stale token goes to the new machine, is refused for 90 s, and a new one is sent.
    await expect(s.ensure()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true, hint: expect.stringContaining("Lease again") });
    expect(s.saved().tokens?.[gone]).toBeUndefined();
    const fresh = s.saved().cloudMachines?.android?.["token"];
    expect(fresh).toMatch(/^tdg_/);
    expect(fresh).not.toBe(old);
    expect(ensureBodies(api.seen).at(-1)!.guard_token_hash).toBe(guardHash(fresh!));
    // Second lease: the new token is taken; nothing is sent again and again.
    const before = api.seen.length;
    await s.ensure();
    expect(api.seen.length - before).toBe(1);
    expect(s.saved().tokens?.[guardUrl]).toBe(fresh);
    expect(auth.at(-1)).toBe(`Bearer ${fresh}`);
  });

  it("waits at least 2 s between polls whatever retry_after_s says", async () => {
    const guard = await fakeGuard();
    const api = await mockApi([machine("starting", { retry_after_s: "soon" }), machine("starting", { retry_after_s: 0 }), ready(guard.url)]);
    const s = setup(api.url);
    await s.ensure();
    expect(s.sleeps).toEqual([5_000, 2_000]);
  });

  it("makes a valid label of any host name", () => {
    expect(guardLabel("Dev's MacBook Pro.local")).toBe("Dev-s-MacBook-Pro.local");
    expect(guardLabel("-_ci_runner")).toBe("ci_runner");
    expect(guardLabel("x".repeat(80))).toHaveLength(64);
    expect(guardLabel("éé")).toBe("tapdance");
  });
});

// `devices`, `workers` and `device status` with provider "cloud" once the machine is ready: the SDK
// talks to the FAKE guard with this computer's token (no operator token), after a GET to the MOCKED API.
describe("Tapdance Cloud guard calls outside the lease (mocked API, fake guard)", () => {
  const TOKEN = ["tdg", "GuardGuardGuardGuardGuardGuard00"].join("_");
  async function readyMachine(guardUrl: string) {
    const api = await mockApi([ready(guardUrl)]);
    const home = mkdtempSync(join(tmpdir(), "td-cloud-"));
    const credentials = { cloud: { apiKey: KEY, url: api.url }, tokens: { [guardUrl]: TOKEN }, cloudMachines: { android: { endpoint: guardUrl, issuedAt: "2026-12-09T10:00:00Z", label: "x" } } };
    writeFileSync(join(home, "credentials.json"), JSON.stringify(credentials), { mode: 0o600 });
    const env = { TAPDANCE_HOME: home, TAPDANCE_PROVIDER: "cloud", TAPDANCE_CLOUD_URL: api.url };
    const t = await Tapdance.create({ cwd: mkdtempSync(join(tmpdir(), "td-proj-")), env, session: { id: "s1", source: "test" }, fleet: true });
    return { t, api };
  }

  it("lists a ready machine as the one worker, from its guard's status with this computer's token", async () => {
    const guardUrl = await listen((req, _body, res) => {
      if (req.url !== "/v1/status" || req.headers.authorization !== `Bearer ${TOKEN}`) return res.writeHead(401, { "content-type": "application/json" }).end("{}");
      const status = { devices: [], leases: [{ id: "l1" }], capacity: { android: { running: 1, limit: 2 } }, capabilities: [{ name: "agent-device", state: "ready" }], host: { os: "linux", osVersion: "6.8", arch: "x64" } };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(status));
    });
    const { t, api } = await readyMachine(guardUrl);
    expect(await t.workers()).toEqual([
      {
        id: new URL(guardUrl).host,
        connection: "connected",
        platforms: [
          { platform: "android", running: 1, limit: 2 },
          { platform: "ios", running: 0, limit: 0 },
        ],
        leases: 1,
        host: "linux 6.8 x64",
        capabilities: { "agent-device": "ready" },
      },
    ]);
    expect(api.seen.map((s) => `${s.method} ${s.url}`)).toEqual(["GET /api/tapdance/v1/machines/current?platform=android"]);
  });

  it("says a machine nothing answers at is probably stopped, and how to start it again", async () => {
    const guardUrl = await listen(() => undefined);
    await new Promise<void>((done) => servers.pop()!.close(() => done()));
    const { t } = await readyMachine(guardUrl);
    const e = (await t.devices().catch((x: unknown) => x)) as TapdanceError;
    expect({ code: e.code, retryable: e.retryable, message: e.message, hint: e.hint }).toEqual({
      code: "PROVIDER_UNREACHABLE",
      retryable: true,
      message: `The Tapdance Cloud machine at ${guardUrl} is not reachable, so it is probably stopped (it stops when idle and when the balance runs out)`,
      hint: "`tapdance doctor` shows the machine and your balance; `tapdance device lease --platform android` starts it again.",
    });
  });

  it("doctor: a lease held on a machine that is not running is a warning, not a lease this session holds", async () => {
    const me = { body: { account: { email: "dev@example.com" }, balance_cents: 1000, currency: "USD" } };
    const doctorLease = async (current: { body: unknown }, endpoint: string) => {
      const api = await mockApi([me, current]);
      const home = mkdtempSync(join(tmpdir(), "td-cloud-"));
      const credentials = { cloud: { apiKey: KEY, url: api.url }, tokens: { [endpoint]: TOKEN }, cloudMachines: { android: { endpoint, issuedAt: "2026-12-09T10:00:00Z", label: "x" } } };
      writeFileSync(join(home, "credentials.json"), JSON.stringify(credentials), { mode: 0o600 });
      const handle = { provider: "simlock", leaseId: "l1", sessionId: "s1", platform: "android", model: "Pixel 8", osVersion: "15", physical: false, deviceId: "emulator-5554", location: {}, ttlMs: 60_000, createdAt: "2026-12-09T10:00:00Z", expiresAt: "2026-12-09T11:00:00Z", providerData: { agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "t", runId: "r", clientId: "c" } };
      await new SessionStore(home).put({ sessionId: "s1", handle, updatedAt: "2026-12-09T10:00:00Z" } as never);
      const env = { TAPDANCE_HOME: home, TAPDANCE_PROVIDER: "cloud", TAPDANCE_CLOUD_URL: api.url };
      const t = await Tapdance.create({ cwd: mkdtempSync(join(tmpdir(), "td-proj-")), env, session: { id: "s1", source: "test" }, fleet: true });
      const checks = await t.doctor({ host: false });
      expect(api.seen.map((s) => `${s.method} ${s.url}`)).toEqual(["GET /api/tapdance/v1/me", "GET /api/tapdance/v1/machines/current?platform=android"]);
      return checks.find((c) => c.id === "lease");
    };
    const endpoint = "https://m1.example.com";
    for (const current of [machine("stopped"), { body: { machine: null } }]) {
      expect(await doctorLease(current, endpoint)).toEqual({
        id: "lease",
        title: "Device lease",
        status: "warn",
        detail: "this session's lease on Pixel 8 (android) was on the Tapdance Cloud machine, which is not running",
        fix: "The next `tapdance device lease --platform android` starts the machine and gives a new lease.",
      });
    }
    // A ready machine is asked for the lease: the fake guard still lists it.
    const guardUrl = await listen((_req, _body, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ lease: { id: "l1" } })));
    expect(await doctorLease(ready(guardUrl), guardUrl)).toEqual({ id: "lease", title: "Device lease", status: "pass", detail: "holding Pixel 8 (android) lease l1" });
  });

  it("points a refused guard token at the lease, which sends it again and makes a new one", async () => {
    const guard = await fakeGuard(Number.POSITIVE_INFINITY);
    const { t } = await readyMachine(guard.url);
    const e = (await t.devices().catch((x: unknown) => x)) as TapdanceError;
    expect(e).toMatchObject({ code: "AUTH_FAILED" });
    expect(e.hint).toBe(
      "Run `tapdance device lease --platform android` (if this session still holds a lease, `tapdance device release` first): the lease sends this computer's guard token to the Tapdance Cloud machine again, and makes a new one if the machine still refuses it after 90 s.",
    );
  });
});

// The state `tapdance logout` then `tapdance login` left behind: the session still records a lease on
// the Tapdance Cloud machine, but this computer has no machine record or guard token for it any more.
// MOCKED API and FAKE guard (local HTTP servers); the device lease itself is a MOCKED SimlockProvider.lease.
describe("a session lease this computer has no guard token for any more (mocked API, fake guard, mocked lease)", () => {
  afterEach(() => vi.restoreAllMocks());
  const handle = (leaseId: string, endpoint = "https://old.td.example.com") => ({ provider: "simlock", leaseId, sessionId: "s1", platform: "android", model: "Pixel 8", osVersion: "15", physical: false, deviceId: "emulator-5554", location: { endpoint }, ttlMs: 3_600_000, createdAt: "2026-12-09T10:00:00Z", expiresAt: "2026-12-09T11:00:00Z", providerData: {} });
  async function stuck(answers: Array<{ status?: number; body: unknown }>) {
    const api = await mockApi(answers);
    const home = mkdtempSync(join(tmpdir(), "td-cloud-"));
    writeFileSync(join(home, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url: api.url } }), { mode: 0o600 });
    await new SessionStore(home).put({ sessionId: "s1", handle: handle("old"), updatedAt: "2026-12-09T10:00:00Z" } as never);
    const env = { TAPDANCE_HOME: home, TAPDANCE_PROVIDER: "cloud", TAPDANCE_CLOUD_URL: api.url };
    const t = await Tapdance.create({ cwd: mkdtempSync(join(tmpdir(), "td-proj-")), env, session: { id: "s1", source: "test" } });
    return { t, api };
  }

  it("lease asks the API for the machine and leases a new device", async () => {
    const guard = await fakeGuard();
    const { t, api } = await stuck([ready(guard.url)]);
    const lease = vi.spyOn(SimlockProvider.prototype, "lease").mockImplementation(async () => handle("new", guard.url) as never);
    const r = await t.lease({ platform: "android", waitSeconds: 0, settleSeconds: 0 });
    expect(r.record.handle.leaseId).toBe("new");
    expect(lease).toHaveBeenCalledTimes(1);
    expect(ensureBodies(api.seen)).toHaveLength(1);
    expect((await t.current())?.handle.leaseId).toBe("new");
  });

  it("lease hands the caller's machine wait to ensure, and none by default", async () => {
    const guard = await fakeGuard();
    const { t } = await stuck([ready(guard.url)]);
    vi.spyOn(SimlockProvider.prototype, "lease").mockImplementation(async () => handle("new", guard.url) as never);
    const ensure = vi.spyOn(CloudMachines.prototype, "ensure");
    await t.lease({ platform: "android", waitSeconds: 0, settleSeconds: 0, machineWaitSeconds: 600 });
    expect(ensure.mock.calls[0]![0]).toMatchObject({ reason: "no-target", waitMs: 600_000 });
    await t.release();
    await t.lease({ platform: "android", waitSeconds: 0, settleSeconds: 0 });
    expect(ensure.mock.calls.at(-1)![0]).not.toHaveProperty("waitMs");
  });

  it("says a refused lease the Tapdance Cloud way when another lease still runs on the machine, and leaves other full-machine answers alone", async () => {
    const guard = await fakeGuard();
    const { t } = await stuck([ready(guard.url)]);
    const lease = vi.spyOn(SimlockProvider.prototype, "lease");
    lease.mockRejectedValueOnce(
      new TapdanceError("NO_CAPACITY", "lease failed: This worker allows 1 session(s) at a time; another lease is running (release it first, or the host owner raises limits.maxSessions in ~/.tapdance/worker/policy.json and restarts the guard)", { retryAfterMs: 30_000 }),
    );
    const e = (await t.lease({ platform: "android", waitSeconds: 0, settleSeconds: 0 }).catch((x: unknown) => x)) as TapdanceError;
    expect({ code: e.code, message: e.message, hint: e.hint, retryable: e.retryable, retryAfterMs: e.retryAfterMs }).toEqual({
      code: "NO_CAPACITY",
      message: "The Tapdance Cloud machine runs one lease at a time, and another lease is still running on it",
      hint: "Release it in the session that holds it with `tapdance device release`, or wait until it ends, then lease again.",
      retryable: true,
      retryAfterMs: 30_000,
    });
    expect(JSON.stringify(e)).not.toContain("policy.json");
    // As a real machine's guard answered it through the device client (0.4.0): another code, not marked retryable.
    lease.mockRejectedValueOnce(
      new TapdanceError("DEVICE_ERROR", "lease failed: This worker allows 1 session(s) at a time; another lease is running (release it first, or the host owner raises limits.maxSessions in ~/.tapdance/worker/policy.json and restarts the guard)"),
    );
    const d = (await t.lease({ platform: "android", waitSeconds: 0, settleSeconds: 0 }).catch((x: unknown) => x)) as TapdanceError;
    expect({ code: d.code, message: d.message, hint: d.hint, retryable: d.retryable }).toEqual({ code: "NO_CAPACITY", message: e.message, hint: e.hint, retryable: true });
    expect(JSON.stringify(d)).not.toContain("policy.json");
    const other = new TapdanceError("NO_CAPACITY", "lease failed: no capacity", { hint: "Wait and lease again." });
    lease.mockRejectedValueOnce(other);
    await expect(t.lease({ platform: "android", waitSeconds: 0, settleSeconds: 0 })).rejects.toBe(other);
  });

  // The real SimlockProvider.lease and device client against a FAKE guard that answers as a worker
  // guard at its session limit does, with the mark a self-hosted lease waits and asks again for.
  it("refuses a second lease on the machine at once, as before: it asks the guard once and does not wait, whatever the wait", async () => {
    const asks: string[] = [];
    const json = { "content-type": "application/json" };
    const guardUrl = await listen((req, body, res) => {
      if (req.url === "/v1/identity") return res.writeHead(200, json).end(JSON.stringify({ principal: "cloud-x", role: "agent" }));
      if (req.url !== "/v1/agent-device/rpc") return res.writeHead(404, json).end("{}");
      asks.push(body);
      res.writeHead(429, json).end(
        JSON.stringify({
          error: {
            code: "NO_CAPACITY",
            message: "This worker allows 1 session(s) at a time; another lease is running (release it first, or the host owner raises limits.maxSessions in ~/.tapdance/worker/policy.json and restarts the guard)",
            data: { details: { reason: "SESSION_LIMIT" } },
          },
        }),
      );
    });
    const { t } = await stuck([ready(guardUrl)]);
    const e = (await t.lease({ platform: "android", waitSeconds: 60, settleSeconds: 0 }).catch((x: unknown) => x)) as TapdanceError;
    expect({ code: e.code, message: e.message, hint: e.hint, retryable: e.retryable }).toEqual({
      code: "NO_CAPACITY",
      message: "The Tapdance Cloud machine runs one lease at a time, and another lease is still running on it",
      hint: "Release it in the session that holds it with `tapdance device release`, or wait until it ends, then lease again.",
      retryable: true,
    });
    // The rest of what a user of Tapdance Cloud gets: the exit code of the same refusal without the
    // mark, nothing of the self-hosted advice, and the guard's mark beside what the details held before.
    expect(e.exitCode).toBe(new TapdanceError("NO_CAPACITY", "x").exitCode);
    expect(JSON.stringify(e)).not.toContain("policy.json");
    expect(e.details).toEqual({ action: "lease", backendCode: "COMMAND_FAILED", reason: "SESSION_LIMIT" });
    expect(asks).toHaveLength(1);
    expect(asks[0]).toContain("lease.allocate");
  });

  it("release forgets the lease and says it ends on its own; status says so with a lease hint that works", async () => {
    const { t, api } = await stuck([machine("creating")]);
    const status = (await t.status().catch((x: unknown) => x)) as TapdanceError;
    expect({ code: status.code, message: status.message, hint: status.hint }).toEqual({
      code: "LEASE_LOST",
      message: "This session's lease on Pixel 8 is on the Tapdance Cloud machine, and this computer has no guard token for that machine any more (`tapdance logout` removes it)",
      hint: "Lease a new device with `tapdance device lease --platform android` after the old lease has ended: it ends on its own at 2026-12-09T11:00:00Z, and a new lease is refused until then.",
    });
    const r = await t.release();
    expect(r).toMatchObject({
      released: false,
      message: "This computer has no guard token for the Tapdance Cloud machine any more, so the lease on Pixel 8 was not released there: this session forgot it, and it ends on its own at 2026-12-09T11:00:00Z.",
    });
    expect(r.unreachable).toBeUndefined();
    expect(await t.current()).toBeUndefined();
    expect(api.seen).toEqual([]);
  });

  it("doctor warns about the lease instead of saying this session holds it", async () => {
    const { t } = await stuck([{ body: { account: { email: "dev@example.com" }, balance_cents: 1000, currency: "USD" } }, ready("https://m1.example.com")]);
    expect((await t.doctor({ host: false })).find((c) => c.id === "lease")).toEqual({
      id: "lease",
      title: "Device lease",
      status: "warn",
      detail: "this session's lease on Pixel 8 (android) is on the Tapdance Cloud machine, and this computer has no guard token for that machine any more",
      fix: "`tapdance device lease --platform android` gives a new lease after the old one has ended: it ends on its own at 2026-12-09T11:00:00Z, and a new lease is refused until then.",
    });
  });
});
