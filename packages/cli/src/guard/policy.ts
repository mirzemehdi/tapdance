import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { TapdanceError, redactSecrets, tapdanceHome } from "@tapdance/sdk";

/** The longest lease TTL a policy can allow, in minutes. A share link never lasts longer either. */
export const MAX_LEASE_MINUTES = 240;

/**
 * The Mac owner's local policy for the worker guard. It lives on the worker, is edited only on the
 * worker, and nothing the guard serves can change it: remote clients get no route to it.
 */
export const GuardPolicySchema = z
  .object({
    /** Only "device-only" exists: no host shell. Builds from allow-listed git repositories are `allow.builds` + `builds`. */
    profile: z.enum(["device-only"]).default("device-only"),
    listen: z.object({ host: z.string().default("127.0.0.1"), port: z.number().int().min(0).max(65535).default(4720) }).default({ host: "127.0.0.1", port: 4720 }),
    allow: z
      .object({
        install: z.boolean().default(true),
        interaction: z.boolean().default(true),
        inspection: z.boolean().default(true),
        screenshots: z.boolean().default(true),
        recording: z.boolean().default(true),
        logs: z.boolean().default(true),
        streaming: z.boolean().default(true),
        input: z.boolean().default(true),
        /** Device settings (network, permissions, appearance, text size, orientation, status bar). */
        settings: z.boolean().default(true),
        /** Files pushed to or pulled from the leased device's shared storage or a debuggable app's sandbox. */
        files: z.boolean().default(true),
        /**
         * Notifications on a physical phone: reading them (they can hold the owner's private text) and
         * posting to it. On emulators and simulators, reading is part of `inspection` and posting (a
         * shell notification, a push payload) part of `interaction`.
         */
        notifications: z.boolean().default(false),
        /** Frame and memory measurements. */
        perf: z.boolean().default(true),
        /** `adb shell` inside a leased emulator (its own VM, wiped at release). Never on physical phones. */
        deviceShell: z.boolean().default(true),
        /** Physical phones plugged into the Mac carry the owner's data; off unless the owner turns it on. */
        physicalDevices: z.boolean().default(false),
        /**
         * Build an app on this machine from an allow-listed git repository and install it on the lease.
         * Building runs the project's scripts (Xcode run-script phases, Gradle): code execution on this
         * machine as this account. Off by default; `tapdance host builds enable`.
         */
        builds: z.boolean().default(false),
        /**
         * Download an APK or an iOS simulator .app the user's CI built (a GitHub Actions artifact of an
         * allow-listed repository) with this machine's `gh auth` and install it on the lease. Nothing runs
         * on this machine to fetch it, but an installed simulator app runs as a process of this account
         * (an APK stays in the emulator). Off by default; `tapdance host artifacts enable`. Not a token
         * scope: a token also needs `install`.
         */
        artifacts: z.boolean().default(false),
        /**
         * Shareable live-view links (`tapdance view --share`): the guard serves a view-only page under
         * `/view/` to whoever holds a link a lease's owner made. It also needs `streaming`. Off by
         * default. Not a token scope.
         */
        shareLinks: z.boolean().default(false),
      })
      .default({
        install: true,
        interaction: true,
        inspection: true,
        screenshots: true,
        recording: true,
        logs: true,
        streaming: true,
        input: true,
        settings: true,
        files: true,
        notifications: false,
        perf: true,
        deviceShell: true,
        physicalDevices: false,
        builds: false,
        artifacts: false,
        shareLinks: false,
      }),
    /** Builds on this machine (`allow.builds`): which repositories, which refs, how to reach them. */
    builds: z
      .object({
        /** Repository URLs that may be built (https or ssh), compared without a trailing .git or slash. */
        repos: z.array(z.string().min(1).max(500)).max(100).default([]),
        /** When set, only commits on these branches of the remote (e.g. main) are built. */
        protectedRefs: z.array(z.string().regex(/^(?!-)[A-Za-z0-9._/-]{1,200}$/)).max(20).default([]),
        /** How git reaches private repositories: the host's `gh auth`, a read-only deploy key, or nothing. */
        gitAuth: z.enum(["none", "gh", "deploy-key"]).default("none"),
        timeoutMinutes: z.number().int().min(1).max(240).default(45),
        /**
         * Android: minutes an idle Gradle (and Kotlin) daemon of a host build lives, so it does not hold
         * gigabytes next to the emulators (#90). 0: no daemon (--no-daemon, Kotlin in-process).
         */
        gradleDaemonIdleMinutes: z.number().int().min(0).max(180).default(10),
      })
      .default({ repos: [], protectedRefs: [], gitAuth: "none", timeoutMinutes: 45, gradleDaemonIdleMinutes: 10 }),
    /** Installs from CI (`allow.artifacts`): which GitHub repositories and branches, and how large. */
    artifacts: z
      .object({
        /** GitHub repositories (owner/repo or https://github.com/owner/repo) whose Actions artifacts may be installed. */
        repos: z.array(z.string().min(1).max(300)).max(100).default([]),
        /** When set, only artifacts of runs whose head branch is listed. */
        branches: z.array(z.string().regex(/^(?![-/.])(?!.*\.\.)(?!.*\/\/)[A-Za-z0-9._/-]{1,200}$/)).max(50).default([]),
        /** The largest artifact (zip) and APK, in MB. */
        maxMB: z.number().int().min(1).max(4096).default(512),
      })
      .default({ repos: [], branches: [], maxMB: 512 }),
    limits: z
      .object({
        maxSessions: z.number().int().min(1).max(16).default(1),
        maxLeaseMinutes: z.number().int().min(1).max(MAX_LEASE_MINUTES).default(60),
        maxUploadMB: z.number().int().min(1).max(4096).default(512),
        tokenDays: z.number().int().min(1).max(90).default(7),
      })
      .default({ maxSessions: 1, maxLeaseMinutes: 60, maxUploadMB: 512, tokenDays: 7 }),
    /**
     * Cost guard for a host on a cloud VM (Linux only; ignored on macOS): power the machine off after
     * `idleMinutes` without a lease, guard request or build, and stop taking leases once it has been up
     * `maxUptimeHours`, powering off when the last lease ends. 0 turns each off. Absent: off, and
     * `tapdance host up` may set its cloud default. The stop command is fixed (guard/host-stop.ts).
     */
    hostStop: z
      .object({
        idleMinutes: z.number().int().min(0).max(1440).default(0),
        maxUptimeHours: z.number().int().min(0).max(720).default(0),
      })
      .strict()
      .optional(),
  })
  .strict();

export type GuardPolicy = z.infer<typeof GuardPolicySchema>;

export function guardDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(tapdanceHome(env), "worker");
}

/** Refuses a policy or token file anyone but the owner could write: a writable policy is no policy. */
function assertOwnerOnly(path: string): void {
  const mode = statSync(path).mode & 0o777;
  if (mode & 0o022) {
    throw new TapdanceError("CONFIG_INVALID", `${path} is writable by other users (mode ${mode.toString(8)})`, { hint: `chmod 600 ${path}` });
  }
}

export async function loadPolicy(env: NodeJS.ProcessEnv = process.env): Promise<{ policy: GuardPolicy; path: string }> {
  const path = join(guardDir(env), "policy.json");
  if (!existsSync(path)) {
    await mkdir(guardDir(env), { recursive: true, mode: 0o700 });
    const policy = GuardPolicySchema.parse({});
    await writeFile(path, `${JSON.stringify(policy, null, 2)}\n`, { mode: 0o600 });
    return { policy, path };
  }
  assertOwnerOnly(path);
  return { policy: GuardPolicySchema.parse(JSON.parse(await readFile(path, "utf8"))), path };
}

export interface GuardToken {
  id: string;
  label: string;
  hash: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
  /**
   * Policy areas this token may use (e.g. ["interaction", "inspection", "screenshots"]). Absent: every
   * area the host policy allows. A scope never widens the policy: both must allow a request.
   */
  scopes?: string[];
}

/** The host policy as one token may use it: each `allow` switch also needs the token's scope. */
export function scopedPolicy(policy: GuardPolicy, token: GuardToken | undefined): GuardPolicy {
  if (!token?.scopes) return policy;
  const allow = Object.fromEntries(
    Object.entries(policy.allow).map(([area, on]) => [area, on && (OWNER_ONLY_SWITCHES.includes(area) ? on : token.scopes!.includes(area))]),
  ) as GuardPolicy["allow"];
  return { ...policy, allow };
}

/**
 * Switches only the host owner sets, never a token scope: physical phones, installs from CI (which
 * a token reaches through its `install` scope), and share links (which also need `streaming`).
 */
const OWNER_ONLY_SWITCHES = ["physicalDevices", "artifacts", "shareLinks"];

/** The scope names a token can be issued with: the policy's allow switches except the owner-only ones. */
export function scopeNames(): string[] {
  return Object.keys(GuardPolicySchema.parse({}).allow).filter((k) => !OWNER_ONLY_SWITCHES.includes(k));
}

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");

/** The SHA-256 of a secret as hex: what the guard keeps instead of the secret. */
export const hashSecret = hash;

/** Compares two stored hashes in constant time. */
export function sameHash(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Revocable credentials the guard issues after the owner approves locally (`worker guard pair`). */
export class GuardTokens {
  readonly path: string;
  constructor(env: NodeJS.ProcessEnv = process.env) {
    this.path = join(guardDir(env), "tokens.json");
  }

  async all(): Promise<GuardToken[]> {
    if (!existsSync(this.path)) return [];
    assertOwnerOnly(this.path);
    return JSON.parse(await readFile(this.path, "utf8")) as GuardToken[];
  }

  private async save(tokens: GuardToken[]): Promise<void> {
    await mkdir(join(this.path, ".."), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
    await rename(tmp, this.path);
    await chmod(this.path, 0o600);
  }

  /**
   * One read-modify-write at a time, across processes: `trust` runs from a background unit
   * (host-setup.sh --public-https) while `host up` or the owner issue and revoke tokens. A lock older
   * than 30 s is taken as left behind by a process that died.
   */
  private async locked<T>(update: () => Promise<T>): Promise<T> {
    const lock = `${this.path}.lock`;
    await mkdir(join(this.path, ".."), { recursive: true, mode: 0o700 });
    for (let attempt = 0; ; attempt++) {
      try {
        await writeFile(lock, `${process.pid}\n`, { flag: "wx", mode: 0o600 });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        try {
          if (Date.now() - statSync(lock).mtimeMs > 30_000) await rm(lock, { force: true });
        } catch {
          // Released meanwhile.
        }
        if (attempt >= 400) throw new TapdanceError("TIMEOUT", `${lock} stayed locked for 10 s`, { hint: `If nothing else is changing guard tokens right now, delete ${lock}.` });
        await new Promise((r) => setTimeout(r, 25));
      }
    }
    try {
      return await update();
    } finally {
      await rm(lock, { force: true });
    }
  }

  async issue(label: string, days: number, scopes?: string[]): Promise<{ secret: string; token: GuardToken }> {
    const secret = `tdg_${randomBytes(24).toString("base64url")}`;
    const now = Date.now();
    const token: GuardToken = {
      id: `gt_${randomBytes(6).toString("hex")}`,
      label,
      hash: hash(secret),
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + days * 86_400_000).toISOString(),
      ...(scopes ? { scopes } : {}),
    };
    await this.locked(async () => this.save([...(await this.all()), token]));
    return { secret, token };
  }

  /**
   * Trusts a token made elsewhere by the SHA-256 of its whole secret (`worker guard trust`): the secret
   * never reaches this machine. Trusting a hash that is already active changes nothing; a revoked or
   * expired one stays refused (the client makes a new token).
   */
  async trust(digest: string, label: string, days: number): Promise<{ token: GuardToken; added: boolean }> {
    if (!/^[0-9a-fA-F]{64}$/.test(digest)) {
      throw new TapdanceError("USAGE", "A token hash is the SHA-256 of the whole secret (tdg_ prefix included) as 64 hex characters", { hint: "Pass it on standard input, e.g. printf '%s' <hash> | tapdance worker guard trust --hash-stdin --label <name>." });
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(label)) {
      throw new TapdanceError("USAGE", `Label "${label.slice(0, 64)}" is not a name of letters, digits, dot, underscore and dash (at most 64)`);
    }
    const wanted = digest.toLowerCase();
    return this.locked(async () => {
      const tokens = await this.all();
      const known = tokens.find((t) => t.hash === wanted);
      if (known && (known.revokedAt || Date.parse(known.expiresAt) <= Date.now())) {
        throw new TapdanceError("FORBIDDEN", `This hash belongs to a ${known.revokedAt ? "revoked" : "expired"} token (${known.id}) and stays refused`, { hint: "Make a new token on the client and trust its hash." });
      }
      if (known) return { token: known, added: false };
      const now = Date.now();
      const token: GuardToken = {
        id: `gt_${randomBytes(6).toString("hex")}`,
        label,
        hash: wanted,
        createdAt: new Date(now).toISOString(),
        expiresAt: new Date(now + days * 86_400_000).toISOString(),
      };
      await this.save([...tokens, token]);
      return { token, added: true };
    });
  }

  async revoke(idOrAll: string): Promise<number> {
    return this.locked(async () => {
      let count = 0;
      const tokens = (await this.all()).map((t) => {
        if ((idOrAll === "all" || t.id === idOrAll) && !t.revokedAt) {
          count++;
          return { ...t, revokedAt: new Date().toISOString() };
        }
        return t;
      });
      await this.save(tokens);
      return count;
    });
  }

  /** Read on every request, so a revocation takes effect immediately. */
  async verify(secret: string): Promise<GuardToken | undefined> {
    const digest = hash(secret);
    for (const t of await this.all()) {
      if (sameHash(t.hash, digest)) {
        if (t.revokedAt || Date.parse(t.expiresAt) <= Date.now()) return undefined;
        return t;
      }
    }
    return undefined;
  }
}

export interface AuditEntry {
  /** The guard token id (not the secret). */
  client?: string;
  method: string;
  path: string;
  command?: string;
  decision: "allow" | "deny";
  reason?: string;
  leaseId?: string;
}

/** Longest path or reason written to the audit log; longer ones end in "…". */
export const AUDIT_FIELD_MAX = 200;
/** Above this size the audit log moves to audit.log.1 (replacing an older one) and starts again. */
export const AUDIT_MAX_BYTES = 10 * 1024 * 1024;

/** Redacted first, so a cut never leaves part of a secret the redaction would no longer match. */
const clip = (text: string) => {
  const clean = redactSecrets(text);
  return clean.length > AUDIT_FIELD_MAX ? `${clean.slice(0, AUDIT_FIELD_MAX - 1)}…` : clean;
};

/**
 * Local, append-only record of what remote clients asked for. Never bodies, tokens or secrets. Any
 * unauthenticated caller can add a line, so each line is bounded and the file is rotated by size.
 */
export async function audit(entry: AuditEntry, env: NodeJS.ProcessEnv = process.env, maxBytes = AUDIT_MAX_BYTES): Promise<void> {
  const file = join(guardDir(env), "audit.log");
  // All of it is synchronous: callers do not wait for each other, and a line must land in the order
  // it was issued, with its time. So two requests logging at once cannot both rotate either.
  mkdirSync(guardDir(env), { recursive: true, mode: 0o700 });
  try {
    if (statSync(file).size >= maxBytes) renameSync(file, `${file}.1`);
  } catch {
    // No log yet.
  }
  const line = { at: new Date().toISOString(), ...entry, path: clip(entry.path), ...(entry.reason !== undefined ? { reason: clip(entry.reason) } : {}) };
  appendFileSync(file, `${redactSecrets(JSON.stringify(line))}\n`, { mode: 0o600 });
}
