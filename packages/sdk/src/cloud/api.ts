import { TapdanceError, cloudUrl, type Credentials } from "@tapdance/core";
import { isPrivateHost } from "@tapdance/provider-simlock";

/**
 * A small client for the Tapdance Cloud API (contract v1): plain `fetch`, JSON in and out, no
 * redirects followed. It holds the API key and sends it only to the base URL it was made for.
 */

/** What `GET /me` answers; only the fields Tapdance reads. */
export interface CloudMe {
  account: { id?: string; email?: string };
  balance_cents: number;
  currency: string;
  low_balance?: boolean;
  top_up_url?: string;
}

export const CLOUD_MACHINE_STATES = ["creating", "starting", "ready", "stopping", "stopped", "deleting", "error"] as const;
export type CloudMachineState = (typeof CLOUD_MACHINE_STATES)[number];

export interface CloudMachine {
  id?: string;
  platform?: string;
  state: CloudMachineState;
  endpoint: string | null;
  progress?: { step?: string; percent?: number };
  retry_after_s?: number;
}

export interface CloudEnsureRequest {
  platform: "android";
  guard_token_hash: string;
  guard_token_label: string;
  client_version?: string;
}

/** What `POST /feedback` takes: these keys and no others. */
export interface CloudFeedback {
  sentiment: "positive" | "neutral" | "negative";
  message: string;
  feature?: string;
  context?: string;
  version?: string;
}

/** Where a retry hint sends the person ("run `tapdance login` again", "lease again"). */
export type AgainPhrase = string;

interface ErrorBody {
  error?: { code?: unknown; message?: unknown; hint?: unknown; top_up_url?: unknown; retry_after_s?: unknown };
}

export class CloudApi {
  constructor(
    readonly url: string,
    private readonly apiKey: string,
    private readonly again: AgainPhrase = "try again",
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Who the key belongs to, the balance. */
  async me(): Promise<CloudMe> {
    const { res, body } = await this.call("GET", "/me");
    const me = body as Partial<CloudMe> | undefined;
    if (me && typeof me.account === "object" && me.account !== null && Number.isInteger(me.balance_cents) && typeof me.currency === "string") return me as CloudMe;
    throw unexpected("GET /me", res.status);
  }

  /** Asks the service to make the platform's machine ready; safe to repeat. */
  async ensure(request: CloudEnsureRequest): Promise<{ machine: CloudMachine; balance_cents?: number; low_balance?: boolean }> {
    const { res, body } = await this.call("POST", "/machines/ensure", request);
    const machine = machineOf(body, this.url);
    if (!machine) throw unexpected("POST /machines/ensure", res.status);
    return body as { machine: CloudMachine };
  }

  /** The machine as it is now, without starting anything. */
  async current(platform: "android"): Promise<{ machine: CloudMachine | null }> {
    const { res, body } = await this.call("GET", `/machines/current?platform=${platform}`);
    const machine = (body as { machine?: unknown } | undefined)?.machine;
    if (machine === null) return { machine: null };
    const parsed = machineOf(body, this.url);
    if (!parsed) throw unexpected("GET /machines/current", res.status);
    return { machine: parsed };
  }

  /** Stops the machine now (the service answers 202). */
  async stop(platform: "android"): Promise<void> {
    await this.call("POST", "/machines/stop", { platform });
  }

  /** Deletes the machine now (the service answers 202). */
  async remove(platform: "android"): Promise<void> {
    await this.call("DELETE", `/machines/current?platform=${platform}`);
  }

  /** Sends one feedback note (the service answers 201). */
  async feedback(note: CloudFeedback): Promise<void> {
    await this.call("POST", "/feedback", note);
  }

  private async call(method: string, path: string, json?: unknown): Promise<{ res: Response; body: unknown }> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.url}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.apiKey}`, accept: "application/json", ...(json === undefined ? {} : { "content-type": "application/json" }) },
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
    } catch (error) {
      throw new TapdanceError("PROVIDER_UNREACHABLE", `Could not reach Tapdance Cloud at ${this.url}: ${(error as Error).message}`, {
        hint: "Check this computer's network connection and try again.",
      });
    }
    const body = (await res.json().catch(() => undefined)) as unknown;
    if (!res.ok) throw cloudError(res.status, body as ErrorBody | undefined, this.again);
    return { res, body };
  }
}

function machineOf(body: unknown, apiUrl: string): CloudMachine | undefined {
  const m = (body as { machine?: unknown } | undefined)?.machine as Partial<CloudMachine> | undefined;
  if (!m || typeof m !== "object" || !CLOUD_MACHINE_STATES.includes(m.state as CloudMachineState)) return undefined;
  if (m.state === "ready" && !guardEndpoint(m.endpoint, apiUrl)) return undefined;
  return m as CloudMachine;
}

/** An endpoint the guard token may go to: https, or plain http only to a private address and only when the API itself is plain http. */
function guardEndpoint(endpoint: unknown, apiUrl: string): boolean {
  if (typeof endpoint !== "string") return false;
  try {
    const u = new URL(endpoint);
    return u.protocol === "https:" || (apiUrl.startsWith("http:") && u.protocol === "http:" && isPrivateHost(u.hostname));
  } catch {
    return false;
  }
}

function unexpected(what: string, status: number): TapdanceError {
  return new TapdanceError("PROVIDER_UNAVAILABLE", `Tapdance Cloud answered ${what} with something unexpected (HTTP ${status})`, { hint: "Try again in a minute." });
}

/**
 * Maps an error answer of the API (contract v1, its error table) onto a Tapdance error with a next
 * step. `again` finishes a retry hint: "run `tapdance login` again", "lease again".
 */
export function cloudError(status: number, body: ErrorBody | undefined, again: AgainPhrase): TapdanceError {
  const code = typeof body?.error?.code === "string" ? body.error.code : undefined;
  const message = typeof body?.error?.message === "string" ? body.error.message.replace(/[\x00-\x1f\x7f]/g, " ") : `HTTP ${status}`;
  const retryAfter = typeof body?.error?.retry_after_s === "number" && body.error.retry_after_s >= 0 ? body.error.retry_after_s : undefined;
  const retry = retryAfter !== undefined ? { retryAfterMs: retryAfter * 1000 } : {};
  const wait = (fallback: string) => (retryAfter !== undefined ? `Wait ${retryAfter} s and ${again}.` : fallback);
  if (status === 401 || code === "unauthenticated") {
    return new TapdanceError("AUTH_FAILED", "Tapdance Cloud did not accept this API key: it is wrong or was revoked", {
      hint: "Make a new key in your Tapdance Cloud account (a key is shown only once), then run `tapdance login`. If TAPDANCE_API_KEY is set, put the new key there.",
    });
  }
  switch (code) {
    case "cloud_disabled":
      return new TapdanceError("NOT_SUPPORTED", "Tapdance Cloud is not open yet", { hint: "Run phones on your own machines meanwhile: `tapdance machine create`." });
    case "account_suspended":
      return new TapdanceError("FORBIDDEN", `Tapdance Cloud: ${message}`, { hint: "Contact Tapdance Cloud support." });
    case "insufficient_credit": {
      const topUp = typeof body?.error?.top_up_url === "string" && /^https:\/\//.test(body.error.top_up_url) ? body.error.top_up_url : undefined;
      return new TapdanceError("FORBIDDEN", `Tapdance Cloud: ${message}`, {
        hint: topUp ? `Top up at ${topUp}, then ${again}.` : `Top up your Tapdance Cloud balance, then ${again}.`,
        ...(topUp ? { details: { topUpUrl: topUp } } : {}),
      });
    }
    case "feedback_disabled":
      return new TapdanceError("NOT_SUPPORTED", `Tapdance Cloud: ${message}`, { hint: "Tapdance Cloud does not take feedback right now. Nothing was sent." });
    case "platform_unavailable":
      return new TapdanceError("NOT_SUPPORTED", `Tapdance Cloud: ${message}`, {
        hint: "Tapdance Cloud runs Android devices only for now. For iOS, use a Mac of your own: provider local, or self-hosted with `tapdance connect`.",
      });
    case "invalid_request":
      return new TapdanceError("USAGE", `Tapdance Cloud refused the request: ${message}`, {
        hint: typeof body?.error?.hint === "string" && body.error.hint ? body.error.hint.replace(/[\x00-\x1f\x7f]/g, " ") : "Update Tapdance to the latest version and try again; if it still fails, report this message.",
      });
    case "capacity":
      return new TapdanceError("NO_CAPACITY", typeof body?.error?.message === "string" ? `Tapdance Cloud: ${message}` : "Tapdance Cloud has no free machine right now", { hint: wait(`Wait a few minutes and ${again}.`), retryable: true, ...retry });
    case "machine_busy":
      return new TapdanceError("PROVIDER_UNAVAILABLE", `Tapdance Cloud: ${message}`, { hint: wait(`Wait a minute and ${again}.`), retryable: true, ...retry });
    case "machine_error":
      return new TapdanceError("PROVIDER_UNAVAILABLE", `Tapdance Cloud could not create or start the machine: ${message}`, {
        hint: wait(`Wait a minute and ${again}; Tapdance Cloud has been told. If it keeps failing, contact Tapdance Cloud support.`),
        retryable: true,
        ...retry,
      });
  }
  // rate_limited (429) and anything else: as `tapdance login` has always said it.
  const retryable = status === 429 || status >= 500 || code === "rate_limited";
  return new TapdanceError("PROVIDER_UNAVAILABLE", `Tapdance Cloud answered HTTP ${status}: ${message}`, {
    hint: wait(retryable ? "Try again in a minute." : "Check that TAPDANCE_CLOUD_URL, if set, points at the Tapdance Cloud API."),
    retryable,
    ...retry,
  });
}

/**
 * The client for the saved login. The key goes only to the URL it was saved for (or, from
 * TAPDANCE_API_KEY, to TAPDANCE_CLOUD_URL), and never in clear to a public host.
 */
export function cloudApiFor(credentials: Credentials, env: NodeJS.ProcessEnv, again: AgainPhrase, fetchImpl: typeof fetch = fetch): CloudApi {
  const cloud = credentials.cloud;
  if (!cloud) {
    throw new TapdanceError("AUTH_FAILED", "Not logged in to Tapdance Cloud", {
      hint: "Run `tapdance login` with an API key from your Tapdance Cloud account (or set TAPDANCE_API_KEY).",
    });
  }
  const url = cloudUrl(env);
  if (cloud.url !== url) {
    throw new TapdanceError("AUTH_FAILED", `Your Tapdance Cloud key was saved for ${cloud.url}, but TAPDANCE_CLOUD_URL points at ${url}`, {
      hint: "Unset TAPDANCE_CLOUD_URL, or run `tapdance login` again with it set if you trust that URL.",
    });
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new TapdanceError("USAGE", `TAPDANCE_CLOUD_URL is not a URL: ${url}`, { hint: "Unset TAPDANCE_CLOUD_URL to use Tapdance Cloud, or set an https:// URL." });
  }
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isPrivateHost(parsed.hostname))) {
    throw new TapdanceError("USAGE", `Refusing to send the Tapdance Cloud key to ${url}`, { hint: "Unset TAPDANCE_CLOUD_URL to use Tapdance Cloud, or set an https:// URL." });
  }
  return new CloudApi(url, cloud.apiKey, again, fetchImpl);
}
