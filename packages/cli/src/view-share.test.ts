import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { TapdanceError, redactSecrets, type ViewerEndpoints } from "@tapdance/sdk";
import { createShare, listShares, shareModeOf, stopShares } from "./view-share.js";

/**
 * MOCKED host: `fetch` is a stub that records what the CLI sent and answers as a guard would. This
 * proves what `tapdance view --share`, `--list` and `--stop` send and how they read the answers, not
 * that a real guard or a real browser accepts the link.
 */
const LEASE = "0123456789abcdef0123456789abcdef";
const endpoints = (base = "https://m1.td.example.test"): ViewerEndpoints => ({
  streamUrl: `${base}/v1/leases/${LEASE}/stream`,
  inputUrl: `${base.replace(/^http/, "ws")}/v1/leases/${LEASE}/input`,
  headers: { Authorization: "Bearer test-guard-token" },
});

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}

function host(answer: (seen: Seen) => { status: number; body: unknown }) {
  const seen: Seen[] = [];
  const fetchImpl = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const entry: Seen = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: { ...(init?.headers as Record<string, string> | undefined) },
      ...(typeof init?.body === "string" ? { body: JSON.parse(init.body) as unknown } : {}),
    };
    seen.push(entry);
    const a = answer(entry);
    return new Response(JSON.stringify(a.body), { status: a.status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { seen, fetchImpl };
}

const created = (seen: Seen) => {
  const b = seen.body as { viewers?: number; ttlMinutes?: number };
  return {
    status: 201,
    body: { share: { id: "sh_0123456789ab", permission: "view", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:30:00.000Z", viewers: { used: 0, allowed: b.viewers ?? 1 }, sessions: [] } },
  };
};

const failure = async (p: Promise<unknown>): Promise<TapdanceError> => {
  try {
    await p;
  } catch (error) {
    expect(error).toBeInstanceOf(TapdanceError);
    return error as TapdanceError;
  }
  throw new Error("expected a refusal");
};

describe("tapdance view --share (MOCKED host)", () => {
  it("makes the secret here, sends only its SHA-256 and prints the link on the host's own https name", async () => {
    const h = host(created);
    const made = await createShare(endpoints(), {}, h.fetchImpl);
    const m = /^https:\/\/m1\.td\.example\.test\/view\/#s=(tdv_[A-Za-z0-9_-]{43})$/.exec(made.url);
    expect(m).not.toBeNull();
    const secret = m![1]!;
    expect(h.seen).toHaveLength(1);
    const sent = h.seen[0]!;
    expect(sent.method).toBe("POST");
    expect(sent.url).toBe(`https://m1.td.example.test/v1/leases/${LEASE}/shares`);
    expect(sent.headers["Authorization"]).toBe("Bearer test-guard-token");
    // The guard gets the hash and nothing it could turn back into the link.
    expect(sent.body).toEqual({ hash: createHash("sha256").update(secret).digest("hex"), permission: "view" });
    expect(JSON.stringify(sent)).not.toContain(secret);
    expect(made.share).toMatchObject({ id: "sh_0123456789ab", viewers: { used: 0, allowed: 1 } });
    // Every link is new.
    const again = await createShare(endpoints(), {}, h.fetchImpl);
    expect(again.url).not.toBe(made.url);
    // Anywhere but the one line that hands it over, the secret is redacted.
    expect(redactSecrets(`link ${made.url}`)).not.toContain(secret.slice(4));
  });

  it("passes --ttl and --viewers on, and keeps a port in the link", async () => {
    const h = host(created);
    const made = await createShare(endpoints("https://m1.td.example.test:8443"), { ttlMinutes: 15, viewers: 3 }, h.fetchImpl);
    expect(h.seen[0]!.body).toMatchObject({ ttlMinutes: 15, viewers: 3, permission: "view" });
    expect(made.url.startsWith("https://m1.td.example.test:8443/view/#s=tdv_")).toBe(true);
  });

  it.each([
    ["a device on this computer", "http://127.0.0.1:4310"],
    ["plain http on a private network", "http://100.74.77.19:4720"],
    ["plain http by name", "http://m1.td.example.test"],
    ["https on loopback", "https://localhost:4720"],
    ["https on a loopback address", "https://127.0.0.1"],
    ["https on IPv6 loopback", "https://[::1]:4720"],
    ["loopback with a trailing dot", "https://localhost."],
    ["a name under localhost with a trailing dot", "https://app.localhost.:4720"],
    ["loopback as an IPv4-mapped IPv6 address", "https://[::ffff:127.0.0.1]"],
    ["loopback as one number", "https://2130706433"],
    ["the unspecified address", "https://0.0.0.0"],
    ["the unspecified IPv6 address", "https://[::]"],
    ["a private address", "https://10.0.2.2:4720"],
    ["a home-network address", "https://192.168.1.20"],
    ["a link-local address", "https://169.254.10.1"],
    ["a tailnet address", "https://100.74.77.19"],
    ["a private IPv6 address", "https://[fd12:3456::1]"],
    ["a link-local IPv6 address", "https://[fe80::1]"],
  ])("refuses %s before anything is sent", async (_why, base) => {
    const h = host(created);
    for (const call of [createShare(endpoints(base), {}, h.fetchImpl), listShares(endpoints(base), h.fetchImpl), stopShares(endpoints(base), h.fetchImpl)]) {
      const e = await failure(call);
      expect(e.code).toBe("USAGE");
      expect(e.message).toContain("https");
    }
    expect(h.seen).toHaveLength(0);
  });

  it.each([
    ["a host name", "https://m1.td.example.test"],
    ["a tailnet name with a certificate", "https://m1.tail1234.ts.net"],
    ["a name with a trailing dot", "https://m1.td.example.test."],
    ["a public address", "https://203.0.113.9:8443"],
  ])("takes %s", async (_why, base) => {
    const h = host(created);
    const made = await createShare(endpoints(base), {}, h.fetchImpl);
    expect(made.url.startsWith(`${base}/view/#s=tdv_`)).toBe(true);
  });

  it("says so when the host's guard is older than share links", async () => {
    const h = host(() => ({ status: 404, body: { error: { code: "NOT_ALLOWED", message: "not an allowed route" } } }));
    for (const call of [createShare(endpoints(), {}, h.fetchImpl), listShares(endpoints(), h.fetchImpl), stopShares(endpoints(), h.fetchImpl)]) {
      const e = await failure(call);
      expect(e.code).toBe("NOT_SUPPORTED");
      expect(e.message).toBe("This host's guard does not have share links yet");
    }
  });

  it("a 404 that is not the guard's gets no advice about a guard", async () => {
    const plain = (async () => new Response("Not Found", { status: 404 })) as typeof fetch;
    const other = host(() => ({ status: 404, body: { error: { code: "NOT_FOUND", message: "no such page" } } }));
    for (const fetchImpl of [plain, other.fetchImpl]) {
      const e = await failure(createShare(endpoints(), {}, fetchImpl));
      expect(e.code).toBe("NOT_SUPPORTED");
      expect(e.message).toBe("This host does not serve share links");
      expect(`${e.message} ${e.hint ?? ""}`).not.toMatch(/guard|restart|newer/i);
    }
  });

  it("does not trust the host's answer: control characters are removed, a wrong shape and a huge body are refused", async () => {
    const share = (over: Record<string, unknown> = {}) => ({ id: "sh_0123456789ab", permission: "view", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:30:00.000Z", viewers: { used: 1, allowed: 2 }, sessions: [], ...over });
    // An address that would move the terminal's cursor or change its title.
    const hostile = host(() => ({ status: 200, body: { shares: [share({ id: "sh_\u001b[2Jx", sessions: [{ address: "198.51.100.7\u001b]0;owned\u0007\r\n\u009b31m", openedAt: "2026-01-01T00:01:00.000Z\u0000" }] })] } }));
    const listed = await listShares(endpoints(), hostile.fetchImpl);
    expect(JSON.stringify(listed)).not.toMatch(/\\u00[0-19][0-9a-f]|\\[rn]/);
    expect(listed[0]!.id).toBe("sh_ [2Jx");
    expect(listed[0]!.sessions[0]!.address).toBe("198.51.100.7 ]0;owned    31m");
    // The same for the words of a refusal.
    const refusal = host(() => ({ status: 403, body: { error: { code: "FORBIDDEN", message: "no\u001b[31m way\u0007" } } }));
    expect((await failure(listShares(endpoints(), refusal.fetchImpl))).message).toBe("no [31m way ");

    const shapes: Array<[string, unknown]> = [
      ["no viewers", { shares: [{ ...share(), viewers: undefined }] }],
      ["viewers as text", { shares: [share({ viewers: { used: "1", allowed: 2 } })] }],
      ["shares not a list", { shares: "none" }],
      ["no shares", {}],
      ["not an object", "ok"],
      ["another permission", { shares: [share({ permission: "control" })] }],
      ["an address that is not text", { shares: [share({ sessions: [{ address: { toString: 1 }, openedAt: "x" }] })] }],
    ];
    for (const [why, body] of shapes) {
      const e = await failure(listShares(endpoints(), host(() => ({ status: 200, body })).fetchImpl));
      expect(e.code, why).toBe("PROVIDER_UNAVAILABLE");
      expect(e.message, why).toBe("The device's host sent an answer this Tapdance cannot read");
    }
    expect((await failure(createShare(endpoints(), {}, host(() => ({ status: 201, body: {} })).fetchImpl))).message).toBe("The device's host sent an answer this Tapdance cannot read");
    expect((await failure(stopShares(endpoints(), host(() => ({ status: 200, body: { revoked: "all" } })).fetchImpl))).message).toBe("The device's host sent an answer this Tapdance cannot read");

    // 64 KB is far more than any answer; more is not read to the end.
    let pulled = 0;
    const endless = (async () =>
      new Response(new ReadableStream<Uint8Array>({ pull: (c) => (pulled++ < 10_000 ? c.enqueue(new Uint8Array(16 * 1024).fill(32)) : c.close()) }), { status: 200 })) as typeof fetch;
    const big = await failure(listShares(endpoints(), endless));
    expect(big.code).toBe("PROVIDER_UNAVAILABLE");
    expect(big.message).toBe("The device's host sent an answer that is too large");
    expect(pulled).toBeLessThan(20);
  });

  it("names the owner's switch when share links are off", async () => {
    const off = "Share links is disabled by the local policy (shareLinks); the host owner can set allow.shareLinks: true in ~/.tapdance/worker/policy.json";
    const h = host(() => ({ status: 403, body: { error: { code: "FORBIDDEN", message: off } } }));
    const e = await failure(createShare(endpoints(), {}, h.fetchImpl));
    expect(e.code).toBe("FORBIDDEN");
    expect(e.message).toContain("allow.shareLinks");
    expect(e.hint).toContain("allow.shareLinks");
  });

  it("passes the guard's other refusals on with their own words", async () => {
    const cases: Array<[number, string, string, string]> = [
      [403, "FORBIDDEN", "Share links need the live stream, and it is disabled by the local policy (streaming)", "FORBIDDEN"],
      [429, "NO_CAPACITY", "This lease already has 3 share links", "NO_CAPACITY"],
      [400, "USAGE", "viewers must be a whole number from 1 to 3", "USAGE"],
      [401, "UNAUTHENTICATED", "Missing, expired or revoked worker-guard token", "AUTH_FAILED"],
      [404, "UNKNOWN_LEASE", "No such lease for this token", "LEASE_LOST"],
      [502, "UPSTREAM_ERROR", "The worker's Simlock did not answer", "PROVIDER_UNAVAILABLE"],
    ];
    for (const [status, code, message, expected] of cases) {
      const h = host(() => ({ status, body: { error: { code, message } } }));
      const e = await failure(createShare(endpoints(), {}, h.fetchImpl));
      expect(e.code, message).toBe(expected);
      expect(e.message, message).toContain(message);
    }
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect((await failure(createShare(endpoints(), {}, down))).code).toBe("PROVIDER_UNREACHABLE");
  });

  it("--list reads this lease's links; --stop revokes them all", async () => {
    const share = { id: "sh_0123456789ab", permission: "view", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-01T00:30:00.000Z", viewers: { used: 1, allowed: 2 }, sessions: [{ address: "198.51.100.7", openedAt: "2026-01-01T00:01:00.000Z" }] };
    const h = host((seen) => (seen.method === "DELETE" ? { status: 200, body: { revoked: 2 } } : { status: 200, body: { shares: [share] } }));
    expect(await listShares(endpoints(), h.fetchImpl)).toEqual([share]);
    expect(await stopShares(endpoints(), h.fetchImpl)).toBe(2);
    expect(h.seen.map((s) => `${s.method} ${s.url}`)).toEqual([`GET https://m1.td.example.test/v1/leases/${LEASE}/shares`, `DELETE https://m1.td.example.test/v1/leases/${LEASE}/shares`]);
    for (const s of h.seen) {
      expect(s.headers["Authorization"]).toBe("Bearer test-guard-token");
      expect(s.body).toBeUndefined();
    }
  });

  it("reads the flags: one of --share, --stop, --list, with --ttl and --viewers only on --share", () => {
    expect(shareModeOf({})).toBeUndefined();
    expect(shareModeOf({ share: true })).toEqual({ mode: "share", options: {} });
    expect(shareModeOf({ share: true, ttl: "15", viewers: "2" })).toEqual({ mode: "share", options: { ttlMinutes: 15, viewers: 2 } });
    expect(shareModeOf({ stop: true })).toEqual({ mode: "stop" });
    expect(shareModeOf({ list: true })).toEqual({ mode: "list" });
    const bad: Array<Parameters<typeof shareModeOf>[0]> = [
      { share: true, stop: true },
      { stop: true, list: true },
      { share: true, list: true },
      { ttl: "15" },
      { viewers: "2" },
      { stop: true, ttl: "15" },
      { list: true, viewers: "2" },
      { share: true, ttl: "0" },
      { share: true, ttl: "1.5" },
      { share: true, ttl: "soon" },
      { share: true, ttl: "241" },
      { share: true, viewers: "0" },
      { share: true, viewers: "4" },
      { share: true, viewers: "two" },
      { share: true, host: "127.0.0.1" },
      { stop: true, port: "8080" },
      { list: true, tailscale: true },
      { share: true, allowHost: ["x"] },
    ];
    for (const o of bad) {
      let thrown: unknown;
      try {
        shareModeOf(o);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, JSON.stringify(o)).toBeInstanceOf(TapdanceError);
      expect((thrown as TapdanceError).code, JSON.stringify(o)).toBe("USAGE");
    }
  });
});
