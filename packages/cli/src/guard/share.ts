import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { MAX_LEASE_MINUTES, hashSecret, sameHash, type AuditEntry } from "./policy.js";
import { SHARE_PAGE_CSS, SHARE_PAGE_HTML, SHARE_PAGE_JS } from "./share-page.js";

/**
 * Share links: a view-only page for one lease's live stream, served by the guard under `/view/` to
 * whoever holds a link the lease's owner made (`tapdance view --share`).
 *
 * - The owner's computer makes the secret (`tdv_…`) and registers its SHA-256 through `/v1`. The guard
 *   never sees the secret until a browser presents it, and keeps shares in memory only.
 * - A browser exchanges the secret for a session cookie. That session is not a guard token: it is
 *   looked up only here, and nothing under `/v1` reads cookies. It reaches the page, its status, the
 *   stream of the share's own lease and logout. The lease never comes from the browser.
 * - A share dies with its lease, its owner's token, its time limit, a revoke, or the guard; its open
 *   streams are closed in the same step.
 */

export const SHARE_COOKIE = "__Host-td_view";

export const SHARE_LIMITS = {
  /** Shares of one lease that still have a place for a browser, at once. */
  activePerLease: 3,
  /** Shares one guard token may make in an hour. */
  createdPerHour: 10,
  defaultTtlMinutes: 30,
  /** Browsers one link admits, at most. */
  maxViewers: 3,
  /** A link nobody opened dies after this long. */
  unopenedMs: 10 * 60_000,
  /** Streams of one lease that are open at once, across its links. */
  streamsPerLease: 3,
  /** One session starts a stream at most this often. */
  streamStartMs: 1000,
  /** A viewer whose connection takes no bytes for this long is dropped. */
  stalledMs: 30_000,
  /** Lease checks in a row that Simlock may leave unanswered before the lease's links end. */
  uncheckedLease: 10,
  /** Wrong secrets in `failedWindowMs`, per address and for the whole guard, before more of them get 429. */
  failedPerAddress: 5,
  failedPerGuard: 30,
  failedWindowMs: 60_000,
} as const;

/** `tdv_` and 32 random bytes as base64url. */
const SECRET = /^tdv_[A-Za-z0-9_-]{43}$/;
const SESSION = /^[A-Za-z0-9_-]{43}$/;
/** The id the page's script makes once per page load: 16 random bytes as hex. */
const PAGE = /^[0-9a-f]{32}$/;
const HOST = /^[a-z0-9.:[\]-]{1,255}$/;

/** On every answer under `/view/`, errors included. No inline script or style; nothing from or for elsewhere. */
export const SHARE_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Resource-Policy": "same-origin",
};

/**
 * One message for every refused link: a browser cannot tell unknown from expired or revoked. The one
 * exception carries the code "spent" beside it: a link that is live and full, said only to a request
 * that presented that link's own secret.
 */
const INVALID = "This link is no longer valid.";
const ENDED = "This live view has ended.";

/** Why a share stopped existing. */
type Cause = "expired" | "not opened within 10 minutes" | "owner request" | "lease released" | "lease ended" | "lease could not be checked" | "owner token revoked or expired" | "owner token could not be checked" | "guard stopped";

interface StreamHandle {
  close: () => void;
  /** Since when the viewer's connection has taken no bytes. */
  stalledAt?: number;
}

interface Session {
  /** SHA-256 of the cookie's value. */
  digest: string;
  stream?: StreamHandle;
  /** When this session last started a stream. */
  lastStreamAt?: number;
  /** The page load that has this session's stream: the newest one that asked. */
  page?: string;
  /** Page loads a newer one replaced (the last few): they do not get the stream back. */
  replaced: string[];
  /** When a stream start and a stream end of this session were last written to the audit log. */
  openNotedAt?: number;
  closeNotedAt?: number;
}

interface Share {
  id: string;
  /** SHA-256 of the link's secret, as hex. */
  hash: string;
  leaseId: string;
  /** The guard token id that made it. */
  owner: string;
  /** The Host header it was made under: the only name its page and API answer to. */
  host: string;
  createdAt: number;
  expiresAt: number;
  viewers: number;
  used: number;
  /** Each browser that opened it: the address and when. */
  opens: Array<{ address: string; at: number }>;
  sessions: Session[];
  gone?: Cause;
}

export interface ShareView {
  id: string;
  permission: "view";
  createdAt: string;
  expiresAt: string;
  viewers: { used: number; allowed: number };
  sessions: Array<{ address: string; openedAt: string }>;
}

export type ShareCreated = { ok: true; share: ShareView } | { ok: false; status: number; code: string; message: string; reason: string };

export interface ShareDeps {
  /** `allow.shareLinks` and `allow.streaming` in the host's policy. Off: nothing under `/view/` exists. */
  enabled: boolean;
  now: () => number;
  audit: (entry: AuditEntry) => Promise<void>;
  /** The guard token id that owns this lease now. */
  ownerOf: (leaseId: string) => string | undefined;
  /** Whether this guard token still exists, is not revoked or expired, and may stream. */
  ownerMayStream: (tokenId: string) => Promise<boolean>;
  /** What Simlock says about the lease. "unknown": it did not answer in time, or not with a yes or a no. */
  leaseState: (leaseId: string) => Promise<"live" | "over" | "unknown">;
  /** The lease's stream from the local Simlock, with the guard's own credential. */
  openStream: (leaseId: string, signal: AbortSignal) => Promise<Response>;
  /** How often shares are checked against their time limits, their lease and their owner's token. */
  sweepMs: number;
  /** How long Simlock has to start answering a stream request. */
  openTimeoutMs: number;
  log?: (m: string) => void;
}

export function createShareLinks(deps: ShareDeps) {
  const { now } = deps;
  const shares = new Map<string, Share>();
  /** Shares that ended, by hash: so a late open is refused with its reason in the audit log. */
  const ended = new Map<string, { id: string; leaseId: string; cause: Cause; at: number }>();
  /** When each share was made and by which token, for the hourly limit. */
  let created: Array<{ at: number; owner: string }> = [];
  /** Wrong secrets inside the window, oldest first. */
  let failures: Array<{ at: number; address: string }> = [];
  /** When each kind of repeated refusal was last written to the audit log. */
  const noted = new Map<string, number>();
  /** Lease checks in a row that got no answer, by lease. */
  const unchecked = new Map<string, number>();

  const iso = (ms: number) => new Date(ms).toISOString();
  const view = (s: Share): ShareView => ({
    id: s.id,
    permission: "view",
    createdAt: iso(s.createdAt),
    expiresAt: iso(s.expiresAt),
    viewers: { used: s.used, allowed: s.viewers },
    sessions: s.opens.map((o) => ({ address: o.address, openedAt: iso(o.at) })),
  });
  const streamsOf = (leaseId: string) => [...shares.values()].filter((s) => s.leaseId === leaseId).reduce((n, s) => n + s.sessions.filter((x) => x.stream).length, 0);
  /** A late open's audit reason. */
  const lateReason = (cause: Cause) => (cause === "expired" || cause === "not opened within 10 minutes" ? cause : `revoked: ${cause}`);

  /**
   * A refusal anyone can cause again and again (no session, a wrong path, a spent link): written to the
   * audit log once a minute for each kind, so such requests cannot fill it.
   */
  const auditOnce = async (kind: string, entry: AuditEntry) => {
    if (now() - (noted.get(kind) ?? Number.NEGATIVE_INFINITY) < 60_000) return;
    noted.set(kind, now());
    await deps.audit(entry);
  };

  /**
   * Ends a share: closes its streams now, forgets its sessions, and records why. Everything but the
   * audit line happens before the first await, so a caller need not wait for it.
   */
  const drop = async (share: Share, cause: Cause, where: { method: string; path: string }) => {
    if (share.gone) return;
    share.gone = cause;
    shares.delete(share.id);
    for (const session of share.sessions.splice(0)) session.stream?.close();
    ended.set(share.hash, { id: share.id, leaseId: share.leaseId, cause, at: now() });
    while (ended.size > 64) ended.delete(ended.keys().next().value!);
    await deps.audit({ client: share.id, method: where.method, path: where.path, command: "share.revoke", decision: "allow", reason: cause, leaseId: share.leaseId });
  };
  const TIMER = { method: "TIMER", path: "share" };

  /** A share past its time limit, one nobody opened in time, or one whose lease has another owner now. */
  const lapsed = (share: Share): Cause | undefined =>
    now() >= share.expiresAt
      ? "expired"
      : share.used === 0 && now() - share.createdAt >= SHARE_LIMITS.unopenedMs
        ? "not opened within 10 minutes"
        : deps.ownerOf(share.leaseId) !== share.owner
          ? "lease ended"
          : undefined;

  /** Why the owner's token no longer carries a share, if it does not. A token list that cannot be read is a no. */
  const tokenCause = async (owner: string): Promise<Cause | undefined> => {
    try {
      return (await deps.ownerMayStream(owner)) ? undefined : "owner token revoked or expired";
    } catch {
      return "owner token could not be checked";
    }
  };

  /** Checks one share against its limits, its lease's owner and its owner's token. False: it was just ended. */
  const alive = async (share: Share, where: { method: string; path: string }): Promise<boolean> => {
    const cause = lapsed(share) ?? (await tokenCause(share.owner));
    if (cause) {
      await drop(share, cause, where);
      return false;
    }
    return !share.gone;
  };

  /**
   * Every check that needs no answer from Simlock: time limits, the lease's owner, stalled viewers and
   * the owner's token. The first three end before the first await, so nothing slow can hold them up.
   */
  const timePass = async () => {
    for (const [kind, at] of noted) if (now() - at >= 60_000) noted.delete(kind);
    for (const [hash, e] of ended) if (now() - e.at > MAX_LEASE_MINUTES * 60_000) ended.delete(hash);
    const dropping: Array<Promise<void>> = [];
    for (const share of [...shares.values()]) {
      const cause = lapsed(share);
      if (cause) {
        dropping.push(drop(share, cause, TIMER));
        continue;
      }
      for (const session of share.sessions) {
        const stalledAt = session.stream?.stalledAt;
        if (stalledAt !== undefined && now() - stalledAt >= SHARE_LIMITS.stalledMs) session.stream!.close();
      }
    }
    await Promise.all(dropping);
    const owners = new Map<string, Cause | undefined>();
    for (const share of [...shares.values()]) {
      if (!owners.has(share.owner)) owners.set(share.owner, await tokenCause(share.owner));
      const cause = owners.get(share.owner);
      if (cause) await drop(share, cause, TIMER);
    }
  };

  /** Asks Simlock about each lease that has a share. One round at a time; each lease on its own. */
  let checkingLeases = false;
  const leasePass = async () => {
    if (checkingLeases) return;
    checkingLeases = true;
    try {
      const leases = new Set([...shares.values()].map((s) => s.leaseId));
      for (const leaseId of unchecked.keys()) if (!leases.has(leaseId)) unchecked.delete(leaseId);
      await Promise.all(
        [...leases].map(async (leaseId) => {
          const state = await deps.leaseState(leaseId);
          if (state === "live") unchecked.delete(leaseId);
          else if (state === "over") {
            unchecked.delete(leaseId);
            await endLease(leaseId, "lease ended");
          } else {
            // No answer is not a yes: a few in a row and the lease's links end.
            const misses = (unchecked.get(leaseId) ?? 0) + 1;
            unchecked.set(leaseId, misses);
            if (misses >= SHARE_LIMITS.uncheckedLease) {
              unchecked.delete(leaseId);
              await endLease(leaseId, "lease could not be checked");
            }
          }
        }),
      );
    } finally {
      checkingLeases = false;
    }
  };
  const failed = (error: unknown) => deps.log?.(`share links: check failed: ${(error as Error).message}`);
  const timer = deps.enabled
    ? setInterval(() => {
        void timePass().catch(failed);
        void leasePass().catch(failed);
      }, deps.sweepMs)
    : undefined;
  timer?.unref();

  // ---------------------------------------------------------------- the owner's side (called from /v1)

  /** Registers a link by the SHA-256 of its secret. `owner` already proved it owns `leaseId`. */
  const create = async (owner: string, leaseId: string, hostHeader: string, body: unknown): Promise<ShareCreated> => {
    const refuse = (status: number, code: string, message: string, reason = message): ShareCreated => ({ ok: false, status, code, message, reason });
    if (body === null || typeof body !== "object" || Array.isArray(body)) return refuse(400, "USAGE", "A share needs a JSON body with the hash of the link's secret");
    const b = body as Record<string, unknown>;
    // View only. Anything else is refused rather than quietly downgraded.
    if ("permission" in b && b["permission"] !== "view") return refuse(400, "USAGE", 'This guard makes view-only links: permission must be "view"', "permission other than view");
    const hash = typeof b["hash"] === "string" && /^[0-9a-fA-F]{64}$/.test(b["hash"]) ? b["hash"].toLowerCase() : undefined;
    if (!hash) return refuse(400, "USAGE", "hash must be the SHA-256 of the link's secret, as 64 hex characters", "bad hash");
    const viewers = b["viewers"] ?? 1;
    if (typeof viewers !== "number" || !Number.isInteger(viewers) || viewers < 1 || viewers > SHARE_LIMITS.maxViewers) {
      return refuse(400, "USAGE", `viewers must be a whole number from 1 to ${SHARE_LIMITS.maxViewers}`, "bad viewers");
    }
    const ttl = b["ttlMinutes"] ?? SHARE_LIMITS.defaultTtlMinutes;
    if (typeof ttl !== "number" || !Number.isInteger(ttl) || ttl < 1) return refuse(400, "USAGE", "ttlMinutes must be a whole number of minutes, 1 or more", "bad ttl");
    const host = hostHeader.trim().toLowerCase();
    if (!HOST.test(host)) return refuse(400, "USAGE", "A share is made under the host name its link will use; this request has no usable Host header", "bad host");

    await Promise.all([...shares.values()].map((share) => (lapsed(share) ? drop(share, lapsed(share)!, TIMER) : undefined)));
    for (const known of [...[...shares.values()].map((s) => s.hash), ...ended.keys()]) {
      if (sameHash(known, hash)) return refuse(409, "FORBIDDEN", "This secret was already used for a share link: make a new one", "hash already used");
    }
    // A link whose places are all taken admits nobody else, so it does not count.
    if ([...shares.values()].filter((s) => s.leaseId === leaseId && s.used < s.viewers).length >= SHARE_LIMITS.activePerLease) {
      return refuse(429, "NO_CAPACITY", `This lease already has ${SHARE_LIMITS.activePerLease} share links that can still be opened; stop them first (tapdance view --stop), or wait until one is used or ends`, "share limit for the lease");
    }
    created = created.filter((c) => now() - c.at < 3_600_000);
    if (created.filter((c) => c.owner === owner).length >= SHARE_LIMITS.createdPerHour) {
      return refuse(429, "NO_CAPACITY", `This token has made ${SHARE_LIMITS.createdPerHour} share links in the last hour; try again later`, "hourly share limit");
    }
    const share: Share = {
      id: `sh_${randomBytes(6).toString("hex")}`,
      hash,
      leaseId,
      owner,
      host,
      createdAt: now(),
      expiresAt: now() + Math.min(ttl, MAX_LEASE_MINUTES) * 60_000,
      viewers,
      used: 0,
      opens: [],
      sessions: [],
    };
    shares.set(share.id, share);
    created.push({ at: now(), owner });
    return { ok: true, share: view(share) };
  };

  const list = async (leaseId: string): Promise<ShareView[]> => {
    const out: ShareView[] = [];
    for (const share of [...shares.values()]) {
      if (share.leaseId !== leaseId) continue;
      const cause = lapsed(share);
      if (cause) await drop(share, cause, TIMER);
      else out.push(view(share));
    }
    return out;
  };

  /** Ends every share of a lease, closing their streams. Returns how many there were. */
  async function endLease(leaseId: string, cause: Cause, where = TIMER): Promise<number> {
    const mine = [...shares.values()].filter((s) => s.leaseId === leaseId);
    await Promise.all(mine.map((share) => drop(share, cause, where)));
    return mine.length;
  }

  // ---------------------------------------------------------------- the browser's side (/view/*)

  const reply = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => {
    if (res.headersSent || res.destroyed) {
      res.end();
      return;
    }
    const text = typeof body === "string" ? body : JSON.stringify(body);
    res.writeHead(status, { ...SHARE_HEADERS, "Content-Type": "application/json", ...extra });
    res.end(text);
  };

  const hostOf = (req: IncomingMessage) => (req.headers.host ?? "").trim().toLowerCase();

  /** The browser's own word on where a request comes from. Absent (not a browser, or an old one) passes. */
  const sameSite = (req: IncomingMessage): boolean => {
    const site = req.headers["sec-fetch-site"];
    return site === undefined || site === "same-origin";
  };

  /** A POST the page itself made: its Origin is this host over https, and the browser calls it same-origin. */
  const sameOrigin = (req: IncomingMessage): boolean => {
    const host = hostOf(req);
    const origin = req.headers.origin;
    return host !== "" && typeof origin === "string" && origin.toLowerCase() === `https://${host}` && sameSite(req);
  };

  /**
   * Who is asking, for the wrong-secret limit and the owner's list. Behind the TLS proxy on this
   * machine the peer is loopback and the proxy's X-Forwarded-For names the browser. A local process
   * (an app in the emulator) can invent that header, which is why the limit for the whole guard exists.
   */
  const addressOf = (req: IncomingMessage): string => {
    const peer = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    const forwarded = req.headers["x-forwarded-for"];
    const last = (Array.isArray(forwarded) ? forwarded.join(",") : (forwarded ?? "")).split(",").pop()!.trim();
    return (peer === "127.0.0.1" || peer === "::1") && isIP(last) ? last : peer || "unknown";
  };

  const sessionOf = (req: IncomingMessage): { share: Share; session: Session } | undefined => {
    const value = (req.headers.cookie ?? "").split(/;\s*/).find((c) => c.startsWith(`${SHARE_COOKIE}=`))?.slice(SHARE_COOKIE.length + 1) ?? "";
    if (!SESSION.test(value)) return undefined;
    const digest = hashSecret(value);
    for (const share of shares.values()) for (const session of share.sessions) if (sameHash(session.digest, digest)) return { share, session };
    return undefined;
  };

  /** A small request body as text; undefined when it is larger than `limit`. */
  const readSmall = (req: IncomingMessage, limit: number) =>
    new Promise<string | undefined>((resolve) => {
      let data = "";
      let size = 0;
      req.on("data", (c: Buffer) => {
        size += c.length;
        if (size <= limit) data += c.toString("utf8");
        else if (size > 64 * 1024) req.destroy();
      });
      req.on("end", () => resolve(size > limit ? undefined : data));
      req.on("error", () => resolve(undefined));
      req.on("close", () => resolve(undefined));
    });

  const open = async (req: IncomingMessage, res: ServerResponse) => {
    const where = { method: "POST", path: "/view/api/open" };
    const address = addressOf(req);
    const text = Number(req.headers["content-length"] ?? "0") > 1024 ? undefined : await readSmall(req, 1024);
    let secret: unknown;
    try {
      secret = (JSON.parse(text ?? "") as { s?: unknown } | null)?.s;
    } catch {
      secret = undefined;
    }
    const digest = typeof secret === "string" && SECRET.test(secret) ? hashSecret(secret) : undefined;
    // The secret alone names the share; the lease comes from the share, never from the request.
    const share = digest === undefined ? undefined : [...shares.values()].find((s) => sameHash(s.hash, digest));

    if (share) {
      // A secret that matches a live link is looked at before any limit on wrong ones, so nobody can
      // keep a link's holder out by sending junk. Its own refusals are not wrong guesses either.
      const refuse = async (reason: string, code?: "spent") => {
        await auditOnce(`open ${share.id} ${reason}`, { client: share.id, leaseId: share.leaseId, ...where, command: "share.open", decision: "deny", reason });
        reply(res, 403, code ? { error: INVALID, code } : { error: INVALID });
      };
      if (!sameOrigin(req)) return refuse("not a same-origin request from this host's page");
      if (hostOf(req) !== share.host) return refuse("wrong host");
      if (!(await alive(share, where))) return refuse(lateReason(share.gone ?? "expired"));
      // Counted and taken with no await in between, so two browsers cannot both take the last place.
      if (share.used >= share.viewers) return refuse("spent", "spent");
      share.used++;
      const id = randomBytes(32).toString("base64url");
      share.sessions.push({ digest: hashSecret(id), replaced: [] });
      share.opens.push({ address, at: now() });
      await deps.audit({ client: share.id, ...where, command: "share.open", decision: "allow", leaseId: share.leaseId });
      // The link's id opens nothing. The page keeps it to notice that this browser's one cookie has
      // become another link's.
      return reply(res, 200, { ok: true, share: share.id }, { "Set-Cookie": `${SHARE_COOKIE}=${id}; Secure; HttpOnly; SameSite=Strict; Path=/` });
    }

    // A miss: no live link has this secret. These are what the limits count.
    failures = failures.filter((f) => now() - f.at < SHARE_LIMITS.failedWindowMs);
    if (failures.length >= SHARE_LIMITS.failedPerGuard || failures.filter((f) => f.address === address).length >= SHARE_LIMITS.failedPerAddress) {
      await auditOnce("too many failed opens", { ...where, command: "share.open", decision: "deny", reason: "too many failed opens" });
      return reply(res, 429, { error: "Too many attempts. Try again in a minute." }, { "Retry-After": "60" });
    }
    failures.push({ at: now(), address });
    const late = digest === undefined ? undefined : [...ended].find(([hash]) => sameHash(hash, digest))?.[1];
    const reason = !sameOrigin(req) ? "not a same-origin request from this host's page" : digest === undefined ? "malformed secret" : late ? lateReason(late.cause) : "unknown link";
    await deps.audit({ ...(late ? { client: late.id, leaseId: late.leaseId } : {}), ...where, command: "share.open", decision: "deny", reason });
    reply(res, 403, { error: INVALID });
  };

  const status = async (req: IncomingMessage, res: ServerResponse) => {
    const found = sessionOf(req);
    if (!found) return reply(res, 401, { error: ENDED });
    if (hostOf(req) !== found.share.host || !sameSite(req)) return reply(res, 403, { error: ENDED });
    if (!(await alive(found.share, { method: "GET", path: "/view/api/status" }))) return reply(res, 401, { error: ENDED });
    reply(res, 200, { live: true, expiresAt: iso(found.share.expiresAt), share: found.share.id });
  };

  const stream = async (req: IncomingMessage, res: ServerResponse) => {
    const where = { method: "GET", path: "/view/stream" };
    const found = sessionOf(req);
    if (!found) {
      await auditOnce("stream: no session", { ...where, command: "share.stream", decision: "deny", reason: "no session" });
      return reply(res, 401, { error: ENDED });
    }
    const { share, session } = found;
    const entry = { client: share.id, ...where, leaseId: share.leaseId };
    const deny = (reason: string) => auditOnce(`stream ${share.id} ${reason}`, { ...entry, command: "share.stream", decision: "deny", reason });
    if (hostOf(req) !== share.host) {
      await deny("wrong host");
      return reply(res, 403, { error: ENDED });
    }
    // The page's own fetch is same-origin. A page on another host of the same site is not.
    if (!sameSite(req)) {
      await deny("not a same-origin request");
      return reply(res, 403, { error: ENDED });
    }
    if (!(await alive(share, where)) || !share.sessions.includes(session)) return reply(res, 401, { error: ENDED });
    const page = req.headers["x-view-page"];
    if (typeof page !== "string" || !PAGE.test(page)) return reply(res, 400, { error: "Reload the page, then try again." });
    // One stream a session, and the newest page load has it. A reload, or a reconnect after a
    // connection that died without closing, therefore gets in; a page that a newer one replaced is
    // told so and does not take the stream back, so two tabs do not take turns for ever.
    if (session.replaced.includes(page)) return reply(res, 409, { error: "This link is already open in another tab." });
    if (session.lastStreamAt !== undefined && now() - session.lastStreamAt < SHARE_LIMITS.streamStartMs) {
      return reply(res, 429, { error: "Wait a second, then try again." }, { "Retry-After": "1" });
    }
    if (session.page !== undefined && session.page !== page) {
      session.replaced.push(session.page);
      if (session.replaced.length > 8) session.replaced.shift();
    }
    session.page = page;
    session.stream?.close();
    if (streamsOf(share.leaseId) >= SHARE_LIMITS.streamsPerLease) {
      await deny("viewer limit");
      return reply(res, 429, { error: `This device already has ${SHARE_LIMITS.streamsPerLease} viewers.` }, { "Retry-After": "30" });
    }
    const abort = new AbortController();
    const startedAt = now();
    let bytes = 0;
    let body: Readable | undefined;
    let opened = false;
    let closed = false;
    // The one way this stream ends, whoever ends it: the viewer, Simlock, or the share going away.
    // A response that was written out whole is left to end; anything else is cut.
    const handle: StreamHandle = {
      close: () => {
        if (closed) return;
        closed = true;
        if (session.stream === handle) delete session.stream;
        abort.abort();
        body?.destroy();
        if (opened) {
          if (!res.writableFinished) res.destroy();
          // Once a minute for a session, like its start: a page that reconnects all day cannot fill the log.
          if (now() - (session.closeNotedAt ?? Number.NEGATIVE_INFINITY) >= 60_000) {
            session.closeNotedAt = now();
            void deps.audit({ ...entry, command: "share.stream close", decision: "allow", reason: `${Math.max(0, Math.round((now() - startedAt) / 1000))} s, ${bytes} bytes` });
          }
        }
      },
    };
    // Taken before the first await, so the limits count streams that are still connecting.
    session.stream = handle;
    session.lastStreamAt = startedAt;
    res.once("close", handle.close);
    // Simlock gets a fixed time to start answering; after that the stream itself may run for as long
    // as the share lasts.
    const openTimer = setTimeout(() => abort.abort(), deps.openTimeoutMs);
    openTimer.unref();
    let upstream: Response | undefined;
    try {
      upstream = await deps.openStream(share.leaseId, abort.signal);
    } catch {
      upstream = undefined;
    } finally {
      clearTimeout(openTimer);
    }
    if (closed || share.gone) {
      handle.close();
      await upstream?.body?.cancel().catch(() => undefined);
      return reply(res, 401, { error: ENDED });
    }
    if (!upstream?.ok || !upstream.body) {
      handle.close();
      await upstream?.body?.cancel().catch(() => undefined);
      await deny(`stream unavailable (${upstream?.status ?? "no answer"})`);
      return reply(res, 502, { error: "The live stream is not available on this host." });
    }
    opened = true;
    res.writeHead(200, { ...SHARE_HEADERS, "Content-Type": "application/octet-stream", "X-Accel-Buffering": "no" });
    const source = Readable.fromWeb(upstream.body as never);
    body = source;
    source.on("data", (chunk: Buffer) => {
      bytes += chunk.length;
      // A viewer that takes no bytes stops the relay for itself, and the clock on it starts.
      if (!res.write(chunk)) {
        source.pause();
        handle.stalledAt ??= now();
      }
    });
    res.on("drain", () => {
      delete handle.stalledAt;
      source.resume();
    });
    source.on("error", handle.close);
    // Simlock ended the stream itself: its last bytes still go out, then the response ends.
    source.once("end", () => {
      if (closed) return;
      if (res.writableLength > 0) handle.stalledAt ??= now();
      res.end();
    });
    res.once("finish", handle.close);
    if (now() - (session.openNotedAt ?? Number.NEGATIVE_INFINITY) >= 60_000) {
      session.openNotedAt = now();
      await deps.audit({ ...entry, command: "share.stream open", decision: "allow" });
    }
  };

  const logout = async (req: IncomingMessage, res: ServerResponse) => {
    if (!sameOrigin(req)) return reply(res, 403, { error: "Refused." });
    const found = sessionOf(req);
    if (!found) return reply(res, 401, { error: ENDED });
    if (hostOf(req) !== found.share.host) return reply(res, 403, { error: ENDED });
    found.share.sessions = found.share.sessions.filter((s) => s !== found.session);
    found.session.stream?.close();
    reply(res, 200, { ok: true }, { "Set-Cookie": `${SHARE_COOKIE}=; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` });
  };

  /** Answers every request under `/view`. It never throws and never hands a request on to `/v1`. */
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const method = req.method ?? "GET";
    const path = (req.url ?? "/").split("?")[0]!;
    const deny = async (statusCode: number, reason: string, error: string) => {
      await auditOnce(reason, { method, path, decision: "deny", reason });
      reply(res, statusCode, { error });
    };
    try {
      if (!deps.enabled) {
        // A guard that does not serve share links does not tell a browser to keep this name on https
        // for a year: every other header, not that one.
        await auditOnce("share links are off", { method, path, decision: "deny", reason: "share links are off" });
        const headers = Object.fromEntries(Object.entries(SHARE_HEADERS).filter(([name]) => name !== "Strict-Transport-Security"));
        res.writeHead(404, { ...headers, "Content-Type": "application/json" }).end(JSON.stringify({ error: "Not found." }));
        return;
      }
      // A guard token has no meaning here, and a browser never sends one: refuse rather than ignore it.
      if (req.headers.authorization !== undefined) return await deny(401, "a token on a share-link route", "This page takes no token.");
      if (method === "GET" && path === "/view/") return reply(res, 200, SHARE_PAGE_HTML, { "Content-Type": "text/html; charset=utf-8" });
      if (method === "GET" && path === "/view/view.js") return reply(res, 200, SHARE_PAGE_JS, { "Content-Type": "text/javascript; charset=utf-8" });
      if (method === "GET" && path === "/view/view.css") return reply(res, 200, SHARE_PAGE_CSS, { "Content-Type": "text/css; charset=utf-8" });
      if (method === "POST" && path === "/view/api/open") return await open(req, res);
      if (method === "GET" && path === "/view/api/status") return await status(req, res);
      if (method === "GET" && path === "/view/stream") return await stream(req, res);
      if (method === "POST" && path === "/view/api/logout") return await logout(req, res);
      return await deny(404, "not a share-link route", "Not found.");
    } catch (error) {
      deps.log?.(`share links: ${(error as Error).message}`);
      reply(res, 500, { error: "The live view failed." });
    }
  };

  /** Guard stop: every share ends and every stream closes. */
  const close = async () => {
    if (timer) clearInterval(timer);
    await Promise.all([...shares.values()].map((share) => drop(share, "guard stopped", TIMER)));
  };

  return { create, list, endLease, handle, close };
}
