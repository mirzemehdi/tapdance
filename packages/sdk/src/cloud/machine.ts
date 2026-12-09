import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import { SessionStore, TapdanceError, loadCredentials, saveCredentials, tapdanceHome, targetToken, urlOrigin, type CloudMachineRecord, type Credentials } from "@tapdance/core";
import { SimlockProvider, remoteConnection } from "@tapdance/provider-simlock";
import type { MachineAutoHook, MachineAutoInput } from "../tapdance.js";
import { cloudApiFor, type CloudApi, type CloudMachine } from "./api.js";

/**
 * `provider: "cloud"`: before a lease, the machine for the platform is made ready through the Tapdance
 * Cloud API (`POST /machines/ensure`), then the lease goes to the worker guard on that machine like
 * any self-hosted host. The guard token is made here and kept in credentials.json; the API only ever
 * gets its SHA-256.
 */

/** How long a guard token lives on the machine (`worker guard trust`'s default, as the service asks for). */
export const CLOUD_TOKEN_DAYS = 7;
/** A token this close to its expiry is replaced before a lease, so it does not expire mid-session. */
const TOKEN_RENEW_MARGIN_MS = 24 * 3_600_000;
/** After the API says ready, a guard that refuses the token is asked again for this long (the machine applies new hashes with a delay). */
export const GUARD_ACCEPT_MS = 90_000;
/** One lease waits this long for a machine being created or started, then reports its progress as retryable. */
export const CLOUD_WAIT_MS = 120_000;
const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const AGAIN = "lease again";
/** Lease errors that mean "the machine did not answer". */
const HOST_DOWN: ReadonlySet<string> = new Set(["PROVIDER_UNREACHABLE", "WORKER_OFFLINE"]);

export interface CloudHookOptions {
  env: NodeJS.ProcessEnv;
  sessionId: string;
  /** Tests inject these. */
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  hostname?: () => string;
}

/** A new guard secret in `GuardTokens.issue`'s format. */
export function newGuardSecret(): string {
  return `tdg_${randomBytes(24).toString("base64url")}`;
}

/** What the API gets instead of the secret: SHA-256 of the whole string, 64 lowercase hex. */
export function guardHash(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

/** This computer's name as a guard-token label (`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`). */
export function guardLabel(name: string): string {
  const label = name.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, 64);
  return LABEL.test(label) ? label : "tapdance";
}

let clientVersion: string | undefined | null = null;
function version(): string | undefined {
  if (clientVersion === null) {
    try {
      clientVersion = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version?: string }).version;
    } catch {
      clientVersion = undefined;
    }
  }
  return clientVersion;
}

/** The current secret for a record: the one waiting for an endpoint, else the one saved for the endpoint's origin. */
function currentSecret(credentials: Credentials, rec: CloudMachineRecord | undefined): string | undefined {
  if (!rec) return undefined;
  if (rec.token) return rec.token;
  const origin = rec.endpoint ? urlOrigin(rec.endpoint) : undefined;
  return origin ? targetToken(credentials, origin) : undefined;
}

function describe(m: CloudMachine): string {
  const step = typeof m.progress?.step === "string" ? m.progress.step.replace(/[\x00-\x1f\x7f]/g, "") : undefined;
  const percent = typeof m.progress?.percent === "number" ? `${m.progress.percent}%` : undefined;
  return [step, percent].filter(Boolean).join(", ") || m.state;
}

export class CloudMachines {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly o: CloudHookOptions) {
    this.now = o.now ?? Date.now;
    this.sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** Makes the Android machine ready and its guard accept this computer's token. */
  async ensure(input: MachineAutoInput, progress: (message: string) => void): Promise<{ notice?: string }> {
    if (input.platform !== "android") {
      throw new TapdanceError("NOT_SUPPORTED", "Tapdance Cloud runs Android devices only for now", {
        hint: "Lease with --platform android, or run iOS on a Mac of your own: provider local, or self-hosted with `tapdance connect`.",
      });
    }
    // A lease that failed for another reason than an unanswering machine is not the machine's to fix.
    if (input.reason === "unreachable" && input.error && !HOST_DOWN.has(input.error.code)) throw input.error;
    const started = this.now();
    const { credentials } = await loadCredentials(this.o.env);
    const api = cloudApiFor(credentials, this.o.env, AGAIN, this.o.fetch);
    // Chosen under a lock and from a fresh read, so two processes leasing at once share one token.
    const { rec, secret } = await this.locked(async (now) => {
      const r = now.cloudMachines?.android;
      const s = currentSecret(now, r);
      if (r && s && this.now() - Date.parse(r.issuedAt) < CLOUD_TOKEN_DAYS * 86_400_000 - TOKEN_RENEW_MARGIN_MS) return { rec: r, secret: s };
      return this.renew(r);
    });
    const machine = await this.waitReady(api, secret, rec.label, progress);
    const endpoint = machine.endpoint!;
    await this.locked((now) => this.bind(now, secret, endpoint));
    if (!(await this.guardAccepts(endpoint, secret, progress))) {
      // A hash the guard refused (revoked, expired, or never applied) is not sent again: a new token is,
      // unless another process has replaced the token meanwhile.
      const fresh = await this.locked(async (now) => {
        const r = now.cloudMachines?.android;
        return currentSecret(now, r) === secret ? this.renew({ ...(r ?? rec), endpoint }) : undefined;
      });
      if (fresh) await api.ensure(this.request(fresh.secret, fresh.rec.label));
      throw new TapdanceError("PROVIDER_UNAVAILABLE", `The Tapdance Cloud machine did not accept this computer's guard token within ${GUARD_ACCEPT_MS / 1000} s, so a new one was sent`, {
        hint: "Lease again in a minute, once the machine has applied it. If this keeps happening, contact Tapdance Cloud support.",
        retryable: true,
        retryAfterMs: 60_000,
      });
    }
    const secs = Math.round((this.now() - started) / 1000);
    return secs > 5 ? { notice: `Tapdance Cloud: the Android machine was made ready for this lease in ${secs} s.` } : {};
  }

  private request(secret: string, label: string) {
    const v = version();
    return { platform: "android" as const, guard_token_hash: guardHash(secret), guard_token_label: label, ...(v ? { client_version: v } : {}) };
  }

  /** A new token, saved before its hash leaves this computer, so a lease that stops halfway does not make another. */
  private async renew(rec: CloudMachineRecord | undefined): Promise<{ rec: CloudMachineRecord; secret: string }> {
    const secret = newGuardSecret();
    const next: CloudMachineRecord = {
      ...(rec?.endpoint ? { endpoint: rec.endpoint } : {}),
      token: secret,
      issuedAt: new Date(this.now()).toISOString(),
      label: guardLabel((this.o.hostname ?? hostname)()),
    };
    await saveCredentials({ cloudMachines: { android: next } }, this.o.env);
    return { rec: next, secret };
  }

  /** Runs `fn` on freshly read credentials, holding a lock shared by every Tapdance process of this home. */
  private locked<T>(fn: (credentials: Credentials) => Promise<T>): Promise<T> {
    return new SessionStore(tapdanceHome(this.o.env)).withLock("tapdance-cloud-android", async () => fn((await loadCredentials(this.o.env)).credentials));
  }

  /**
   * Keeps the token under the endpoint's origin, as a pairing token is kept. A token saved there by
   * anything else (`tapdance connect`) is never overwritten or removed.
   */
  private async bind(credentials: Credentials, secret: string, endpoint: string): Promise<void> {
    const rec = credentials.cloudMachines?.android;
    // Another process replaced the token meanwhile: its token stays.
    if (!rec || currentSecret(credentials, rec) !== secret) return;
    const origin = urlOrigin(endpoint)!;
    const old = rec.endpoint ? urlOrigin(rec.endpoint) : undefined;
    if (rec.token === undefined && old === origin) return;
    const there = credentials.tokens?.[origin];
    if (there !== undefined && there !== secret && old !== origin) {
      throw new TapdanceError("CONFIG_INVALID", `Tapdance Cloud named ${origin} for its machine, and this computer already keeps another token for that address`, {
        hint: "Tapdance does not overwrite it. If that address is no longer one of your hosts, remove it with `tapdance disconnect`, then lease again.",
      });
    }
    // The old address's token is removed only when it is this very token.
    const oldIsOurs = old !== undefined && old !== origin && credentials.tokens?.[old] === secret;
    const { token: _pending, ...kept } = rec;
    await saveCredentials({ tokens: { [origin]: secret, ...(oldIsOurs ? { [old]: "" } : {}) }, cloudMachines: { android: { ...kept, endpoint } } }, this.o.env);
  }

  /** Polls `ensure` while the machine is on its way, up to CLOUD_WAIT_MS, then reports its progress as retryable. */
  private async waitReady(api: CloudApi, secret: string, label: string, progress: (message: string) => void): Promise<CloudMachine> {
    const deadline = this.now() + CLOUD_WAIT_MS;
    for (;;) {
      const { machine } = await api.ensure(this.request(secret, label));
      if (machine.state === "ready") return machine;
      if (machine.state === "error") {
        throw new TapdanceError("PROVIDER_UNAVAILABLE", "Tapdance Cloud could not get the Android machine ready", {
          hint: "Lease again in a minute; Tapdance Cloud has been told. If it keeps failing, contact Tapdance Cloud support.",
          retryable: true,
          retryAfterMs: 60_000,
          details: { state: machine.state, ...(machine.progress ? { progress: machine.progress } : {}) },
        });
      }
      const after = typeof machine.retry_after_s === "number" && Number.isFinite(machine.retry_after_s) ? machine.retry_after_s : 5;
      const waitMs = Math.min(Math.max(after, 2), 60) * 1000;
      if (this.now() + waitMs > deadline) {
        throw new TapdanceError("PROVIDER_UNAVAILABLE", `Tapdance Cloud: the Android machine is still ${machine.state} (${describe(machine)})`, {
          hint: "Lease again in a minute: a new machine takes a few minutes to set up.",
          retryable: true,
          retryAfterMs: Math.max(waitMs, 10_000),
          details: { state: machine.state, ...(machine.progress ? { progress: machine.progress } : {}) },
        });
      }
      progress(`Tapdance Cloud: the Android machine is ${machine.state} (${describe(machine)}); asking again in ${waitMs / 1000} s`);
      await this.sleep(waitMs);
    }
  }

  /** True once the guard takes the token; false when it still refuses after GUARD_ACCEPT_MS. Other failures are left to the lease. */
  private async guardAccepts(endpoint: string, secret: string, progress: (message: string) => void): Promise<boolean> {
    const provider = new SimlockProvider(remoteConnection({ endpoint, token: secret, sessionId: this.o.sessionId }), {}, this.o.fetch);
    const deadline = this.now() + GUARD_ACCEPT_MS;
    for (let told = false; ; told = true) {
      try {
        await provider.http.identity();
        return true;
      } catch (error) {
        if (!(error instanceof TapdanceError) || error.code !== "AUTH_FAILED") return true;
      }
      if (this.now() + 5_000 > deadline) return false;
      if (!told) progress("Tapdance Cloud: waiting for the machine to accept this computer's guard token (up to 90 s)");
      await this.sleep(5_000);
    }
  }
}

/** The lease hook for `provider: "cloud"`, shaped like `tapdance machine auto`'s. */
export function cloudMachineHook(options: CloudHookOptions): MachineAutoHook {
  const machines = new CloudMachines(options);
  return {
    handles: () => true,
    ensure: (input, progress) => machines.ensure(input, progress),
  };
}
