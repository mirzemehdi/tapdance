import { createHash, randomBytes, webcrypto } from "node:crypto";
import { createServer, request, type IncomingHttpHeaders, type Server } from "node:http";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Script, createContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { GuardPolicySchema, GuardTokens, type GuardPolicy } from "./policy.js";
import { routeOf } from "./rules.js";
import { startGuard } from "./server.js";
import { SHARE_PAGE_CSS, SHARE_PAGE_HTML, SHARE_PAGE_JS } from "./share-page.js";

/**
 * The shareable live-view link (`tapdance view --share`), tested as a hostile browser and a hostile
 * guard client against the guard's HTTP API. MOCKED: Simlock is a recording fake whose lease stream is
 * a few bytes every 10 ms, and the clock is a fake. Nothing here ran in a real browser, through Caddy
 * or against a real device.
 */

const A = "a".repeat(32);
const B = "b".repeat(32);
const HOST = "m1.td.example.test";
const ORIGIN = `https://${HOST}`;
const COOKIE = "__Host-td_view";

interface Fake {
  server: Server;
  url: string;
  seen: Array<{ method: string; path: string; headers: IncomingHttpHeaders }>;
  /** Lease streams open right now. */
  streams: Set<string>;
  /** Ends a lease as Simlock would at its deadline: later lease reads answer 404. */
  expire: (leaseId: string) => void;
  /**
   * How the fake answers from now on. `leaseGet`: a lease read answers, never answers, or answers 500.
   * `stream`: frames for ever, three frames and a clean end, no answer at all, or 64 KB chunks as fast
   * as they go.
   */
  mode: { leaseGet: "ok" | "hang" | "error" | "null"; stream: "live" | "finite" | "hang" | "flood"; allocate: "ok" | "hold" };
  /** With `allocate: "hold"`: whether an allocate is waiting, and the call that lets it be refused. */
  holding: () => boolean;
  refuseHeld: () => void;
}

async function fakeSimlock(): Promise<Fake> {
  const seen: Fake["seen"] = [];
  const live = new Set<string>();
  const streams = new Set<string>();
  const mode: Fake["mode"] = { leaseGet: "ok", stream: "live", allocate: "ok" };
  let held: (() => void) | undefined;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    seen.push({ method: req.method ?? "", path: req.url ?? "", headers: req.headers });
    const lease = /^\/v1\/leases\/([0-9a-f]{32})(\/stream)?/.exec(req.url ?? "");
    if (req.url === "/v1/agent-device/rpc") {
      const call = JSON.parse(body) as { method: string; params: { leaseId: string } };
      if (call.method.endsWith("lease.allocate") && mode.allocate === "hold") {
        await new Promise<void>((r) => (held = r));
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "no device" } }));
        return;
      }
      if (call.method.endsWith("lease.allocate")) live.add(call.params.leaseId);
      if (call.method.endsWith("lease.release")) live.delete(call.params.leaseId);
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", result: { ok: true } }));
      return;
    }
    if (lease?.[2] && req.method === "GET") {
      // A lease stream: frames of the lease's own id, so a test can tell whose screen it got.
      if (mode.stream === "hang") return;
      const key = `${lease[1]}#${Math.random()}`;
      streams.add(key);
      res.writeHead(200, { "content-type": "application/octet-stream" });
      if (mode.stream === "finite") {
        res.on("close", () => streams.delete(key));
        res.write(`frame:${lease[1]};`);
        setTimeout(() => res.end(`ended:${lease[1]};`), 30);
        return;
      }
      const chunk = mode.stream === "flood" ? Buffer.alloc(64 * 1024, 120) : `frame:${lease[1]};`;
      const timer = setInterval(() => res.write(chunk), mode.stream === "flood" ? 2 : 10);
      res.on("close", () => {
        clearInterval(timer);
        streams.delete(key);
      });
      return;
    }
    if (lease && req.method === "DELETE") {
      live.delete(lease[1]!);
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
      return;
    }
    if (lease && req.method === "GET") {
      if (mode.leaseGet === "hang") return;
      if (mode.leaseGet === "null") {
        res.writeHead(200, { "content-type": "application/json" }).end("null");
        return;
      }
      if (mode.leaseGet === "error") {
        res.writeHead(500, { "content-type": "application/json" }).end("{}");
        return;
      }
      res.writeHead(live.has(lease[1]!) ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify({ lease: { id: lease[1], platform: "android" } }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ leases: [], devices: [] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address() as { port: number };
  return { server, url: `http://127.0.0.1:${address.port}`, seen, streams, expire: (id) => void live.delete(id), mode, holding: () => held !== undefined, refuseHeld: () => held?.() };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  text: string;
  json: () => any;
}

/** The id the page's script makes once per page load and sends with each stream request. */
const PAGE = "a".repeat(32);

interface Call {
  /** `null`: send no page id with a stream request. */
  page?: null;
  token?: string;
  host?: string;
  origin?: string | null;
  cookie?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

const until = async (what: () => boolean | Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (!(await what())) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
};

async function setup(allow: Partial<GuardPolicy["allow"]> = {}, limits: Partial<GuardPolicy["limits"]> = {}, options: { shareOpenTimeoutMs?: number } = {}) {
  const home = await mkdtemp(join(tmpdir(), "td-share-"));
  const env = { TAPDANCE_HOME: home };
  const upstream = await fakeSimlock();
  const clock = { now: Date.parse("2026-12-11T10:00:00Z") };
  const policy = GuardPolicySchema.parse({ listen: { host: "127.0.0.1", port: 0 }, allow: { shareLinks: true, ...allow }, limits: { maxSessions: 2, ...limits } });
  const guard = await startGuard({
    upstream: { kind: "local", baseUrl: upstream.url, token: "slk_LOCALONLYSECRET", tenant: "local", runId: "r", clientId: "c", source: "test" },
    policy,
    env,
    now: () => clock.now,
    shareSweepMs: 15,
    ...options,
  });
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await guard.close();
  };
  cleanups.push(close, () => new Promise((r) => {
    upstream.server.close(() => r());
    // Requests the fake left unanswered on purpose would keep it open.
    upstream.server.closeAllConnections();
  }));
  const tokens = new GuardTokens(env);
  const alice = await tokens.issue("alice-vps", 7);
  const mallory = await tokens.issue("mallory-vps", 7);
  const port = Number(new URL(guard.url).port);

  /** A raw request: Node's fetch cannot set Host, Origin or Cookie the way a browser or a proxy does. */
  const call = (method: string, path: string, o: Call = {}) =>
    new Promise<Answer>((resolve, reject) => {
      const payload = o.body === undefined ? undefined : typeof o.body === "string" ? o.body : JSON.stringify(o.body);
      const req = request(
        {
          host: "127.0.0.1",
          port,
          method,
          path,
          headers: {
            host: o.host ?? HOST,
            ...(o.token ? { authorization: `Bearer ${o.token}` } : {}),
            ...(o.origin === null ? {} : o.origin !== undefined ? { origin: o.origin } : method === "POST" && path.startsWith("/view/") ? { origin: ORIGIN } : {}),
            ...(o.cookie ? { cookie: o.cookie } : {}),
            ...(path.startsWith("/view/stream") && o.page !== null ? { "x-view-page": PAGE } : {}),
            ...(payload !== undefined ? { "content-type": "application/json", "content-length": String(Buffer.byteLength(payload)) } : {}),
            ...o.headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json: () => JSON.parse(text) });
          });
        },
      );
      req.on("error", reject);
      req.end(payload);
    });

  /** Opens `/view/stream` and keeps it: resolves at the response headers. */
  const watch = (cookie: string | undefined, path = "/view/stream", extra: Record<string, string> = {}) =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; text: () => string; closed: Promise<void>; isClosed: () => boolean; complete: () => boolean; stop: () => void }>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method: "GET", path, headers: { host: HOST, ...(cookie ? { cookie } : {}), "x-view-page": PAGE, ...extra } }, (res) => {
        let text = "";
        let done = false;
        const closed = new Promise<void>((r) => {
          const end = () => {
            done = true;
            r();
          };
          res.on("close", end);
          res.on("error", end);
        });
        res.on("data", (c: Buffer) => (text += c.toString("utf8")));
        resolve({ status: res.statusCode ?? 0, headers: res.headers, text: () => text, closed, isClosed: () => done, complete: () => res.complete, stop: () => req.destroy() });
      });
      req.on("error", reject);
      req.end();
    });

  const allocate = (secret: string, leaseId: string, extra: Record<string, unknown> = {}) =>
    call("POST", "/v1/agent-device/rpc", { token: secret, body: { jsonrpc: "2.0", id: 1, method: "agent_device.lease.allocate", params: { leaseId, platform: "android", ...extra } } });
  const release = (secret: string, leaseId: string) =>
    call("POST", "/v1/agent-device/rpc", { token: secret, body: { jsonrpc: "2.0", id: 1, method: "agent_device.lease.release", params: { leaseId, meta: { leaseId } } } });

  /** Makes a secret as the CLI does and registers its hash. */
  const share = async (o: { leaseId?: string; token?: string; ttlMinutes?: number; viewers?: number; extra?: Record<string, unknown>; host?: string } = {}) => {
    const secret = `tdv_${randomBytes(32).toString("base64url")}`;
    const hash = createHash("sha256").update(secret).digest("hex");
    const res = await call("POST", `/v1/leases/${o.leaseId ?? A}/shares`, {
      token: o.token ?? alice.secret,
      ...(o.host ? { host: o.host } : {}),
      body: { hash, ...(o.ttlMinutes !== undefined ? { ttlMinutes: o.ttlMinutes } : {}), ...(o.viewers !== undefined ? { viewers: o.viewers } : {}), ...o.extra },
    });
    return { secret, hash, res, id: res.status === 201 ? (res.json().share.id as string) : "" };
  };

  /** The page's exchange: posts the secret, returns the session cookie the guard set. */
  const open = async (secret: string, o: Call = {}) => {
    const res = await call("POST", "/view/api/open", { body: { s: secret }, ...o });
    const set = ([] as string[]).concat(res.headers["set-cookie"] ?? [])[0];
    return { res, setCookie: set, cookie: set ? set.split(";")[0]! : undefined };
  };

  const auditLines = async () =>
    (await readFile(join(home, "worker", "audit.log"), "utf8").catch(() => ""))
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { client?: string; method: string; path: string; command?: string; decision: string; reason?: string; leaseId?: string });
  const auditText = () => readFile(join(home, "worker", "audit.log"), "utf8").catch(() => "");

  /** What reached Simlock, without the guard's own "is this lease still there" reads. */
  const forwarded = () => upstream.seen.filter((s) => !(s.method === "GET" && /^\/v1\/leases\/[0-9a-f]{32}$/.test(s.path))).length;

  return { env, home, upstream, clock, tokens, alice, mallory, call, watch, allocate, release, share, open, auditLines, auditText, close, forwarded, guardUrl: guard.url, port };
}

const MINUTE = 60_000;

describe("share links: the owner's API (MOCKED Simlock)", () => {
  it("only the lease's owner token creates, lists and revokes; another token and no token are refused", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    await t.allocate(t.mallory.secret, B);
    const made = await t.share({ viewers: 2 });
    expect(made.res.status).toBe(201);
    expect(made.res.json().share).toMatchObject({ id: expect.stringMatching(/^sh_[0-9a-f]{12}$/), permission: "view", viewers: { used: 0, allowed: 2 } });

    // Mallory holds a valid token and her own lease, and still cannot touch Alice's.
    expect((await t.share({ token: t.mallory.secret })).res.status).toBe(404);
    expect((await t.call("GET", `/v1/leases/${A}/shares`, { token: t.mallory.secret })).status).toBe(404);
    expect((await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.mallory.secret })).status).toBe(404);
    for (const method of ["POST", "GET", "DELETE"]) {
      expect((await t.call(method, `/v1/leases/${A}/shares`, method === "POST" ? { body: { hash: "0".repeat(64) } } : {})).status).toBe(401);
      expect((await t.call(method, `/v1/leases/${A}/shares`, { token: "tdg_notatokenatall_notatokenatall", ...(method === "POST" ? { body: { hash: "0".repeat(64) } } : {}) })).status).toBe(401);
    }

    const list = await t.call("GET", `/v1/leases/${A}/shares`, { token: t.alice.secret });
    expect(list.status).toBe(200);
    expect(list.json().shares).toHaveLength(1);
    expect(list.json().shares[0]).toMatchObject({ id: made.id, viewers: { used: 0, allowed: 2 }, sessions: [] });
    // Never the hash, in the list or in the answer to the create.
    expect(list.text).not.toContain(made.hash);
    expect(made.res.text).not.toContain(made.hash);
    // Mallory's lease has no shares of its own.
    expect((await t.call("GET", `/v1/leases/${B}/shares`, { token: t.mallory.secret })).json().shares).toEqual([]);

    const revoked = await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.alice.secret });
    expect(revoked.status).toBe(200);
    expect(revoked.json()).toEqual({ revoked: 1 });
    expect((await t.call("GET", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json().shares).toEqual([]);
  });

  it("is off by default, and needs streaming too", async () => {
    expect(GuardPolicySchema.parse({}).allow.shareLinks).toBe(false);
    const off = await setup({ shareLinks: false });
    await off.allocate(off.alice.secret, A);
    for (const [method, body] of [["POST", { hash: "0".repeat(64) }], ["GET", undefined], ["DELETE", undefined]] as const) {
      const r = await off.call(method, `/v1/leases/${A}/shares`, { token: off.alice.secret, ...(body ? { body } : {}) });
      expect(r.status).toBe(403);
      expect(r.json().error).toMatchObject({ code: "FORBIDDEN", message: expect.stringContaining("allow.shareLinks") });
    }
    // With the switch off the page is not served either.
    expect((await off.call("GET", "/view/")).status).toBe(404);
    expect((await off.call("POST", "/view/api/open", { body: { s: `tdv_${"x".repeat(43)}` } })).status).toBe(404);

    const noStream = await setup({ streaming: false });
    await noStream.allocate(noStream.alice.secret, A);
    const r = await noStream.share();
    expect(r.res.status).toBe(403);
    expect(r.res.json().error.message).toContain("(streaming)");
  });

  it("shareLinks is the owner's switch, not a token scope", async () => {
    const t = await setup();
    // A token limited to watching still shares when the host allows it; one without streaming does not.
    const watcher = await t.tokens.issue("watcher", 7, ["streaming", "inspection"]);
    const blind = await t.tokens.issue("blind", 7, ["inspection"]);
    await t.allocate(watcher.secret, A);
    await t.allocate(blind.secret, B);
    expect((await t.share({ token: watcher.secret })).res.status).toBe(201);
    expect((await t.share({ token: blind.secret, leaseId: B })).res.status).toBe(403);
    const { scopeNames } = await import("./policy.js");
    expect(scopeNames()).not.toContain("shareLinks");
  });

  it("refuses any permission but view, a bad hash, and counts out of range", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    for (const permission of ["control", "input", "admin", "", 1, null]) {
      const r = await t.share({ extra: { permission } });
      expect(r.res.status, String(permission)).toBe(400);
    }
    expect((await t.share({ extra: { permission: "view" } })).res.status).toBe(201);
    for (const hash of ["", "abc", "g".repeat(64), "0".repeat(63), `tdv_${"a".repeat(60)}`]) {
      expect((await t.call("POST", `/v1/leases/${A}/shares`, { token: t.alice.secret, body: { hash } })).status, hash).toBe(400);
    }
    for (const viewers of [0, 4, -1, 1.5, "2"]) expect((await t.share({ extra: { viewers } })).res.status, String(viewers)).toBe(400);
    for (const ttlMinutes of [0, -5, 2.5, "30"]) expect((await t.share({ extra: { ttlMinutes } })).res.status, String(ttlMinutes)).toBe(400);
    expect((await t.call("POST", `/v1/leases/${A}/shares`, { token: t.alice.secret, body: "{not json" })).status).toBe(400);
    // The same secret cannot be registered twice.
    const one = await t.share();
    expect((await t.call("POST", `/v1/leases/${A}/shares`, { token: t.alice.secret, body: { hash: one.hash } })).status).toBe(409);
  });

  it("limits: 30 minutes by default, capped at 240, 3 active per lease, 10 created an hour", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const standard = await t.share();
    expect(Date.parse(standard.res.json().share.expiresAt) - t.clock.now).toBe(30 * MINUTE);
    const long = await t.share({ ttlMinutes: 100_000 });
    expect(Date.parse(long.res.json().share.expiresAt) - t.clock.now).toBe(240 * MINUTE);
    expect((await t.share({ ttlMinutes: 5 })).res.status).toBe(201);
    const fourth = await t.share();
    expect(fourth.res.status).toBe(429);
    expect(fourth.res.json().error.code).toBe("NO_CAPACITY");

    // Revoking frees the three slots, but not the hourly count: 3 made, 7 more allowed.
    await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.alice.secret });
    for (let i = 0; i < 7; i++) {
      expect((await t.share()).res.status, `share ${i + 4}`).toBe(201);
      await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.alice.secret });
    }
    const eleventh = await t.share();
    expect(eleventh.res.status).toBe(429);
    t.clock.now += 61 * MINUTE;
    expect((await t.share()).res.status).toBe(201);
  });
});

describe("share links: more of the owner's API (MOCKED Simlock)", () => {
  it("refuses a link for a physical phone's lease", async () => {
    const t = await setup({ physicalDevices: true });
    expect((await t.allocate(t.alice.secret, A, { physical: true })).status).toBe(200);
    const made = await t.share();
    expect(made.res.status).toBe(403);
    expect(made.res.json().error).toMatchObject({ code: "FORBIDDEN", message: "Share links are for emulators and simulators, not for physical phones" });
    expect((await t.call("GET", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json().shares).toEqual([]);
    // An emulator lease on the same guard still gets one.
    await t.allocate(t.alice.secret, B);
    expect((await t.share({ leaseId: B })).res.status).toBe(201);
  });

  it("a link with no place left does not count toward the 3 a lease may have", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = [await t.share(), await t.share(), await t.share({ viewers: 2 })];
    expect((await t.share()).res.status).toBe(429);
    // One is opened by its one browser: its place in the count is free again.
    expect((await t.open(made[0]!.secret)).res.status).toBe(200);
    expect((await t.share()).res.status).toBe(201);
    expect((await t.share()).res.status).toBe(429);
    // A link for two with one place left still counts.
    expect((await t.open(made[2]!.secret)).res.status).toBe(200);
    expect((await t.share()).res.status).toBe(429);
    expect((await t.open(made[2]!.secret)).res.status).toBe(200);
    expect((await t.share()).res.status).toBe(201);
    // Spent links stay listed and stay revocable.
    expect((await t.call("GET", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json().shares).toHaveLength(5);
    expect((await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json()).toEqual({ revoked: 5 });
  });
});

describe("share links: opening a link (MOCKED Simlock, fake clock)", () => {
  it("the right secret opens once; the cookie has every attribute; a second open is refused", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    const first = await t.open(made.secret);
    expect(first.res.status).toBe(200);
    expect(first.setCookie).toMatch(/^__Host-td_view=[A-Za-z0-9_-]{43}; Secure; HttpOnly; SameSite=Strict; Path=\/$/);
    expect(first.res.text).not.toContain(made.secret);
    // Both answers name the link by its id, which opens nothing, so a page can tell its link from another.
    expect(first.res.json()).toEqual({ ok: true, share: made.id });
    const status = await t.call("GET", "/view/api/status", { cookie: first.cookie! });
    expect(status.status).toBe(200);
    expect(status.json()).toEqual({ live: true, expiresAt: new Date(t.clock.now + 30 * MINUTE).toISOString(), share: made.id });
    for (const text of [first.res.text, status.text]) for (const secret of [made.secret, made.secret.slice(4), made.hash, first.cookie!.split("=")[1]!, A]) expect(text).not.toContain(secret);

    const second = await t.open(made.secret);
    expect(second.res.status).toBe(403);
    expect(second.setCookie).toBeUndefined();
    const list = (await t.call("GET", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json().shares[0];
    expect(list).toMatchObject({ viewers: { used: 1, allowed: 1 } });
    expect(list.sessions).toHaveLength(1);
    expect(list.sessions[0]).toMatchObject({ address: "127.0.0.1", openedAt: new Date(t.clock.now).toISOString() });
  });

  it("refuses unknown, expired, unopened-for-10-minutes, revoked and released-lease secrets, all with the same answer", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const answers: string[] = [];
    const refused = async (secret: string, why: string) => {
      const r = await t.open(secret);
      expect(r.res.status, why).toBe(403);
      expect(r.setCookie, why).toBeUndefined();
      answers.push(r.res.text);
    };

    await refused(`tdv_${randomBytes(32).toString("base64url")}`, "unknown");
    await refused("tdv_short", "malformed");
    await refused(t.alice.secret, "a guard token is not a link secret");

    // Unopened for 10 minutes, although its TTL is 30.
    const stale = await t.share();
    t.clock.now += 10 * MINUTE + 1000;
    await refused(stale.secret, "unopened past 10 minutes");

    // Opened in time, then past its TTL: the session ends and the secret stays dead.
    const short = await t.share({ ttlMinutes: 5, viewers: 2 });
    const session = await t.open(short.secret);
    expect(session.res.status).toBe(200);
    t.clock.now += 5 * MINUTE + 1000;
    await refused(short.secret, "expired");
    expect((await t.call("GET", "/view/api/status", { cookie: session.cookie! })).status).toBe(401);

    const revoked = await t.share();
    await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.alice.secret });
    await refused(revoked.secret, "revoked");

    const released = await t.share();
    expect((await t.release(t.alice.secret, A)).status).toBe(200);
    await refused(released.secret, "lease released");

    // One generic message: the browser cannot tell the cases apart.
    expect(new Set(answers).size).toBe(1);
    expect(JSON.parse(answers[0]!)).toEqual({ error: "This link is no longer valid." });
    expect(answers[0]).not.toMatch(/expired|revoked|unknown|spent|released/i);

    // The owner can: every refusal is in the audit log with its reason.
    const denies = (await t.auditLines()).filter((l) => l.command === "share.open" && l.decision === "deny").map((l) => l.reason);
    expect(denies).toEqual(["unknown link", "malformed secret", "malformed secret", "not opened within 10 minutes", "expired", "revoked: owner request", "revoked: lease released"]);
  });

  it("viewers=2 admits two browsers and no third", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share({ viewers: 2 });
    const one = await t.open(made.secret);
    const two = await t.open(made.secret);
    expect([one.res.status, two.res.status]).toEqual([200, 200]);
    expect(one.cookie).not.toBe(two.cookie);
    expect((await t.open(made.secret)).res.status).toBe(403);
    expect((await t.auditLines()).filter((l) => l.command === "share.open" && l.decision === "deny").map((l) => l.reason)).toEqual(["spent"]);
  });

  it("at most 3 viewers stream one lease at a time, across links", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const first = await t.share({ viewers: 3 });
    const second = await t.share({ viewers: 3 });
    const cookies = [
      (await t.open(first.secret)).cookie!,
      (await t.open(first.secret)).cookie!,
      (await t.open(second.secret)).cookie!,
      (await t.open(second.secret)).cookie!,
    ];
    const streams = [];
    for (const c of cookies.slice(0, 3)) streams.push(await t.watch(c));
    expect(streams.map((s) => s.status)).toEqual([200, 200, 200]);
    const fourth = await t.watch(cookies[3]);
    expect(fourth.status).toBe(429);
    await fourth.closed;
    expect(t.upstream.streams.size).toBe(3);

    // A second page load on a session takes the session's one stream over: it does not add a viewer.
    t.clock.now += 1000;
    const again = await t.watch(cookies[0], "/view/stream", { "x-view-page": "b".repeat(32) });
    expect(again.status).toBe(200);
    await streams[0]!.closed;
    await until(() => t.upstream.streams.size === 3);

    // When one leaves, the waiting viewer gets in.
    streams[1]!.stop();
    await until(() => t.upstream.streams.size === 2);
    const late = await t.watch(cookies[3]);
    expect(late.status).toBe(200);
    for (const s of [again, streams[2]!, late]) s.stop();
  });

  it("the newest page load has a session's stream: a reconnect over a dead connection gets in, and the page it replaced cannot take it back", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const { cookie } = await t.open((await t.share()).secret);
    const one = "1".repeat(32);
    const two = "2".repeat(32);
    const page = (id: string) => t.watch(cookie, "/view/stream", { "x-view-page": id });
    // The viewer's connection died without a word: on the host its stream still looks open.
    const dead = await page(one);
    expect(dead.status).toBe(200);
    // The same page reconnects: it replaces its own dead stream.
    t.clock.now += 1000;
    const same = await page(one);
    expect(same.status).toBe(200);
    await dead.closed;
    await until(() => t.upstream.streams.size === 1);
    // A reload is a new page load: it gets in too, and the older page's stream is closed.
    t.clock.now += 1000;
    const reload = await page(two);
    expect(reload.status).toBe(200);
    await same.closed;
    await until(() => reload.text().length > 0);
    // The replaced page comes back with its old id: it is told, every time, and takes nothing back.
    for (let i = 0; i < 3; i++) {
      t.clock.now += 1000;
      const old = await page(one);
      expect(old.status).toBe(409);
      expect(old.headers["content-type"]).toBe("application/json");
      await old.closed;
      expect(JSON.parse(old.text())).toEqual({ error: "This link is already open in another tab." });
    }
    expect(reload.isClosed()).toBe(false);
    expect(t.upstream.streams.size).toBe(1);
    expect(t.upstream.seen.filter((x) => x.path.endsWith("/stream"))).toHaveLength(3);
    // The one start a second still holds for a new page load: it is refused and replaces nothing.
    t.clock.now += 1000;
    const third = await page("3".repeat(32));
    expect(third.status).toBe(200);
    await reload.closed;
    const hasty = await page("4".repeat(32));
    expect(hasty.status).toBe(429);
    await hasty.closed;
    expect(third.isClosed()).toBe(false);
    third.stop();
  });

  it("a stream request needs the page's id: 32 hex characters, or it is refused and changes nothing", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const { cookie } = await t.open((await t.share()).secret);
    const playing = await t.watch(cookie);
    expect(playing.status).toBe(200);
    t.clock.now += 1000;
    expect((await t.call("GET", "/view/stream", { cookie: cookie!, page: null })).status).toBe(400);
    for (const bad of ["", "x".repeat(32), "1".repeat(31), "1".repeat(64), "A".repeat(32), `${"1".repeat(31)}-`]) {
      const r = await t.call("GET", "/view/stream", { cookie: cookie!, headers: { "x-view-page": bad } });
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    expect(playing.isClosed()).toBe(false);
    expect(t.upstream.seen.filter((x) => x.path.endsWith("/stream"))).toHaveLength(1);
    playing.stop();
  });

  it("a reload gets the stream again once the old one closed; a session starts one stream a second", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const { cookie } = await t.open((await t.share()).secret);
    const first = await t.watch(cookie);
    expect(first.status).toBe(200);
    // The page unloads: its socket closes and the place is free.
    first.stop();
    await until(() => t.upstream.streams.size === 0);
    // The same second: refused, with a wait the page honours.
    const tooSoon = await t.watch(cookie);
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.headers["retry-after"]).toBe("1");
    await tooSoon.closed;
    expect(t.upstream.seen.filter((x) => x.path.endsWith("/stream"))).toHaveLength(1);
    t.clock.now += 1000;
    const second = await t.watch(cookie);
    expect(second.status).toBe(200);
    second.stop();
  });

  it("ten opens of a one-viewer link at once admit exactly one", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    const all = await Promise.all(Array.from({ length: 10 }, () => t.open(made.secret)));
    expect(all.filter((r) => r.res.status === 200)).toHaveLength(1);
    expect(all.filter((r) => r.res.status === 403)).toHaveLength(9);
    expect(all.filter((r) => r.setCookie !== undefined)).toHaveLength(1);
    expect((await t.call("GET", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json().shares[0].viewers).toEqual({ used: 1, allowed: 1 });
  });

  it("the sixth failed open in a minute from one address is 429; the right secret still opens", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share({ viewers: 2 });
    const guess = () => t.open(`tdv_${randomBytes(32).toString("base64url")}`);
    for (let i = 0; i < 5; i++) expect((await guess()).res.status, `guess ${i + 1}`).toBe(403);
    const sixth = await guess();
    expect(sixth.res.status).toBe(429);
    expect(sixth.res.headers["retry-after"]).toBe("60");
    // The limit is for misses: a secret that matches a live link is not held up by them.
    expect((await t.open(made.secret)).res.status).toBe(200);
    expect((await guess()).res.status).toBe(429);
    t.clock.now += MINUTE + 1000;
    expect((await guess()).res.status).toBe(403);
    expect((await t.open(made.secret)).res.status).toBe(200);
  });

  it("30 failed opens a minute stop every further wrong secret, whatever address each claims, and never the right one", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    // An app in the emulator reaches the guard on loopback and can invent X-Forwarded-For.
    for (let i = 0; i < 30; i++) {
      const r = await t.open(`tdv_${randomBytes(32).toString("base64url")}`, { headers: { "x-forwarded-for": `203.0.113.${i + 1}` } });
      expect(r.res.status, `guess ${i + 1}`).toBe(403);
    }
    // Junk from a new address is refused now, and 20 more change nothing.
    for (let i = 0; i < 20; i++) {
      expect((await t.open(`tdv_${randomBytes(32).toString("base64url")}`, { headers: { "x-forwarded-for": `198.51.100.${i + 20}` } })).res.status).toBe(429);
    }
    // Nobody is locked out by it: the right secret without the page's Origin is refused as ever,
    // and from the page it opens.
    expect((await t.open(made.secret, { origin: null, headers: { "x-forwarded-for": "198.51.100.7" } })).res.status).toBe(403);
    const ok = await t.open(made.secret, { headers: { "x-forwarded-for": "198.51.100.7" } });
    expect(ok.res.status).toBe(200);
    // Behind the proxy the session's address is the one the proxy reports.
    expect((await t.call("GET", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json().shares[0].sessions[0].address).toBe("198.51.100.7");
  });
});

describe("share links: a session is not a guard token (MOCKED Simlock)", () => {
  /** Every route family the guard's `/v1` API has. `/v1/healthz` is public and says only `ok`. */
  const V1_ROUTES: Array<[string, string]> = [
    ["GET", "/v1/identity"],
    ["GET", "/v1/status"],
    ["GET", "/v1/catalog"],
    ["GET", `/v1/leases/${A}`],
    ["DELETE", `/v1/leases/${A}`],
    ["POST", `/v1/leases/${A}/exec`],
    ["GET", `/v1/leases/${A}/stream`],
    ["GET", `/v1/leases/${A}/events`],
    ["GET", `/v1/leases/${A}/input`],
    ["POST", `/v1/leases/${A}/files`],
    ["GET", `/v1/leases/${A}/files`],
    ["POST", `/v1/leases/${A}/build`],
    ["POST", `/v1/leases/${A}/ci-install`],
    ["GET", `/v1/leases/${A}/crashes`],
    ["GET", `/v1/leases/${A}/crashes/latest`],
    ["POST", `/v1/leases/${A}/touches`],
    ["POST", `/v1/leases/${A}/console`],
    ["GET", `/v1/leases/${A}/console`],
    ["POST", `/v1/leases/${A}/shares`],
    ["GET", `/v1/leases/${A}/shares`],
    ["DELETE", `/v1/leases/${A}/shares`],
    ["POST", "/v1/agent-device/rpc"],
    ["GET", "/v1/agent-device/health"],
    ["POST", "/v1/agent-device/upload"],
    ["POST", "/v1/agent-device/upload/preflight"],
    ["POST", "/v1/agent-device/upload/finalize"],
    ["PUT", "/v1/agent-device/upload/direct/up1"],
    ["GET", "/v1/agent-device/artifacts/art-1"],
    ["GET", `/v1/agent-device/sessions/s-${A.slice(0, 12)}/requests/r1/diagnostics`],
  ];

  it("every /v1 route refuses a request that carries only a valid share cookie", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    const { cookie } = await t.open(made.secret);
    expect((await t.call("GET", "/view/api/status", { cookie: cookie! })).status).toBe(200);
    const before = t.forwarded();
    // The list is the route table: each entry is a real route, and each kind of route is in it.
    const kinds = new Set<string>();
    for (const [method, path] of V1_ROUTES) {
      const route = routeOf(method, path);
      expect(route.ok, `${method} ${path}`).toBe(true);
      if (route.ok) kinds.add(route.value.kind === "lease" ? `lease:${route.value.action}` : route.value.kind);
      const r = await t.call(method, path, { cookie: cookie!, origin: ORIGIN, ...(method === "POST" || method === "PUT" ? { body: { hash: "0".repeat(64) } } : {}) });
      expect(r.status, `${method} ${path}`).toBe(401);
      expect(r.json().error.code).toBe("UNAUTHENTICATED");
    }
    for (const kind of ["identity", "status", "catalog", "rpc", "agent-device-health", "upload", "artifact", "diagnostics"]) expect(kinds, kind).toContain(kind);
    for (const action of ["get", "delete", "exec", "stream", "input", "events", "files-put", "files-get", "build", "ci-install", "crashes", "console-launch", "console-read", "touches", "shares-create", "shares-list", "shares-revoke"]) {
      expect(kinds, action).toContain(`lease:${action}`);
    }
    // Nothing reached Simlock, and the cookie as a bearer token is no token either.
    expect(t.forwarded()).toBe(before);
    expect((await t.call("GET", "/v1/status", { token: cookie!.split("=")[1]! })).status).toBe(401);
    expect((await t.call("GET", "/v1/status", { token: made.secret })).status).toBe(401);
  });

  it("the input socket refuses a share cookie, and /view has no socket at all", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    const { cookie } = await t.open(made.secret);
    for (const path of [`/v1/leases/${A}/input`, "/view/input", "/view/stream", "/view/api/open"]) {
      const ws = new WebSocket(`ws://127.0.0.1:${t.port}${path}`, { headers: { host: HOST, origin: ORIGIN, cookie: cookie! } });
      const outcome = await new Promise<string>((resolve) => {
        ws.on("open", () => resolve("open"));
        ws.on("error", () => resolve("refused"));
      });
      ws.terminate();
      expect(outcome, path).toBe("refused");
    }
  });

  const VIEW_ROUTES: Array<[string, string]> = [
    ["GET", "/view/"],
    ["GET", "/view/view.js"],
    ["GET", "/view/view.css"],
    ["POST", "/view/api/open"],
    ["GET", "/view/api/status"],
    ["GET", "/view/stream"],
    ["POST", "/view/api/logout"],
  ];

  it("every /view route refuses a bare guard token, the lease owner's included", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    const before = t.forwarded();
    for (const [method, path] of VIEW_ROUTES) {
      const r = await t.call(method, path, { token: t.alice.secret, ...(method === "POST" ? { body: { s: made.secret } } : {}) });
      expect(r.status, `${method} ${path}`).toBe(401);
      expect(r.headers["set-cookie"], `${method} ${path}`).toBeUndefined();
    }
    // The token in the cookie's place is no session either.
    expect((await t.call("GET", "/view/api/status", { cookie: `${COOKIE}=${t.alice.secret}` })).status).toBe(401);
    expect((await t.call("GET", "/view/stream", { cookie: `${COOKIE}=${t.alice.secret}` })).status).toBe(401);
    expect(t.forwarded()).toBe(before);
    // The refused open spent nothing.
    expect((await t.open(made.secret)).res.status).toBe(200);
  });

  it("serves exactly its seven routes; anything else under /view is 404 and never reaches /v1", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const { cookie } = await t.open((await t.share()).secret);
    const before = t.forwarded();
    for (const [method, path] of [
      ["GET", "/view"],
      ["GET", "/view/index.html"],
      ["GET", "/view/input"],
      ["POST", "/view/api/takeover"],
      ["POST", "/view/api/handback"],
      ["GET", "/view/api/frame"],
      ["GET", "/view/api/artifact?id=1"],
      ["GET", "/view/../v1/status"],
      ["GET", `/view/../v1/leases/${A}/stream`],
      ["GET", "/view/%2e%2e/v1/status"],
      ["GET", "/view//v1/status"],
      ["POST", "/view/"],
      ["GET", "/view/api/open"],
      ["GET", "/view/api/logout"],
      ["POST", "/view/stream"],
      ["DELETE", "/view/api/status"],
    ] as const) {
      const r = await t.call(method, path, { cookie: cookie! });
      expect(r.status, `${method} ${path}`).toBe(404);
    }
    expect(t.forwarded()).toBe(before);
  });
});

describe("share links: request checks (MOCKED Simlock)", () => {
  it("open and logout refuse a missing Origin, another Origin, a cross-site fetch and another Host", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share({ viewers: 3 });
    const bad: Array<[string, Call]> = [
      ["no Origin", { origin: null }],
      ["another origin", { origin: "https://evil.example" }],
      ["http origin", { origin: `http://${HOST}` }],
      ["null origin", { origin: "null" }],
      ["a sibling machine", { origin: "https://m2.td.example.test" }],
      ["cross-site", { headers: { "sec-fetch-site": "cross-site" } }],
      ["same-site, another host", { headers: { "sec-fetch-site": "same-site" } }],
      ["another Host", { host: "m2.td.example.test", origin: "https://m2.td.example.test" }],
      ["the loopback path from the emulator", { host: "10.0.2.2:4720", origin: "https://10.0.2.2:4720" }],
    ];
    for (const [why, o] of bad) {
      const r = await t.open(made.secret, o);
      expect(r.res.status, why).toBe(403);
      expect(r.setCookie, why).toBeUndefined();
    }
    // None of them spent the link, and none counted as a wrong guess.
    const ok = await t.open(made.secret, { headers: { "sec-fetch-site": "same-origin" } });
    expect(ok.res.status).toBe(200);
    expect((await t.call("GET", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json().shares[0].viewers.used).toBe(1);

    for (const [why, o] of bad) {
      const r = await t.call("POST", "/view/api/logout", { cookie: ok.cookie!, ...o });
      expect(r.status, why).toBe(403);
    }
    expect((await t.call("GET", "/view/api/status", { cookie: ok.cookie! })).status).toBe(200);
    expect((await t.call("POST", "/view/api/logout")).status).toBe(401);
    const left = await t.call("POST", "/view/api/logout", { cookie: ok.cookie! });
    expect(left.status).toBe(200);
    expect(([] as string[]).concat(left.headers["set-cookie"] ?? [])[0]).toBe("__Host-td_view=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    expect((await t.call("GET", "/view/api/status", { cookie: ok.cookie! })).status).toBe(401);
  });

  it("stream and status refuse no cookie, a forged cookie, another Host, and a cookie after revoke", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    const { cookie } = await t.open(made.secret);
    const forged = `${COOKIE}=${randomBytes(32).toString("base64url")}`;
    for (const [why, o, status] of [
      ["no cookie", {}, 401],
      ["forged", { cookie: forged }, 401],
      ["the secret as a cookie", { cookie: `${COOKIE}=${made.secret}` }, 401],
      ["the share id as a cookie", { cookie: `${COOKIE}=${made.id}` }, 401],
      ["another cookie name", { cookie: `td_view=${cookie!.split("=")[1]}` }, 401],
      ["another Host", { cookie: cookie!, host: "m2.td.example.test" }, 403],
      // A page on a sibling host of the same site: the browser sends the cookie and says where from.
      ["a same-site page's request", { cookie: cookie!, headers: { "sec-fetch-site": "same-site" } }, 403],
      ["a cross-site page's request", { cookie: cookie!, headers: { "sec-fetch-site": "cross-site" } }, 403],
      ["a navigation", { cookie: cookie!, headers: { "sec-fetch-site": "none" } }, 403],
    ] as Array<[string, Call, number]>) {
      expect((await t.call("GET", "/view/api/status", o)).status, `status: ${why}`).toBe(status);
      expect((await t.call("GET", "/view/stream", o)).status, `stream: ${why}`).toBe(status);
    }
    expect(t.upstream.streams.size).toBe(0);
    expect(t.upstream.seen.filter((s) => s.path.endsWith("/stream"))).toHaveLength(0);

    expect((await t.call("GET", "/view/api/status", { cookie: cookie!, headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
    const live = await t.watch(cookie, "/view/stream", { "sec-fetch-site": "same-origin" });
    expect(live.status).toBe(200);
    live.stop();
    await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.alice.secret });
    expect((await t.call("GET", "/view/api/status", { cookie: cookie! })).status).toBe(401);
    expect((await t.call("GET", "/view/stream", { cookie: cookie! })).status).toBe(401);
  });

  it("the browser cannot choose the lease: no parameter, header or body changes whose screen is streamed", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    await t.allocate(t.mallory.secret, B);
    const made = await t.share();
    // The secret alone names the share; a lease named next to it is ignored.
    const opened = await t.call("POST", `/view/api/open?lease=${B}&leaseId=${B}`, { body: { s: made.secret, lease: B, leaseId: B, host: "m2.td.example.test" } });
    expect(opened.status).toBe(200);
    const cookie = ([] as string[]).concat(opened.headers["set-cookie"] ?? [])[0]!.split(";")[0]!;
    const stream = await t.watch(cookie, `/view/stream?lease=${B}&leaseId=${B}&id=${B}&url=http://127.0.0.1:9/&host=evil.example`, { "x-lease-id": B, "x-agent-device-lease-id": B, "x-forwarded-host": "evil.example" });
    expect(stream.status).toBe(200);
    await until(() => stream.text().length > 0);
    stream.stop();
    expect(stream.text()).toContain(`frame:${A};`);
    expect(stream.text()).not.toContain(B);
    const asked = t.upstream.seen.filter((s) => s.path.includes("/stream"));
    expect(asked.map((s) => s.path)).toEqual([`/v1/leases/${A}/stream`]);
    // Simlock got the guard's own credential, and nothing the browser sent.
    expect(asked[0]!.headers.authorization).toBe("Bearer slk_LOCALONLYSECRET");
    expect(asked[0]!.headers.cookie).toBeUndefined();
    expect(asked[0]!.headers["x-lease-id"]).toBeUndefined();
  });
});

describe("share links: lifecycle (MOCKED Simlock, fake clock)", () => {
  const live = async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share({ ttlMinutes: 20 });
    const { cookie } = await t.open(made.secret);
    const stream = await t.watch(cookie);
    expect(stream.status).toBe(200);
    await until(() => stream.text().length > 0);
    expect(stream.isClosed()).toBe(false);
    return { t, made, cookie: cookie!, stream };
  };
  const gone = async (t: Awaited<ReturnType<typeof setup>>, cookie: string, cause: string) => {
    await until(() => t.upstream.streams.size === 0);
    expect((await t.call("GET", "/view/api/status", { cookie })).status).toBe(401);
    expect((await t.call("GET", "/view/stream", { cookie })).status).toBe(401);
    const revokes = (await t.auditLines()).filter((l) => l.command === "share.revoke");
    expect(revokes.map((l) => l.reason)).toEqual([cause]);
  };

  it("revoking closes an open stream at once", async () => {
    const { t, cookie, stream } = await live();
    expect((await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.alice.secret })).json()).toEqual({ revoked: 1 });
    await stream.closed;
    await gone(t, cookie, "owner request");
  });

  it("releasing the lease closes it (lease.release and DELETE)", async () => {
    const one = await live();
    expect((await one.t.release(one.t.alice.secret, A)).status).toBe(200);
    await one.stream.closed;
    await gone(one.t, one.cookie, "lease released");

    const two = await live();
    expect((await two.t.call("DELETE", `/v1/leases/${A}`, { token: two.t.alice.secret })).status).toBe(200);
    await two.stream.closed;
    await gone(two.t, two.cookie, "lease released");
  });

  it("the share's TTL closes it", async () => {
    const { t, cookie, stream } = await live();
    t.clock.now += 19 * MINUTE;
    await new Promise((r) => setTimeout(r, 60));
    expect(stream.isClosed()).toBe(false);
    t.clock.now += MINUTE + 1000;
    await stream.closed;
    await gone(t, cookie, "expired");
  });

  it("the lease ending at Simlock closes it", async () => {
    const { t, cookie, stream } = await live();
    t.upstream.expire(A);
    await stream.closed;
    await gone(t, cookie, "lease ended");
  });

  it("revoking the owner's token closes it", async () => {
    const { t, cookie, stream } = await live();
    await t.tokens.revoke(t.alice.token.id);
    await stream.closed;
    await gone(t, cookie, "owner token revoked or expired");
  });

  it("stopping the guard closes it, and its timers", async () => {
    const { t, stream } = await live();
    await t.close();
    await stream.closed;
    expect((await t.auditLines()).filter((l) => l.command === "share.revoke").map((l) => l.reason)).toEqual(["guard stopped"]);
    await until(() => t.upstream.streams.size === 0);
  });

  it("the owner's token expiring closes it", async () => {
    const { t, cookie, stream } = await live();
    const all = JSON.parse(await readFile(t.tokens.path, "utf8")) as Array<{ id: string; expiresAt: string }>;
    for (const token of all) if (token.id === t.alice.token.id) token.expiresAt = new Date(Date.now() - 1000).toISOString();
    await writeFile(t.tokens.path, JSON.stringify(all), { mode: 0o600 });
    await stream.closed;
    await gone(t, cookie, "owner token revoked or expired");
  });

  it("a Simlock that does not answer does not hold up the time limit or a token revoke", async () => {
    const timed = await live();
    timed.t.upstream.mode.leaseGet = "hang";
    // A check of the lease is now waiting for an answer that never comes.
    await new Promise((r) => setTimeout(r, 60));
    expect(timed.stream.isClosed()).toBe(false);
    timed.t.clock.now += 20 * MINUTE + 1000;
    await timed.stream.closed;
    await gone(timed.t, timed.cookie, "expired");

    const revoked = await live();
    revoked.t.upstream.mode.leaseGet = "hang";
    await new Promise((r) => setTimeout(r, 60));
    await revoked.t.tokens.revoke(revoked.t.alice.token.id);
    await revoked.stream.closed;
    await gone(revoked.t, revoked.cookie, "owner token revoked or expired");
  });

  it("a lease that cannot be checked ten times in a row ends its links", async () => {
    const { t, cookie, stream } = await live();
    const before = t.upstream.seen.length;
    t.upstream.mode.leaseGet = "error";
    await stream.closed;
    expect(t.upstream.seen.slice(before).filter((x) => x.method === "GET" && x.path === `/v1/leases/${A}`).length).toBeGreaterThanOrEqual(10);
    await gone(t, cookie, "lease could not be checked");
  });

  it("a lease read that answers 200 with no object counts as not checked", async () => {
    const { t, cookie, stream } = await live();
    const before = t.upstream.seen.length;
    t.upstream.mode.leaseGet = "null";
    await stream.closed;
    expect(t.upstream.seen.slice(before).filter((x) => x.method === "GET" && x.path === `/v1/leases/${A}`).length).toBeGreaterThanOrEqual(10);
    await gone(t, cookie, "lease could not be checked");
  });

  it("a token list that cannot be read cuts the stream instead of leaving it up", async () => {
    const { t, cookie, stream } = await live();
    await writeFile(t.tokens.path, "{ not json", { mode: 0o600 });
    await stream.closed;
    await gone(t, cookie, "owner token could not be checked");
  });

  it("a stream that Simlock ends reaches the browser whole and ends cleanly", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const { cookie } = await t.open((await t.share()).secret);
    t.upstream.mode.stream = "finite";
    const stream = await t.watch(cookie);
    expect(stream.status).toBe(200);
    await stream.closed;
    // The last bytes Simlock sent (its "ended" frame on a real host) arrive, and the response is complete.
    expect(stream.text()).toBe(`frame:${A};ended:${A};`);
    expect(stream.complete()).toBe(true);
    await until(async () => (await t.auditLines()).some((l) => l.command === "share.stream close"));
    // The session and its place are still there.
    t.upstream.mode.stream = "live";
    t.clock.now += 1000;
    const again = await t.watch(cookie);
    expect(again.status).toBe(200);
    again.stop();
  });

  it("a stream Simlock never answers is given up, and its place is free again", async () => {
    const t = await setup({}, {}, { shareOpenTimeoutMs: 150 });
    await t.allocate(t.alice.secret, A);
    const { cookie } = await t.open((await t.share()).secret);
    t.upstream.mode.stream = "hang";
    const started = Date.now();
    const stuck = await t.call("GET", "/view/stream", { cookie: cookie! });
    expect(stuck.status).toBe(502);
    expect(stuck.json()).toEqual({ error: "The live stream is not available on this host." });
    expect(Date.now() - started).toBeLessThan(3000);
    t.upstream.mode.stream = "live";
    t.clock.now += 1000;
    const again = await t.watch(cookie);
    expect(again.status).toBe(200);
    again.stop();
  });

  it("a viewer that stops reading is dropped after 30 seconds", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const { cookie } = await t.open((await t.share()).secret);
    t.upstream.mode.stream = "flood";
    // A client that takes the headers and then never reads: the guard's writes stop draining.
    const res = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port: t.port, method: "GET", path: "/view/stream", headers: { host: HOST, cookie: cookie!, "x-view-page": PAGE } }, resolve);
      req.on("error", reject);
      req.end();
    });
    res.on("error", () => undefined);
    res.pause();
    expect(res.statusCode).toBe(200);
    // Let the buffers between Simlock, the guard and this client fill.
    await new Promise((r) => setTimeout(r, 1500));
    expect(t.upstream.streams.size).toBe(1);
    t.clock.now += 29_000;
    await new Promise((r) => setTimeout(r, 100));
    expect(t.upstream.streams.size).toBe(1);
    t.clock.now += 2_000;
    await until(() => t.upstream.streams.size === 0);
    await until(async () => (await t.auditLines()).some((l) => l.command === "share.stream close"));
    res.destroy();
    // The link itself is still good.
    expect((await t.call("GET", "/view/api/status", { cookie: cookie! })).status).toBe(200);
  }, 15_000);

  it("a lease id that is released and leased again by someone else: the old session gets nothing of it", async () => {
    const { t, cookie, stream } = await live();
    expect((await t.release(t.alice.secret, A)).status).toBe(200);
    await stream.closed;
    expect((await t.allocate(t.mallory.secret, A)).status).toBe(200);
    t.clock.now += 5000;
    for (const path of ["/view/api/status", "/view/stream"]) expect((await t.call("GET", path, { cookie })).status, path).toBe(401);
    // Mallory's device was streamed to nobody: the one stream Simlock saw was Alice's, before the release.
    expect(t.upstream.seen.filter((x) => x.path.endsWith("/stream"))).toHaveLength(1);
    expect(t.upstream.streams.size).toBe(0);
    // And Mallory's own link works for Mallory's lease.
    const hers = await t.share({ token: t.mallory.secret });
    expect(hers.res.status).toBe(201);
  });

  it("a lease id whose allocate failed, then leased by someone else: a link made meanwhile is dead", async () => {
    const t = await setup();
    t.upstream.mode.allocate = "hold";
    const failing = t.allocate(t.alice.secret, A);
    await until(() => t.upstream.holding());
    // While the allocate runs the id is reserved for Alice, so she can make a link for it.
    const made = await t.share();
    expect(made.res.status).toBe(201);
    const { cookie } = await t.open(made.secret);
    t.upstream.refuseHeld();
    await failing;
    t.upstream.mode.allocate = "ok";
    expect((await t.allocate(t.mallory.secret, A)).status).toBe(200);
    for (const path of ["/view/api/status", "/view/stream"]) expect((await t.call("GET", path, { cookie: cookie! })).status, path).toBe(401);
    expect((await t.open(made.secret)).res.status).toBe(403);
    expect(t.upstream.seen.filter((x) => x.path.endsWith("/stream"))).toHaveLength(0);
    expect((await t.auditLines()).filter((l) => l.command === "share.revoke").map((l) => l.reason)).toEqual(["lease ended"]);
  });

  it("a viewer who leaves closes only their own stream", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share({ viewers: 2 });
    const one = await t.open(made.secret);
    const two = await t.open(made.secret);
    const first = await t.watch(one.cookie);
    const second = await t.watch(two.cookie);
    expect((await t.call("POST", "/view/api/logout", { cookie: one.cookie! })).status).toBe(200);
    await first.closed;
    await new Promise((r) => setTimeout(r, 40));
    expect(second.isClosed()).toBe(false);
    second.stop();
  });
});

describe("share links: what a browser is sent (MOCKED Simlock)", () => {
  const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
  const secure = (r: { headers: IncomingHttpHeaders }, what: string) => {
    expect(r.headers["content-security-policy"], what).toBe(CSP);
    expect(r.headers["referrer-policy"], what).toBe("no-referrer");
    expect(r.headers["x-content-type-options"], what).toBe("nosniff");
    expect(r.headers["cache-control"], what).toBe("no-store");
    expect(r.headers["x-frame-options"], what).toBe("DENY");
    expect(r.headers["strict-transport-security"], what).toMatch(/^max-age=\d+$/);
    expect(r.headers["cross-origin-resource-policy"], what).toBe("same-origin");
  };

  it("every /view answer carries the security headers, errors included", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share({ viewers: 2 });
    const opened = await t.open(made.secret);
    secure(opened.res, "open");
    const cookie = opened.cookie!;
    const answers: Array<[string, number, Answer | { headers: IncomingHttpHeaders }]> = [];
    const add = async (what: string, status: number, r: Promise<Answer>) => {
      const a = await r;
      expect(a.status, what).toBe(status);
      answers.push([what, status, a]);
    };
    await add("page", 200, t.call("GET", "/view/"));
    await add("script", 200, t.call("GET", "/view/view.js"));
    await add("style", 200, t.call("GET", "/view/view.css"));
    await add("status", 200, t.call("GET", "/view/api/status", { cookie }));
    await add("status without a session", 401, t.call("GET", "/view/api/status"));
    await add("stream without a session", 401, t.call("GET", "/view/stream"));
    await add("unknown path", 404, t.call("GET", "/view/nothing"));
    await add("bearer token", 401, t.call("GET", "/view/", { token: t.alice.secret }));
    await add("open, no origin", 403, t.call("POST", "/view/api/open", { origin: null, body: { s: made.secret } }));
    await add("open, bad body", 403, t.call("POST", "/view/api/open", { body: "{" }));
    await add("open, huge body", 403, t.call("POST", "/view/api/open", { body: { s: "x".repeat(5000) } }));
    await add("logout without a session", 401, t.call("POST", "/view/api/logout"));
    for (let i = 0; i < 3; i++) await t.open("tdv_nope");
    await add("rate limited", 429, t.call("POST", "/view/api/open", { body: { s: "tdv_nope" } }));
    await add("logout", 200, t.call("POST", "/view/api/logout", { cookie }));
    for (const [what, , a] of answers) secure(a, what);

    const stream = await t.watch((await t.open(made.secret)).cookie);
    expect(stream.status).toBe(200);
    secure(stream, "stream");
    expect(stream.headers["content-type"]).toBe("application/octet-stream");
    stream.stop();

    // With the switch off the 404 carries them too, all but one: a guard that does not serve share
    // links does not tell a browser to use https for this name for a year.
    const off = await setup({ shareLinks: false });
    for (const path of ["/view/", "/view/api/status", "/view/stream"]) {
      const refused = await off.call("GET", path);
      expect(refused.status).toBe(404);
      expect(refused.headers["strict-transport-security"], path).toBeUndefined();
      secure({ headers: { ...refused.headers, "strict-transport-security": "max-age=1" } }, `switch off: ${path}`);
    }
  });

  it("the page has no inline script or style, loads only its own two files, and holds no secret", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    const { cookie } = await t.open(made.secret);
    const page = await t.call("GET", "/view/");
    const script = await t.call("GET", "/view/view.js");
    const style = await t.call("GET", "/view/view.css");
    expect(page.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(script.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(style.headers["content-type"]).toBe("text/css; charset=utf-8");
    expect([page.text, script.text, style.text]).toEqual([SHARE_PAGE_HTML, SHARE_PAGE_JS, SHARE_PAGE_CSS]);

    // No inline script, no inline style, no event-handler attributes, nothing from another origin.
    expect([...page.text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => [m[0].slice(0, m[0].indexOf(">") + 1), m[1]])).toEqual([['<script src="/view/view.js">', ""]]);
    expect(page.text).not.toMatch(/<style\b/i);
    expect(page.text).not.toMatch(/\sstyle\s*=/i);
    expect(page.text).not.toMatch(/\son[a-z]+\s*=/i);
    expect([...page.text.matchAll(/(?:src|href)="([^"]*)"/g)].map((m) => m[1])).toEqual(["/view/view.css", "/view/view.js"]);
    for (const text of [page.text, script.text, style.text]) {
      expect(text).not.toMatch(/https?:\/\//);
      expect(text).not.toMatch(/tdv_[A-Za-z0-9_-]{8,}|tdg_|slk_/);
      for (const secret of [made.secret, made.hash, made.id, cookie!.split("=")[1]!, t.alice.secret, A]) expect(text).not.toContain(secret);
    }
    // The script parses, and never writes markup from a string.
    expect(() => new Script(script.text)).not.toThrow();
    expect(script.text).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);

    // The fixed notice is in the page itself, outside the canvas.
    expect(page.text).toContain("This is a test device. Do not type real passwords unless you own it.");
    expect(page.text.indexOf('id="notice"')).toBeLessThan(page.text.indexOf("<canvas"));
    expect(page.text).toMatch(/<button id="open"[^>]*hidden/);
    expect(page.text).toMatch(/<button id="leave"[^>]*hidden/);
  });

  it("the page is view-only: no input listeners, no keyboard, no socket; the secret is sent only after a press", () => {
    expect(SHARE_PAGE_JS).not.toMatch(/pointerdown|pointermove|pointerup|touchstart|mousedown|keydown|keyup|keypress|wheel|WebSocket|tabIndex|\/input|takeover|handback/);
    expect([...SHARE_PAGE_JS.matchAll(/addEventListener\("([a-z]+)"/g)].map((m) => m[1])).toEqual(["click", "click"]);
    // The exchange lives inside the Open button's click handler, and the fragment is removed after it.
    const press = SHARE_PAGE_JS.slice(SHARE_PAGE_JS.indexOf('openButton.addEventListener("click"'));
    expect(SHARE_PAGE_JS.indexOf("/view/api/open")).toBeGreaterThan(SHARE_PAGE_JS.indexOf('openButton.addEventListener("click"'));
    expect(SHARE_PAGE_JS.match(/\/view\/api\/open/g)).toHaveLength(1);
    expect(press).toContain('history.replaceState(null, "", "/view/")');
    // Its states: unsupported browser, link no longer valid, ended, left.
    for (const text of ["This browser cannot show the live view", "This link is no longer valid", "The live view ended", "You left the live view"]) expect(SHARE_PAGE_JS).toContain(text);
    // The decoder is the viewer's own, not a copy.
    expect(SHARE_PAGE_JS).toContain("new VideoDecoder(");
  });
});

describe("share links: the audit log (MOCKED Simlock)", () => {
  it("records create, open (allowed and refused), the stream and the revoke, and never a secret, hash or cookie", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const made = await t.share();
    const { cookie } = await t.open(made.secret);
    const spent = await t.open(made.secret);
    expect(spent.res.status).toBe(403);
    // Whoever holds a live link's secret is told that the link is full. Nobody else learns anything:
    // an unknown secret gets the plain answer, with no code.
    expect(JSON.parse(spent.res.text)).toEqual({ error: "This link is no longer valid.", code: "spent" });
    expect(spent.setCookie).toBeUndefined();
    const unknown = `tdv_${randomBytes(32).toString("base64url")}`;
    const miss = await t.open(unknown);
    expect(miss.res.status).toBe(403);
    expect(JSON.parse(miss.res.text)).toEqual({ error: "This link is no longer valid." });
    const stream = await t.watch(cookie);
    await until(() => stream.text().length > 20);
    stream.stop();
    await until(async () => (await t.auditLines()).some((l) => l.command === "share.stream close"));
    await t.call("DELETE", `/v1/leases/${A}/shares`, { token: t.alice.secret });

    const lines = (await t.auditLines()).filter((l) => l.command?.startsWith("share."));
    expect(lines.map((l) => [l.command!.replace(made.id, "<id>"), l.decision, l.client === made.id ? "<id>" : l.client === t.alice.token.id ? "<owner>" : l.client])).toEqual([
      ["share.create <id>", "allow", "<owner>"],
      ["share.open", "allow", "<id>"],
      ["share.open", "deny", "<id>"],
      ["share.open", "deny", undefined],
      ["share.stream open", "allow", "<id>"],
      ["share.stream close", "allow", "<id>"],
      ["share.revoke", "allow", "<id>"],
    ]);
    expect(lines[2]!.reason).toBe("spent");
    expect(lines[3]!.reason).toBe("unknown link");
    expect(lines[5]!.reason).toMatch(/^\d+ s, \d+ bytes$/);
    expect(Number(/(\d+) bytes/.exec(lines[5]!.reason!)![1])).toBeGreaterThan(20);
    expect(lines[6]!.reason).toBe("owner request");
    for (const l of lines.slice(1)) expect(l.leaseId ?? A).toBe(A);

    const text = await t.auditText();
    for (const secret of [made.secret, made.secret.slice(4), made.hash, unknown, cookie!.split("=")[1]!, t.alice.secret]) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/tdv_|__Host-td_view=/);
  });
});

describe("share links: requests without a session cannot fill the audit log (MOCKED Simlock, fake clock)", () => {
  it("a session that reconnects 30 times in 30 seconds writes one stream line of each kind, not 60", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const { cookie } = await t.open((await t.share()).secret);
    for (let i = 0; i < 30; i++) {
      t.clock.now += 1000;
      const stream = await t.watch(cookie);
      expect(stream.status, `reconnect ${i + 1}`).toBe(200);
      stream.stop();
      await until(() => t.upstream.streams.size === 0);
    }
    const lines = async () => (await t.auditLines()).filter((l) => l.command?.startsWith("share.stream")).map((l) => l.command);
    await until(async () => (await lines()).length >= 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(await lines()).toEqual(["share.stream open", "share.stream close"]);
    // A minute after the first, the next start and end are written again.
    t.clock.now += MINUTE;
    const later = await t.watch(cookie);
    later.stop();
    await until(async () => (await lines()).length >= 4);
    expect(await lines()).toEqual(["share.stream open", "share.stream close", "share.stream open", "share.stream close"]);
  });

  it("writes one line a minute for each kind of refusal, however many arrive", async () => {
    const t = await setup();
    const off = await setup({ shareLinks: false });
    for (let i = 0; i < 50; i++) {
      expect((await t.call("GET", "/view/stream")).status).toBe(401);
      expect((await t.call("GET", `/view/nothing-${i}`)).status).toBe(404);
      expect((await t.call("GET", "/view/", { token: "tdg_notatoken" })).status).toBe(401);
      expect((await off.call("GET", `/view/${i % 2 ? "" : "view.js"}`)).status).toBe(404);
    }
    const reasons = async (x: typeof t) => (await x.auditLines()).filter((l) => l.path.startsWith("/view")).map((l) => l.reason);
    expect((await reasons(t)).sort()).toEqual(["a token on a share-link route", "no session", "not a share-link route"]);
    expect(await reasons(off)).toEqual(["share links are off"]);
    // A minute later each kind is noted once more.
    t.clock.now += MINUTE + 1000;
    for (let i = 0; i < 5; i++) await t.call("GET", "/view/stream");
    expect((await reasons(t)).filter((r) => r === "no session")).toHaveLength(2);
  });
});

/**
 * The page's script run in a bare `vm` context with a stubbed document, location, history and fetch.
 * MOCKED: no browser, no DOM, no video decoder. It proves the order of the script's own requests and
 * which message it leaves, not how a browser renders or decodes anything.
 */
function runPage(o: { hash: string; answer: (path: string, init?: { method?: string; body?: string }) => { status: number; hang?: boolean; body?: unknown; breaks?: "after a frame" | "at once" } }) {
  const element = () => {
    const handlers: Record<string, () => unknown> = {};
    return { hidden: false, disabled: false, textContent: "", className: "", width: 0, height: 0, handlers, addEventListener: (type: string, fn: () => unknown) => void (handlers[type] = fn), getContext: () => ({ drawImage: () => undefined }) };
  };
  const elements: Record<string, ReturnType<typeof element>> = {};
  const calls: Array<{ path: string; method: string; body?: string }> = [];
  /** The page id each stream request carried. */
  const pageIds: Array<string | undefined> = [];
  /** Ends the stream the page is reading now, as a connection that closes. */
  let endStream: () => void = () => undefined;
  const location = { hash: o.hash };
  const fetchStub = async (path: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
    calls.push({ path, method: init?.method ?? "GET", ...(init?.body !== undefined ? { body: init.body } : {}) });
    if (path === "/view/stream") pageIds.push(init?.headers?.["X-View-Page"]);
    const a = o.answer(path, init);
    let cancel: () => void = () => undefined;
    let reads = 0;
    const read = (): Promise<{ done: boolean; value?: Uint8Array }> => {
      // One "alive" frame (length 1, tag 6), then the connection is lost.
      if (a.breaks === "after a frame" && reads++ === 0) return Promise.resolve({ done: false, value: new Uint8Array([0, 0, 0, 1, 6]) });
      if (a.breaks) return Promise.reject(new Error("connection lost"));
      return a.hang ? new Promise((r) => (endStream = cancel = () => r({ done: true }))) : Promise.resolve({ done: true });
    };
    return { status: a.status, ok: a.status >= 200 && a.status < 300, headers: { get: () => null }, json: async () => a.body ?? {}, body: { getReader: () => ({ read, cancel: async () => cancel() }) } };
  };
  const context = createContext({
    document: { getElementById: (id: string) => (elements[id] ??= element()) },
    window: { isSecureContext: true },
    location,
    history: { replaceState: () => void (location.hash = "") },
    fetch: fetchStub,
    crypto: webcrypto,
    performance: { now: () => Date.now() },
    setInterval: () => 0,
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    VideoDecoder: class {},
    console,
    Uint8Array,
    DataView,
    TextDecoder,
    JSON,
    Promise,
    Math,
    Number,
  });
  new Script(SHARE_PAGE_JS).runInContext(context);
  return { elements, calls, pageIds, endStream: () => endStream(), location, click: (id: string) => elements[id]!.handlers["click"]!() };
}
const settle = () => new Promise((r) => setTimeout(r, 30));

describe("share links: the page's script (MOCKED: a vm context with a stubbed document and fetch, no browser)", () => {
  const SECRET = `tdv_${"s".repeat(43)}`;

  it("says that a link is full when the host answers so, and that it is no longer valid otherwise", async () => {
    const refusedWith = async (body: unknown) => {
      const page = runPage({ hash: `#s=${SECRET}`, answer: () => ({ status: 403, body }) });
      await settle();
      await page.click("open");
      await settle();
      expect(page.elements["open"]!.hidden).toBe(true);
      expect(page.location.hash).toBe("");
      return page.elements["banner"]!.textContent;
    };
    expect(await refusedWith({ error: "This link is no longer valid.", code: "spent" })).toBe("This link has already been opened in the number of browsers it allows. Ask for a new one.");
    expect(await refusedWith({ error: "This link is no longer valid." })).toBe("This link is no longer valid. Ask for a new one.");
  });

  it("a link with a secret is opened as that link, even when this browser already has a session", async () => {
    // Every request would succeed: an earlier link's session is still in this browser.
    const page = runPage({ hash: `#s=${SECRET}`, answer: (path) => ({ status: 200, hang: path === "/view/stream" }) });
    await settle();
    // Nothing is asked before the person presses the button: no status probe that would show the old device.
    expect(page.calls).toEqual([]);
    expect(page.elements["open"]!.hidden).toBe(false);
    expect(page.location.hash).toBe(`#s=${SECRET}`);
    await page.click("open");
    await settle();
    expect(page.calls[0]).toEqual({ path: "/view/api/open", method: "POST", body: JSON.stringify({ s: SECRET }) });
    expect(page.calls[1]).toMatchObject({ path: "/view/stream", method: "GET" });
    expect(page.location.hash).toBe("");
    expect(page.elements["leave"]!.hidden).toBe(false);
    await page.click("leave");
  });

  it("without a secret it resumes a session that is still there, and says so when there is none", async () => {
    const resumed = runPage({ hash: "", answer: (path) => ({ status: 200, hang: path === "/view/stream" }) });
    await settle();
    expect(resumed.calls.map((c) => c.path)).toEqual(["/view/api/status", "/view/stream"]);
    await resumed.click("leave");
    const none = runPage({ hash: "", answer: () => ({ status: 401 }) });
    await settle();
    expect(none.calls.map((c) => c.path)).toEqual(["/view/api/status"]);
    expect(none.elements["banner"]!.textContent).toContain("This link is no longer valid");
  });

  it("Leave says 'You left', and the message stays when the session then reads as ended", async () => {
    let left = false;
    const page = runPage({
      hash: `#s=${SECRET}`,
      answer: (path) => {
        if (path === "/view/api/logout") left = true;
        // After logout every status read says the session is gone.
        if (path === "/view/api/status") return { status: left ? 401 : 200 };
        return { status: 200, hang: path === "/view/stream" };
      },
    });
    await settle();
    await page.click("open");
    await settle();
    const leaving = page.click("leave");
    // Said at once, before the logout request has been answered.
    expect(page.elements["banner"]!.textContent).toContain("You left the live view");
    await leaving;
    await settle();
    expect(page.calls.map((c) => c.path)).toContain("/view/api/logout");
    expect(page.elements["banner"]!.textContent).toContain("You left the live view");
    expect(page.elements["banner"]!.textContent).not.toContain("ended");
    expect(page.elements["screen"]!.hidden).toBe(true);
    expect(page.elements["leave"]!.hidden).toBe(true);
  });

  it("a second tab on the same link is told so, after one retry", async () => {
    const page = runPage({ hash: "", answer: (path) => ({ status: path === "/view/stream" ? 409 : 200 }) });
    await settle();
    await settle();
    expect(page.calls.filter((c) => c.path === "/view/stream")).toHaveLength(2);
    expect(page.elements["banner"]!.textContent).toBe("This link is already open in another tab.");
    expect(page.elements["screen"]!.hidden).toBe(true);
  });

  it("each page load sends its own id with every stream request", async () => {
    let streams = 0;
    const answer = (path: string) => (path === "/view/stream" ? (++streams % 2 === 1 ? { status: 200, breaks: "after a frame" as const } : { status: 200, hang: true }) : { status: 200 });
    const first = runPage({ hash: "", answer });
    await until(() => first.pageIds.length === 2);
    const second = runPage({ hash: "", answer });
    await until(() => second.pageIds.length === 2);
    expect(first.pageIds[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(first.pageIds[1]).toBe(first.pageIds[0]);
    expect(second.pageIds[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(second.pageIds[1]).toBe(second.pageIds[0]);
    expect(second.pageIds[0]).not.toBe(first.pageIds[0]);
    await first.click("leave");
    await second.click("leave");
  });

  it("a connection that breaks after showing frames is a reconnect, however often; one that never shows any gives up after five", async () => {
    let streams = 0;
    const showing = runPage({ hash: "", answer: (path) => (path === "/view/stream" ? (++streams <= 8 ? { status: 200, breaks: "after a frame" } : { status: 200, hang: true }) : { status: 200 }) });
    await until(() => streams === 9);
    await settle();
    expect(showing.elements["banner"]!.textContent).toContain("Live, view only");
    expect(showing.elements["screen"]!.hidden).toBe(false);
    await showing.click("leave");

    let dead = 0;
    const never = runPage({ hash: "", answer: (path) => (path === "/view/stream" ? (dead++, { status: 200, breaks: "at once" }) : { status: 200 }) });
    await until(() => never.elements["banner"]!.textContent.includes("The live view stopped"));
    expect(dead).toBe(5);
  });

  it("a tab whose session was replaced by another link in this browser stops, and never shows that link's device", async () => {
    const mine = "sh_aaaaaaaaaaaa";
    const stopped = "This tab stopped: another live view was opened in this browser. To watch this device again, ask for a new link.";
    for (const hash of [`#s=${SECRET}`, ""]) {
      // The browser's one cookie now belongs to another link, opened in another tab.
      let now = mine;
      let streams = 0;
      const page = runPage({
        hash,
        answer: (path) => {
          if (path === "/view/api/open") return { status: 200, body: { ok: true, share: mine } };
          if (path === "/view/api/status") return { status: 200, body: { live: true, share: now } };
          streams += 1;
          return { status: 200, hang: true };
        },
      });
      await settle();
      if (hash) await page.click("open");
      await until(() => streams === 1);
      expect(page.elements["banner"]!.textContent).toContain("Live, view only");
      now = "sh_bbbbbbbbbbbb";
      // This tab's stream ends (its own session is still there on the host, the cookie is not).
      page.endStream();
      await until(() => page.elements["banner"]!.textContent === stopped);
      await settle();
      expect(streams, hash).toBe(1);
      expect(page.elements["screen"]!.hidden).toBe(true);
      expect(page.elements["leave"]!.hidden).toBe(true);
    }
  });
});
