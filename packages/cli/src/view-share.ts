import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { TapdanceError, isPrivateHost, type ViewerEndpoints } from "@tapdance/sdk";
import { z } from "zod";
import { MAX_LEASE_MINUTES } from "./guard/policy.js";

/**
 * `tapdance view --share`, `--list` and `--stop`: view-only links to this session's device, served by
 * the host's guard at `https://<host>/view/`. The link's secret is made here and only its SHA-256 goes
 * to the guard, so the host never holds a link it could hand to someone else.
 */

/** Text from the host goes to a terminal: control characters (escape sequences, line breaks) become spaces. */
const plain = (s: string) => s.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
const text = z.string().max(300).transform(plain);

/** What the host says about one link. The host is not trusted to send this shape, so it is checked. */
const ShareSchema = z.object({
  id: text,
  permission: z.literal("view"),
  createdAt: text,
  expiresAt: text,
  viewers: z.object({ used: z.number().int().min(0), allowed: z.number().int().min(1) }),
  sessions: z.array(z.object({ address: text, openedAt: text })).max(64),
});

export type ShareInfo = z.infer<typeof ShareSchema>;

export interface ShareOptions {
  ttlMinutes?: number;
  viewers?: number;
}

export type ShareMode = { mode: "share"; options: ShareOptions } | { mode: "stop" } | { mode: "list" };

/** Which of `--share`, `--stop`, `--list` was asked for, if any; refuses flags that do not go together. */
export function shareModeOf(o: { share?: boolean; stop?: boolean; list?: boolean; ttl?: string; viewers?: string; host?: string; port?: string; allowHost?: string[]; tailscale?: boolean }): ShareMode | undefined {
  const asked = [o.share && "--share", o.stop && "--stop", o.list && "--list"].filter((x): x is string => typeof x === "string");
  if (asked.length > 1) throw new TapdanceError("USAGE", `${asked.join(" and ")} do not go together: use one of --share, --stop, --list`);
  if (!o.share && (o.ttl !== undefined || o.viewers !== undefined)) throw new TapdanceError("USAGE", "--ttl and --viewers belong to --share");
  if (asked.length === 0) return undefined;
  if (o.host !== undefined || o.port !== undefined || o.allowHost !== undefined || o.tailscale) {
    throw new TapdanceError("USAGE", `${asked[0]} works on the host's own https address: leave out --host, --port, --allow-host and --tailscale`);
  }
  if (o.stop) return { mode: "stop" };
  if (o.list) return { mode: "list" };
  const whole = (flag: string, value: string | undefined, max: number): number | undefined => {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new TapdanceError("USAGE", `${flag} must be a whole number from 1 to ${max}, not "${value}"`);
    return Number(value);
  };
  const ttlMinutes = whole("--ttl", o.ttl, MAX_LEASE_MINUTES);
  const viewers = whole("--viewers", o.viewers, 3);
  return { mode: "share", options: { ...(ttlMinutes !== undefined ? { ttlMinutes } : {}), ...(viewers !== undefined ? { viewers } : {}) } };
}

/** Where this lease's shares live on its host, and the origin a link uses. Refuses anything but public-style https. */
function shareTarget(endpoints: ViewerEndpoints): { sharesUrl: string; origin: string } {
  const url = new URL(endpoints.streamUrl);
  const name = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  // This computer by name, or an address that is this computer or a private network. A host name
  // (a tailnet name with a certificate included) is taken as it is.
  const local =
    name === "localhost" ||
    name.endsWith(".localhost") ||
    (isIP(name) === 4 && (isPrivateHost(name) || name.startsWith("0."))) ||
    (isIP(name) === 6 && (name === "::" || name === "::1" || name.startsWith("::ffff:") || /^f[cd]/.test(name) || /^fe[89ab]/.test(name)));
  if (url.protocol !== "https:" || local) {
    throw new TapdanceError("USAGE", `A share link is served by the device's host over https, and this session's device is reached at ${url.protocol}//${url.host}`, {
      hint: "Share links work for a device on a host that has its own https name. For a device reached another way, run `tapdance view` and open its link yourself.",
    });
  }
  return { sharesUrl: `${url.origin}${url.pathname.replace(/\/stream$/, "/shares")}`, origin: url.origin };
}

/** The answer's body as text, read no further than 64 KB. */
async function bodyOf(res: Response): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 64 * 1024) {
        await reader.cancel().catch(() => undefined);
        throw new TapdanceError("PROVIDER_UNAVAILABLE", "The device's host sent an answer that is too large");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof TapdanceError) throw error;
    return "";
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The host's answer in the shape this command reads, or a refusal. */
function shaped<S extends z.ZodType>(schema: S, data: unknown): z.infer<S> {
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new TapdanceError("PROVIDER_UNAVAILABLE", "The device's host sent an answer this Tapdance cannot read");
  return parsed.data;
}

async function call(endpoints: ViewerEndpoints, method: "POST" | "GET" | "DELETE", body: unknown, fetchImpl: typeof fetch): Promise<unknown> {
  const { sharesUrl } = shareTarget(endpoints);
  let res: Response;
  try {
    res = await fetchImpl(sharesUrl, {
      method,
      headers: { ...endpoints.headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new TapdanceError("PROVIDER_UNREACHABLE", `Could not reach the device's host: ${(error as Error).message}`);
  }
  const raw = await bodyOf(res);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    data = undefined;
  }
  if (res.ok) return data;
  const err = ((data as { error?: { code?: unknown; message?: unknown } } | null | undefined)?.error ?? {}) as { code?: unknown; message?: unknown };
  const code = typeof err.code === "string" ? err.code : "";
  const message = typeof err.message === "string" ? plain(err.message).slice(0, 300) : `The device's host answered ${res.status}`;
  if (res.status === 404 && code === "UNKNOWN_LEASE") throw new TapdanceError("LEASE_LOST", `The host no longer has this session's lease: ${message}`);
  // A guard from before share links has no such route, and says so in its own way (404 NOT_ALLOWED).
  if (res.status === 404 && code === "NOT_ALLOWED") throw new TapdanceError("NOT_SUPPORTED", "This host's guard does not have share links yet", { hint: "The host needs a newer Tapdance and a restart of its guard." });
  // Any other 404 is not a guard's answer: say only what is known.
  if (res.status === 404) throw new TapdanceError("NOT_SUPPORTED", "This host does not serve share links");
  if (res.status === 403 && message.includes("allow.shareLinks")) {
    throw new TapdanceError("FORBIDDEN", "Share links are off on this host (allow.shareLinks)", {
      hint: "The host's owner turns them on: set allow.shareLinks to true in ~/.tapdance/worker/policy.json on the host, then restart its guard.",
    });
  }
  if (res.status === 401) throw new TapdanceError("AUTH_FAILED", message);
  if (res.status === 403) throw new TapdanceError("FORBIDDEN", message);
  if (res.status === 429) throw new TapdanceError("NO_CAPACITY", message);
  if (res.status === 400) throw new TapdanceError("USAGE", message);
  throw new TapdanceError("PROVIDER_UNAVAILABLE", message);
}

/** Makes a link: the secret stays here, the host gets its SHA-256. */
export async function createShare(endpoints: ViewerEndpoints, options: ShareOptions, fetchImpl: typeof fetch = fetch): Promise<{ url: string; share: ShareInfo }> {
  const { origin } = shareTarget(endpoints);
  const secret = `tdv_${randomBytes(32).toString("base64url")}`;
  const hash = createHash("sha256").update(secret).digest("hex");
  const { share } = shaped(z.object({ share: ShareSchema }), await call(endpoints, "POST", { hash, permission: "view", ...options }, fetchImpl));
  return { url: `${origin}/view/#s=${secret}`, share };
}

export async function listShares(endpoints: ViewerEndpoints, fetchImpl: typeof fetch = fetch): Promise<ShareInfo[]> {
  return shaped(z.object({ shares: z.array(ShareSchema).max(64) }), await call(endpoints, "GET", undefined, fetchImpl)).shares;
}

/** Revokes every link of this session's lease; returns how many there were. */
export async function stopShares(endpoints: ViewerEndpoints, fetchImpl: typeof fetch = fetch): Promise<number> {
  return shaped(z.object({ revoked: z.number().int().min(0) }), await call(endpoints, "DELETE", undefined, fetchImpl)).revoked;
}
