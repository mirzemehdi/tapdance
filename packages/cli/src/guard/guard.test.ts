import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { crc32 } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import type { LeaseHandle } from "@tapdance/core";
import { SimlockProvider } from "@tapdance/provider-simlock";
import { GuardPolicySchema, GuardTokens, audit, type GuardPolicy } from "./policy.js";
import { execOf } from "./rules.js";
import { startGuard, type GuardOptions } from "./server.js";

/**
 * Security tests for the worker guard, written as a deliberately malicious remote client against
 * the guard's HTTP API. The Simlock side is a recording fake: these tests prove what the guard lets
 * through and what never reaches Simlock. They say nothing about OS, Simulator or virtualization
 * vulnerabilities on the worker.
 */

const A = "a".repeat(32);
const B = "b".repeat(32);
const SIM_UDID = "2BAC63C2-803F-4A80-AAA5-457DAF09EC13";
const C = "c".repeat(32);
const D = "d".repeat(32);

interface Upstream {
  server: Server;
  url: string;
  seen: Array<{ method: string; path: string; body: string; headers: Record<string, string | string[] | undefined> }>;
  /** The leases the fake holds. A test deletes one to end it as an expiry does. */
  live: Set<string>;
}

interface FakeOptions {
  /** Delay before answering GET /v1/leases/<id>, in ms. */
  leaseDelayMs?: number;
  /** Replaces the GET /v1/status body. */
  status?: unknown;
  /** Answers lease.allocate with HTTP 200 and this JSON-RPC error instead of granting. */
  allocateError?: { code: number; message: string };
  /** Answers lease.release with HTTP 200 and this JSON-RPC error, and keeps the lease. */
  releaseError?: { code: number; message: string };
  /** The udid in GET /v1/leases/<id>, by lease id (default SIM_UDID). */
  udids?: Record<string, string>;
  /** Replaces the whole answer to a `devices` command. */
  devicesAnswer?: unknown;
  /** Answers a `devices` command with this body and content type, as it is. */
  devicesRaw?: { contentType: string; body: string };
  /** Delay before lease.allocate is granted, in ms: the allocate is still running meanwhile. */
  allocateDelayMs?: number;
  /** Delay before a lease.release or a DELETE of a lease is answered, in ms, after it took effect. */
  releaseAnswerDelayMs?: number;
  /** Platform in GET /v1/leases/<id> (default "ios"). */
  leasePlatform?: string;
  /** What `simctl get_app_container … data` prints (an app's data container on the "Mac"). */
  container?: string;
  /** Runs the guard's build commands (#45). */
  buildRunner?: import("@tapdance/provider-simlock").CommandRunner;
  /** The Files app's local-storage group container (`get_app_container com.apple.DocumentsApp groups`). */
  filesGroup?: string;
  /** The "Mac's" DiagnosticReports folder (#59). */
  crashDir?: string;
  /** What adb/simctl `install` prints on stderr when the fake device refuses it (exit 1). */
  installFails?: string;
  /** What simctl `addmedia` prints on stderr, from the path it was given, when the fake device refuses the file (exit 1). */
  addmediaFails?: (path: string) => string;
}

/**
 * An APK that Android's aapt2 linked (build-tools 36.0.0) from a manifest with package
 * com.measify.pianolune, versionCode 3 and versionName 1.2.0, and nothing else.
 */
const REAL_APK = Buffer.from(
  "UEsDBAAAAAAIAAAAIQAPahMmlgEAAMwDAAATAAAAQW5kcm9pZE1hbmlmZXN0LnhtbJVSu07DQBCci3FiEghGAglESgpE4QAFQpShR0hIVBSYmJAoL8s2SOko+QYKvoCCgi+gRlR8B78Ac8vFcYwiwVnju53b2d3bOwsO3ixAoYaLAuBiMs4z6yqxRTSINvFIPBEvxCvxQXwSNQUkxD3xQLwTNnrwcYkrzkAFt1xFiNHBEAMc8R+Q+b1zTFVfdpbRJNNHyJ0emVMqujib8gbW/+A1zjZIY9vYhYc9YodWgda+sCdU+PQb0irJKmCcIdlAavWZJ2SeDrP6SNIqVk0VnsT3JXMLI9phGrGHG846+za7mfALcYg6v5jqNnf6ovRyeT0Tuy7Zu5wj+sZiT9fnSISB5NYeiZwiJNekzse1ZF+TE+jqW1RG1DRYme5eMKNv/9FM7g+4Uw5fmH5nSm0UlKoRka1UTEC5jKp7D3xxONJf2uSfM7weC1yv8CuZd1mRmKnOtcZauUPdB1i24ayM36bh5oii8Sua/UXOZcOVDVfNafV6KcO5pt6DTB495k29KlMv5C5+4uvZMufP66xcX8bnVzP69Q1QSwMEAAAAAAAAAAAhAAtQNhMoAAAAKAAAAA4AAQByZXNvdXJjZXMuYXJzYwACAAwAKAAAAAAAAAABABwAHAAAAAAAAAAAAAAAAAEAABwAAAAAAAAAUEsBAgAAAAAAAAgAAAAhAA9qEyaWAQAAzAMAABMAAAAAAAAAAAAAAAAAAAAAAEFuZHJvaWRNYW5pZmVzdC54bWxQSwECAAAAAAAAAAAAACEAC1A2EygAAAAoAAAADgAAAAAAAAAAAAAAAADHAQAAcmVzb3VyY2VzLmFyc2NQSwUGAAAAAAIAAgB9AAAAHAIAAAAA",
  "base64",
);

async function fakeSimlock(options: FakeOptions = {}): Promise<Upstream> {
  const seen: Upstream["seen"] = [];
  const live = new Set<string>();
  const udidOf = (leaseId: string) => options.udids?.[leaseId] ?? SIM_UDID;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    seen.push({ method: req.method ?? "", path: req.url ?? "", body, headers: req.headers });
    const lease = /^\/v1\/leases\/([0-9a-f]{32})/.exec(req.url ?? "");
    if (req.url === "/v1/agent-device/rpc") {
      const call = JSON.parse(body) as { method: string; params: { leaseId: string } };
      if (call.method.endsWith("lease.allocate") && options.allocateError) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: 1, error: options.allocateError }));
        return;
      }
      if (call.method.endsWith("lease.release") && options.releaseError) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: 1, error: options.releaseError }));
        return;
      }
      if (call.method.endsWith("lease.allocate") && options.allocateDelayMs) await new Promise((r) => setTimeout(r, options.allocateDelayMs));
      if (call.method.endsWith("lease.allocate")) live.add(call.params.leaseId);
      if (call.method.endsWith("lease.release")) live.delete(call.params.leaseId);
      if (call.method.endsWith("lease.release") && options.releaseAnswerDelayMs) await new Promise((r) => setTimeout(r, options.releaseAnswerDelayMs));
      const command = (call.params as { command?: string }).command;
      if (command === "devices" && options.devicesRaw !== undefined) {
        res.writeHead(200, { "content-type": options.devicesRaw.contentType }).end(options.devicesRaw.body);
        return;
      }
      if (command === "devices" && options.devicesAnswer !== undefined) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(options.devicesAnswer));
        return;
      }
      // A screenshot answers with a downloadable artifact named after the lease, as agent-device does.
      const artifact = command === "screenshot" ? { artifacts: [{ artifactId: `art-${call.params.leaseId.slice(0, 4)}` }] } : {};
      // `devices` answers as Simlock's front does: the device of every lease its one principal holds,
      // and every guard token is that one principal.
      const devices = command === "devices" ? { data: { devices: [...live].map((l) => ({ id: udidOf(l), name: `device of ${l.slice(0, 4)}` })) } } : {};
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", result: { ok: true, echo: call, ...artifact, ...devices } }));
      return;
    }
    if (lease && req.method === "GET" && !req.url!.includes("/stream")) {
      if (options.leaseDelayMs) await new Promise((r) => setTimeout(r, options.leaseDelayMs));
      res.writeHead(live.has(lease[1]!) ? 200 : 404, { "content-type": "application/json" }).end(
        JSON.stringify({ lease: { id: lease[1], platform: options.leasePlatform ?? "ios", udid: udidOf(lease[1]!), createdAt: new Date(Date.now() - 600_000).toISOString() } }),
      );
      return;
    }
    if (lease && req.method === "DELETE" && options.releaseAnswerDelayMs) await new Promise((r) => setTimeout(r, options.releaseAnswerDelayMs));
    if (req.url === "/v1/status" && options.status !== undefined) {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(options.status));
      return;
    }
    if (lease && req.url!.endsWith("/exec")) {
      const args = (JSON.parse(body || "{}") as { args?: string[] }).args ?? [];
      if (args[0] === "install" && options.installFails !== undefined) {
        res.writeHead(200, { "content-type": "text/event-stream" }).end(`event: output\ndata: ${JSON.stringify({ stream: "stderr", chunk: options.installFails })}\n\nevent: exit\ndata: {"exitCode":1}\n\n`);
        return;
      }
      if (args[0] === "addmedia" && options.addmediaFails !== undefined) {
        res.writeHead(200, { "content-type": "text/event-stream" }).end(`event: output\ndata: ${JSON.stringify({ stream: "stderr", chunk: options.addmediaFails(args.at(-1)!) })}\n\nevent: exit\ndata: {"exitCode":1}\n\n`);
        return;
      }
      const printed =
        args[0] === "get_app_container" && args.at(-1) === "groups"
          ? options.filesGroup
            ? `group.com.apple.FileProvider.LocalStorage\t${options.filesGroup}\ngroup.com.apple.other\t/tmp/other\n`
            : undefined
          : args[0] === "get_app_container" && options.container
            ? `${options.container}\n`
            : undefined;
      const out = printed ? `event: output\ndata: ${JSON.stringify({ stream: "stdout", chunk: printed })}\n\n` : "";
      res.writeHead(200, { "content-type": "text/event-stream" }).end(`${out}event: exit\ndata: {"exitCode":0}\n\n`);
      return;
    }
    if (req.url?.startsWith("/v1/agent-device/upload")) {
      // Like Simlock 0.5.0's front: a preflight reply's ticket carries the caller's own Authorization.
      const ticket = req.url.endsWith("/preflight") ? { upload: { url: "http://127.0.0.1:9/v1/agent-device/upload/direct/up", headers: { authorization: req.headers["authorization"] ?? "" } } } : {};
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ uploaded: body.length, uploadId: `up-${req.headers["x-agent-device-lease-id"] ?? "none"}`.slice(0, 7), ...ticket }));
      return;
    }
    if (req.url?.startsWith("/v1/agent-device/artifacts/")) {
      res.writeHead(200, { "content-type": "image/png" }).end("PNGDATA");
      return;
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ leases: [{ id: A }, { id: B }], devices: [] }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const address = server.address() as { port: number };
  return { server, url: `http://127.0.0.1:${address.port}`, seen, live };
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

async function setup(overrides: Partial<GuardPolicy> = {}, fake: FakeOptions = {}, extra: Partial<GuardOptions> = {}) {
  const home = await mkdtemp(join(tmpdir(), "td-guard-"));
  const env = { TAPDANCE_HOME: home };
  const upstream = await fakeSimlock(fake);
  const policy = GuardPolicySchema.parse({ listen: { host: "127.0.0.1", port: 0 }, ...overrides });
  const guard = await startGuard({
    ...extra,
    upstream: { kind: "local", baseUrl: upstream.url, token: "slk_LOCALONLYSECRET", tenant: "local", runId: "r", clientId: "c", source: "test" },
    policy,
    env,
    ...(fake.buildRunner ? { buildRunner: fake.buildRunner } : {}),
    ...(fake.crashDir ? { crashReportsDir: fake.crashDir } : {}),
  });
  cleanups.push(guard.close, () => new Promise((r) => upstream.server.close(() => r())));
  const tokens = new GuardTokens(env);
  const alice = await tokens.issue("alice-vps", 7);
  const mallory = await tokens.issue("mallory-vps", 7);
  const call = (secret: string | undefined, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    fetch(`${guard.url}${path}`, {
      method,
      headers: { ...(secret ? { authorization: `Bearer ${secret}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers },
      ...(body !== undefined ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}),
    });
  // agent-device names a command's lease in meta (and flags), the copies Simlock reads; a test that
  // gives only `leaseId` gets the meta copy too, as the real client sends it.
  const withMeta = (method: string, params: Record<string, unknown>) =>
    method === "agent_device.command" && typeof params["leaseId"] === "string" && params["meta"] === undefined ? { ...params, meta: { leaseId: params["leaseId"] } } : params;
  const rpc = (secret: string, method: string, params: Record<string, unknown>) => call(secret, "POST", "/v1/agent-device/rpc", { jsonrpc: "2.0", id: 1, method, params: withMeta(method, params) });
  const allocate = (secret: string, leaseId: string, extra: Record<string, unknown> = {}) => rpc(secret, "agent_device.lease.allocate", { leaseId, platform: "ios", ...extra });
  const exec = (secret: string, leaseId: string, tool: string, args: string[]) => call(secret, "POST", `/v1/leases/${leaseId}/exec`, { tool, args });
  const forwardedExecs = () => upstream.seen.filter((s) => s.path.endsWith("/exec"));
  return { env, home, url: guard.url, upstream, tokens, alice, mallory, call, rpc, allocate, exec, forwardedExecs, policy };
}

describe("worker guard vs a malicious remote client", () => {
  it("1. cannot run arbitrary shell commands (simctl spawn, adb shell)", async () => {
    // `adb shell` runs inside the emulator's VM, not on the Mac; the owner can turn it off
    // (allow.deviceShell), and with it off every shell form below is refused before Simlock.
    const t = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, deviceShell: false } });
    await t.allocate(t.alice.secret, A);
    for (const [tool, args] of [
      ["simctl", ["spawn", "booted", "/bin/sh", "-c", "id"]],
      ["simctl", ["spawn", "/bin/zsh"]],
      ["adb", ["shell", "sh", "-c", "id"]],
      ["adb", ["shell", "am", "force-stop", "com.x; rm -rf /"]],
      ["sh", ["-c", "id"]],
    ] as const) {
      expect((await t.exec(t.alice.secret, A, tool, [...args])).status).toBe(403);
    }
    expect(t.forwardedExecs()).toHaveLength(0);
  });

  it("2. cannot use sudo", async () => {
    // `adb shell` runs inside the emulator's VM, not on the Mac; the owner can turn it off
    // (allow.deviceShell), and with it off every shell form below is refused before Simlock.
    const t = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, deviceShell: false } });
    await t.allocate(t.alice.secret, A);
    expect((await t.exec(t.alice.secret, A, "simctl", ["spawn", "booted", "sudo", "-n", "true"])).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "adb", ["shell", "su", "-c", "id"])).status).toBe(403);
    expect(t.forwardedExecs()).toHaveLength(0);
  });

  it("3. cannot read personal files (pull, cat, traversal, raw routes)", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    expect((await t.exec(t.alice.secret, A, "adb", ["pull", "/Users/owner/.ssh/id_ed25519", "/tmp/x"])).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "simctl", ["spawn", "booted", "cat", "/Users/owner/Documents/secret.txt"])).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "simctl", ["get_app_container", "booted", "com.x"])).status).toBe(403);
    expect((await t.call(t.alice.secret, "GET", "/v1/../../etc/passwd")).status).toBe(404);
    expect((await t.call(t.alice.secret, "GET", "/v1/agent-device/artifacts/..%2F..%2Fetc%2Fpasswd")).status).toBe(404);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "pull", leaseId: A, positionals: ["/Users/owner/.zshrc"] })).status).toBe(403);
    expect(t.forwardedExecs()).toHaveLength(0);
  });

  it("4. cannot delete files outside the workspace", async () => {
    // `adb shell` runs inside the emulator's VM, not on the Mac; the owner can turn it off
    // (allow.deviceShell), and with it off every shell form below is refused before Simlock.
    const t = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, deviceShell: false } });
    await t.allocate(t.alice.secret, A);
    expect((await t.exec(t.alice.secret, A, "simctl", ["spawn", "booted", "rm", "-rf", "/Users/owner"])).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "simctl", ["delete", "all"])).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "adb", ["shell", "rm", "-rf", "/sdcard"])).status).toBe(403);
    expect(t.forwardedExecs()).toHaveLength(0);
  });

  it("5. cannot reach the Keychain", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    expect((await t.exec(t.alice.secret, A, "simctl", ["spawn", "booted", "security", "find-generic-password", "-a", "owner"])).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "simctl", ["keychain", "booted", "add-root-cert", "/tmp/ca.pem"])).status).toBe(403);
    expect(t.forwardedExecs()).toHaveLength(0);
  });

  it("6. cannot change the local policy or mint credentials", async () => {
    const t = await setup();
    const before = await readFile(t.tokens.path, "utf8");
    for (const [m, p] of [["PUT", "/v1/policy"], ["POST", "/v1/tokens"], ["POST", "/v1/config"], ["POST", "/guard/policy"], ["POST", "/v1/workers/x/drain"], ["POST", "/v1/update"]] as const) {
      expect((await t.call(t.alice.secret, m, p, { profile: "anything", allow: { shell: true } })).status).toBe(404);
    }
    expect(await readFile(t.tokens.path, "utf8")).toBe(before);
    expect(t.upstream.seen.filter((s) => !s.path.startsWith("/v1/leases/"))).toHaveLength(0);
  });

  it("6b. no route changes limits.maxSessions: the owner's file is untouched and the limit still holds (malicious client, MOCKED Simlock)", async () => {
    const t = await setup();
    // The owner's file, as `tapdance worker guard policy --max-sessions` writes it on the host.
    const file = join(t.home, "worker", "policy.json");
    await writeFile(file, `${JSON.stringify(t.policy, null, 2)}\n`, { mode: 0o600 });
    const before = await readFile(file, "utf8");
    const wanted = { limits: { maxSessions: 16 }, maxSessions: 16 };
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
      for (const path of ["/v1/policy", "/v1/policy/limits", "/v1/limits", "/v1/limits/maxSessions", "/v1/guard/policy", "/v1/worker/policy", "/v1/worker/policy.json", "/v1/config", "/v1/settings", "/policy", "/worker/policy.json"]) {
        expect({ method, path, status: (await t.call(t.alice.secret, method, path, method === "GET" ? undefined : wanted)).status }).toEqual({ method, path, status: 404 });
      }
    }
    // Nor through the routes that exist: an RPC method of that name, or a lease request that carries a limit.
    expect((await t.rpc(t.alice.secret, "agent_device.policy.set", wanted)).status).toBe(403);
    expect((await t.rpc(t.alice.secret, "policy.set", wanted)).status).toBe(403);
    expect(t.upstream.seen).toHaveLength(0);
    expect((await t.allocate(t.alice.secret, A, { ...wanted, policy: wanted, flags: wanted, meta: wanted })).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, B, { ...wanted, policy: wanted, flags: wanted, meta: wanted })).status).toBe(429);
    expect((await t.allocate(t.alice.secret, C, wanted)).status).toBe(429);
    expect(await readFile(file, "utf8")).toBe(before);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it("7. a lease only covers its own device; another client cannot use or release it", async () => {
    const t = await setup({ limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 1, tokenDays: 7 } });
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    expect((await t.rpc(t.mallory.secret, "agent_device.command", { command: "press", leaseId: A })).status).toBe(403);
    expect((await t.rpc(t.mallory.secret, "agent_device.lease.release", { leaseId: A })).status).toBe(403);
    expect((await t.exec(t.mallory.secret, A, "simctl", ["terminate", "com.example.app"])).status).toBe(404);
    expect((await t.call(t.mallory.secret, "DELETE", `/v1/leases/${A}`)).status).toBe(404);
    expect((await t.allocate(t.mallory.secret, A)).status).toBe(409); // cannot take over a lease id
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "press", leaseId: A })).status).toBe(200);
  });

  it("8. one session cannot see another session's leases, stream or logs", async () => {
    const t = await setup({ limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 1, tokenDays: 7 } });
    await t.allocate(t.alice.secret, A);
    await t.allocate(t.mallory.secret, B);
    const status = (await (await t.call(t.mallory.secret, "GET", "/v1/status")).json()) as { leases: Array<{ id: string }> };
    expect(status.leases.map((l) => l.id)).toEqual([B]);
    expect((await t.call(t.mallory.secret, "GET", `/v1/leases/${A}/stream`)).status).toBe(404);
    expect((await t.call(t.mallory.secret, "GET", `/v1/leases/${A}`)).status).toBe(404);
    expect((await t.exec(t.mallory.secret, A, "adb", ["logcat", "-d", "-t", "10"])).status).toBe(404);
  });

  it("9. rejects missing, wrong and expired credentials", async () => {
    const t = await setup();
    expect((await t.call(undefined, "GET", "/v1/status")).status).toBe(401);
    expect((await t.call("tdg_guessing", "GET", "/v1/status")).status).toBe(401);
    expect((await t.call("slk_LOCALONLYSECRET", "GET", "/v1/status")).status).toBe(401); // the local Simlock token is not a guard token
    const file = JSON.parse(await readFile(t.tokens.path, "utf8")) as Array<{ id: string; expiresAt: string }>;
    file[0]!.expiresAt = new Date(Date.now() - 1000).toISOString();
    const { writeFile } = await import("node:fs/promises");
    await writeFile(t.tokens.path, JSON.stringify(file), { mode: 0o600 });
    expect((await t.call(t.alice.secret, "GET", "/v1/status")).status).toBe(401);
  });

  it("10. revoking stops a client on its next request", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "snapshot", leaseId: A })).status).toBe(200);
    await t.tokens.revoke(t.alice.token.id);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "snapshot", leaseId: A })).status).toBe(401);
  });

  it("11. device-only mode refuses builds and code-running commands", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    for (const command of ["install-from-source", "replay", "test", "batch", "metro", "push", "perf", "trace", "debug", "settings", "doctor"]) {
      expect((await t.rpc(t.alice.secret, "agent_device.command", { command, leaseId: A })).status, command).toBe(403);
    }
    // Their device-only forms pass; host-touching forms do not.
    const rpc = (command: string, positionals: string[], extra: Record<string, unknown> = {}) => t.rpc(t.alice.secret, "agent_device.command", { command, leaseId: A, positionals, ...extra });
    expect((await rpc("perf", ["frames"])).status).toBe(200);
    expect((await rpc("perf", ["memory", "sample"])).status).toBe(200);
    expect((await rpc("perf", ["memory"])).status).toBe(200);
    expect((await rpc("perf", ["memory", "snapshot"])).status).toBe(403);
    expect((await rpc("perf", ["cpu", "profile", "start"], { flags: { leaseId: A, kind: "xctrace", out: "/Users/owner/x.trace" } })).status).toBe(403);
    expect((await rpc("settings", ["appearance", "dark"])).status).toBe(200);
    expect((await rpc("settings", ["permission", "grant", "screen-recording"])).status).toBe(403);
    expect((await rpc("settings", ["shell-hack", "on"])).status).toBe(403);
    // agent-device's audio probe captures the host's system audio with ScreenCaptureKit (macOS Screen
    // Recording permission): never reachable through the guard.
    expect((await rpc("audio", ["probe", "start", "5"])).status).toBe(403);
    expect((await rpc("push", ["com.example.app", "/Users/owner/.ssh/id_rsa"])).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "xcodebuild", ["-scheme", "Evil", "build"])).status).toBe(403);
    expect((await t.call(t.alice.secret, "POST", "/v1/lease-requests", { platform: "ios" })).status).toBe(404);
    expect(GuardPolicySchema.safeParse({ profile: "approved-build" }).success).toBe(false);
  });

  it("11b. screenshot and record outputs: only agent-device's own /tmp names, never a host path (malicious client, MOCKED Simlock)", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const rpc = (command: string, positionals: string[], extra: Record<string, unknown> = {}) => t.rpc(t.alice.secret, "agent_device.command", { command, leaseId: A, positionals, ...extra });
    const forwarded = () => t.upstream.seen.filter((s) => s.path.endsWith("/v1/agent-device/rpc")).length;
    const shot = "/tmp/agent-device-screenshot-1731062400000-k3x9qa.png";
    const video = "/tmp/agent-device-recording-1731062400000-z81mpq.mp4";
    // What agent-device's own client sends to a remote daemon passes.
    expect((await rpc("screenshot", [shot])).status).toBe(200);
    expect((await rpc("screenshot", [], { flags: { leaseId: A, out: shot } })).status).toBe(200);
    expect((await rpc("screenshot", [])).status).toBe(200);
    expect((await rpc("record", ["start", video])).status).toBe(200);
    expect((await rpc("record", ["stop"])).status).toBe(200);
    const before = forwarded();
    for (const [command, positionals, extra] of [
      ["screenshot", ["/Users/owner/.ssh/authorized_keys"], {}],
      ["screenshot", [], { flags: { leaseId: A, out: "/Users/owner/.zshrc" } }],
      ["screenshot", ["authorized_keys"], { meta: { leaseId: A, cwd: "/Users/owner/.ssh" } }],
      ["screenshot", ["/tmp/agent-device-screenshot-1731062400000-k3x9qa.png/../../Users/owner/x"], {}],
      ["screenshot", ["/tmp/agent-device-screenshot-1-a.png"], {}],
      ["screenshot", [shot], { flags: { leaseId: A, out: "/Users/owner/x.png" } }],
      ["screenshot", [shot, "/Users/owner/x"], {}],
      ["screenshot", [shot], { flags: { leaseId: A, saveScript: "/Users/owner/x.sh" } }],
      ["record", ["start", "/Users/owner/Library/LaunchAgents/x.plist"], {}],
      ["record", ["start"], { flags: { leaseId: A, out: "/Users/owner/x.mp4" } }],
      ["record", ["start", "/tmp/agent-device-screenshot-1731062400000-k3x9qa.png"], {}],
      ["record", ["stop", "/Users/owner/x.mp4"], {}],
      ["record", ["delete", video], {}],
      ["open", ["com.example.app"], { flags: { leaseId: A, saveScript: "/Users/owner/x.ad" } }],
      ["open", ["com.example.app"], { flags: { leaseId: A, iosXctestDerivedDataPath: "/Users/owner/DerivedData" } }],
      ["snapshot", [], { flags: { leaseId: A, out: "/Users/owner/x.json" } }],
      ["logs", [], { flags: { leaseId: A, path: "/Users/owner/x.log" } }],
    ] as Array<[string, string[], Record<string, unknown>]>) {
      expect((await rpc(command, positionals, extra)).status, `${command} ${JSON.stringify([positionals, extra])}`).toBe(403);
    }
    // No refused request reached Simlock.
    expect(forwarded()).toBe(before);
  });

  it("12. limits stop runaway sessions, oversized uploads and long leases", async () => {
    const t = await setup({ limits: { maxSessions: 1, maxLeaseMinutes: 30, maxUploadMB: 1, tokenDays: 7 } });
    expect((await t.allocate(t.alice.secret, A, { ttlMs: 24 * 3_600_000 })).status).toBe(200);
    const forwarded = JSON.parse(t.upstream.seen.find((s) => s.path === "/v1/agent-device/rpc")!.body) as { params: { ttlMs: number } };
    expect(forwarded.params.ttlMs).toBe(30 * 60_000);
    expect((await t.allocate(t.mallory.secret, C)).status).toBe(429);
    const big = "x".repeat(2 * 1024 * 1024);
    expect((await t.call(t.alice.secret, "POST", "/v1/agent-device/upload", big, { "content-type": "application/octet-stream" })).status).toBe(413);
  });

  it("allows the normal device flow and records it in the audit log", async () => {
    const t = await setup();
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "press", leaseId: A, selector: 'label="Sign in"' })).status).toBe(200);
    expect((await t.exec(t.alice.secret, A, "simctl", ["terminate", "com.example.app"])).status).toBe(200);
    expect((await t.exec(t.alice.secret, A, "simctl", ["spawn", "log", "show", "--last", "3m", "--style", "compact"])).status).toBe(200);
    expect((await t.exec(t.alice.secret, A, "adb", ["logcat", "-d", "-v", "threadtime", "-t", "200"])).status).toBe(200);
    const forwarded = t.upstream.seen.filter((s) => s.path.endsWith("/exec"));
    expect(forwarded).toHaveLength(3);
    for (const s of t.upstream.seen) expect(s.body).not.toContain("tdg_");
    const auditFile = join(t.home, "worker", "audit.log");
    const log = await readFile(auditFile, "utf8");
    expect(log).toContain('"decision":"allow"');
    expect(log).not.toContain(t.alice.secret);
    expect(log).not.toContain("slk_");
    expect((await stat(auditFile)).mode & 0o777).toBe(0o600);
  });

  it("an unauthenticated caller cannot write long audit lines (path and reason are cut to 200 characters)", async () => {
    const t = await setup();
    const long = `/v1/${"x".repeat(8000)}`;
    expect((await t.call(undefined, "GET", long)).status).toBe(404);
    expect((await t.call(undefined, "GET", `/v1/status?${"q".repeat(8000)}`)).status).toBe(401);
    const lines = (await readFile(join(t.home, "worker", "audit.log"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { path: string; reason: string });
    expect(lines).toHaveLength(2);
    expect(lines[0]!.path).toHaveLength(200);
    expect(lines[0]!.path.endsWith("…")).toBe(true);
    expect(lines[0]!.reason).toHaveLength(200);
    expect(lines[0]!.reason.endsWith("…")).toBe(true);
    expect(lines[1]).toMatchObject({ path: "/v1/status", reason: "unauthenticated" });
    for (const l of lines) expect(JSON.stringify(l).length).toBeLessThan(700);
  });

  it("rotates the audit log by size, keeping one older file (mode 600)", async () => {
    const home = await mkdtemp(join(tmpdir(), "td-audit-"));
    const env = { TAPDANCE_HOME: home };
    const file = join(home, "worker", "audit.log");
    const entry = (n: number) => ({ method: "GET", path: `/v1/n${n}`, decision: "deny" as const, reason: "unauthenticated" });
    for (let n = 0; n < 3; n++) await audit(entry(n), env, 200);
    // Each line is ~100 bytes: the third write found the file at or over 200 bytes and rotated first.
    expect(await readFile(`${file}.1`, "utf8")).toContain("/v1/n1");
    expect(await readFile(file, "utf8")).toContain("/v1/n2");
    expect(await readFile(file, "utf8")).not.toContain("/v1/n0");
    for (let n = 3; n < 5; n++) await audit(entry(n), env, 200);
    // The next rotation replaces the older .1.
    expect(await readFile(`${file}.1`, "utf8")).not.toContain("/v1/n1");
    expect(await readFile(`${file}.1`, "utf8")).toContain("/v1/n3");
    expect(await readFile(file, "utf8")).toContain("/v1/n4");
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await stat(`${file}.1`)).mode & 0o777).toBe(0o600);
  });

  it("writes audit lines in the order they were issued, with times that never go back, when no caller waits", async () => {
    const home = await mkdtemp(join(tmpdir(), "td-audit-"));
    const env = { TAPDANCE_HOME: home };
    const issued = Array.from({ length: 200 }, (_, n) => audit({ method: "GET", path: `/v1/n${n}`, decision: "allow" }, env));
    await Promise.all(issued);
    const lines = (await readFile(join(home, "worker", "audit.log"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { at: string; path: string });
    expect(lines.map((l) => l.path)).toEqual(issued.map((_, n) => `/v1/n${n}`));
    for (let n = 1; n < lines.length; n++) expect(lines[n]!.at >= lines[n - 1]!.at).toBe(true);
  });

  it("disabling a capability in the local policy refuses it", async () => {
    const t = await setup({ allow: { install: false, interaction: true, inspection: true, screenshots: true, recording: false, logs: false, streaming: false, input: false, physicalDevices: false } });
    await t.allocate(t.alice.secret, A);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "install", leaseId: A })).status).toBe(403);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "record", leaseId: A, positionals: ["start"] })).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "adb", ["logcat", "-d"])).status).toBe(403);
    expect((await t.call(t.alice.secret, "GET", `/v1/leases/${A}/stream`)).status).toBe(403);
    expect((await t.call(t.alice.secret, "POST", "/v1/agent-device/upload", "x", { "content-type": "application/octet-stream" })).status).toBe(403);
  });
});

describe("worker guard: lease ids in real agent-device requests", () => {
  it("reads the lease from meta/flags and refuses conflicting copies", async () => {
    const t = await setup({ limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 1, tokenDays: 7 } });
    await t.allocate(t.alice.secret, A);
    await t.allocate(t.mallory.secret, B);
    const real = (lease: { meta: string; flags: string }) => ({ session: "s", command: "snapshot", positionals: [], flags: { leaseId: lease.flags }, meta: { leaseId: lease.meta }, token: "tdg_client_side" });
    expect((await t.rpc(t.alice.secret, "agent_device.command", real({ meta: A, flags: A }))).status).toBe(200);
    expect((await t.rpc(t.alice.secret, "agent_device.command", real({ meta: A, flags: B }))).status).toBe(403);
    expect((await t.rpc(t.mallory.secret, "agent_device.command", real({ meta: A, flags: A }))).status).toBe(403);
    const forwarded = t.upstream.seen.filter((s) => s.path === "/v1/agent-device/rpc").map((s) => s.body);
    expect(forwarded.some((b) => b.includes("tdg_client_side"))).toBe(false);
  });

  it("refuses a lease id only in a field Simlock does not read (mocked Simlock)", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const before = t.upstream.seen.length;
    const raw = (method: string, params: Record<string, unknown>) => t.call(t.alice.secret, "POST", "/v1/agent-device/rpc", { jsonrpc: "2.0", id: 1, method, params });
    // Simlock reads a command's lease from meta.leaseId ?? flags.leaseId; params.leaseId alone (even the
    // client's own lease) would reach it as an unleased command.
    expect((await raw("agent_device.command", { command: "snapshot", leaseId: A })).status).toBe(403);
    // A non-string copy in the field Simlock reads first does not let a string in another field stand in.
    expect((await raw("agent_device.command", { command: "snapshot", meta: { leaseId: 5 }, flags: { leaseId: A } })).status).toBe(403);
    expect((await raw("agent_device.command", { command: "snapshot", leaseId: A, meta: { leaseId: false } })).status).toBe(403);
    // Lease calls: Simlock reads params.leaseId only.
    expect((await raw("agent_device.lease.release", { flags: { leaseId: A } })).status).toBe(403);
    expect((await raw("agent_device.lease.heartbeat", { meta: { leaseId: A } })).status).toBe(403);
    expect(t.upstream.seen.length).toBe(before);
    // The shapes agent-device sends still pass.
    expect((await raw("agent_device.command", { command: "snapshot", flags: { leaseId: A } })).status).toBe(200);
    expect((await raw("agent_device.command", { command: "snapshot", meta: { leaseId: A }, flags: { leaseId: A } })).status).toBe(200);
    expect((await raw("agent_device.lease.heartbeat", { leaseId: A, ttlMs: 1000 })).status).toBe(200);
  });
});

describe("worker guard: hardening", () => {
  const two = { limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 1, tokenDays: 7 } };

  it("refuses physical devices unless the local policy allows them", async () => {
    const t = await setup();
    expect((await t.allocate(t.alice.secret, A, { physical: true })).status).toBe(403);
    expect((await t.allocate(t.alice.secret, A, { flags: { physical: true } })).status).toBe(403);
    expect(t.upstream.seen).toHaveLength(0);
    const allowed = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, physicalDevices: true } });
    expect((await allowed.allocate(allowed.alice.secret, A, { physical: true })).status).toBe(200);
  });

  it("parallel allocates cannot pass the session cap", async () => {
    const t = await setup(two, { leaseDelayMs: 50 });
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    const ids = ["1", "2", "3", "4", "5"].map((d) => d.repeat(32));
    const statuses = await Promise.all(ids.map((id) => t.allocate(t.mallory.secret, id).then((r) => r.status)));
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
  });

  it("frees a slot once Simlock no longer knows the lease", async () => {
    const t = await setup();
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    expect((await t.rpc(t.alice.secret, "agent_device.lease.release", { leaseId: A })).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, B)).status).toBe(200);
  });

  it("status shows only this token's waiting requests and devices", async () => {
    const status = {
      leases: [{ id: A, deviceId: "dev-a" }, { id: B, deviceId: "dev-b" }],
      waiting: [{ id: "w1", requesterId: A }, { id: "w2", requesterId: B }, { id: "w3", requesterId: "someone-else" }],
      devices: [{ id: "dev-a", state: "leased" }, { id: "dev-b", state: "leased" }, { id: "dev-c", state: "idle" }],
    };
    const t = await setup(two, { status });
    await t.allocate(t.alice.secret, A);
    await t.allocate(t.mallory.secret, B);
    const seen = (await (await t.call(t.mallory.secret, "GET", "/v1/status")).json()) as typeof status;
    expect(seen.leases.map((l) => l.id)).toEqual([B]);
    expect(seen.waiting.map((w) => w.requesterId)).toEqual([B]);
    expect(seen.devices.map((d) => d.id)).toEqual(["dev-b"]);
    expect((seen as { devicesScope?: string }).devicesScope).toBe("held");
  });

  it("an allocate answered with a JSON-RPC error leaves no ownership behind", async () => {
    const t = await setup({}, { allocateError: { code: -32000, message: "NO_CAPACITY" } });
    const r = await t.allocate(t.alice.secret, A);
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ error: { message: "NO_CAPACITY" } });
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "snapshot", leaseId: A })).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "simctl", ["terminate", "com.x"])).status).toBe(404);
  });

  it("allows exactly the exec argument lists the provider sends (MOCKED Simlock fetch)", async () => {
    const bodies: unknown[] = [];
    const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/exec") && init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { args: string[] };
        bodies.push(body);
        const stdout = body.args.includes("pidof") ? "1234" : "";
        const events = `${stdout ? `event: output\ndata: ${JSON.stringify({ stream: "stdout", chunk: stdout })}\n\n` : ""}event: exit\ndata: {"exitCode":0}\n\n`;
        return new Response(events, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const provider = new SimlockProvider(
      { kind: "remote", baseUrl: "http://127.0.0.1:1", token: "tdg_test", tenant: "tapdance", runId: "tapdance", clientId: "c", source: "test" },
      {},
      fakeFetch,
    );
    const handle = (platform: "android" | "ios"): LeaseHandle => ({
      provider: "simlock",
      leaseId: A,
      sessionId: "s",
      platform,
      model: "m",
      osVersion: "1",
      physical: false,
      deviceId: "d",
      location: { kind: "remote", endpoint: "http://127.0.0.1:1" },
      ttlMs: 60_000,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      providerData: {},
    });
    for (const platform of ["android", "ios"] as const) {
      await provider.stopApp(handle(platform), "com.x");
      await provider.logs(handle(platform), { lines: 50, appId: "com.x" });
      await provider.logs(handle(platform), { lines: 50 });
      await provider.crashLogs(handle(platform), { lines: 50, appId: "com.x" });
      await provider.crashLogs(handle(platform), { lines: 50 });
      await provider.logs(handle(platform), { lines: 20_000 });
      await provider.logs(handle(platform), { lines: 50, appId: "com.x", filter: { contains: "ANR in" } });
      await provider.crashLogs(handle(platform), { lines: 50, filter: { level: "fault" } });
    }
    expect(bodies.length).toBeGreaterThanOrEqual(11);
    expect(bodies).toContainEqual({ tool: "adb", args: ["logcat", "-d", "-v", "threadtime", "-t", "50", "--pid=1234"] });
    expect(bodies).toContainEqual({ tool: "adb", args: ["logcat", "-d", "-v", "threadtime", "-t", "20000"] });
    // A search reads the whole buffer (#82).
    expect(bodies).toContainEqual({ tool: "adb", args: ["logcat", "-d", "-v", "threadtime", "--pid=1234"] });
    expect(bodies).toContainEqual({ tool: "adb", args: ["logcat", "-d", "-b", "crash", "-v", "threadtime"] });
    const policy = GuardPolicySchema.parse({});
    for (const body of bodies) expect(execOf(body, policy), JSON.stringify(body)).toMatchObject({ ok: true });
    // Malicious: a streaming logcat (no -d) would hold an exec slot until it times out.
    expect(execOf({ tool: "adb", args: ["logcat", "-v", "threadtime"] }, policy)).toMatchObject({ ok: false });
    expect(execOf({ tool: "adb", args: ["logcat", "-t", "50"] }, policy)).toMatchObject({ ok: false });
  });

  it("13a. installs take only this client's uploads, never a path on the host; diff reads no files (malicious client, MOCKED Simlock)", async () => {
    const t = await setup({ limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 1, tokenDays: 7 } });
    await t.allocate(t.alice.secret, A);
    const forwarded = () => t.upstream.seen.filter((s) => s.path.endsWith("/v1/agent-device/rpc")).length;
    const pre = await t.call(t.alice.secret, "POST", "/v1/agent-device/upload/preflight", { sha256: "x" }, { "x-agent-device-lease-id": A });
    const { uploadId } = (await pre.json()) as { uploadId: string };
    const cmd = (command: string, positionals: string[], meta: Record<string, unknown> = {}) =>
      t.rpc(t.alice.secret, "agent_device.command", { command, leaseId: A, positionals, meta: { leaseId: A, ...meta } });
    // What agent-device's own client sends after uploading passes.
    expect((await cmd("install", ["/Users/someone/app.apk"], { uploadedArtifactId: uploadId })).status).toBe(200);
    expect((await cmd("reinstall", ["com.example.app", "./app.apk"], { uploadedArtifactId: uploadId })).status).toBe(200);
    expect((await cmd("diff", ["snapshot"])).status).toBe(200);
    const before = forwarded();
    for (const [command, positionals, meta] of [
      // No upload id: agent-device would install the path from this host's own disk.
      ["install", ["/Users/owner/Library/Developer/Some.app"], {}],
      ["install", ["remote:/Users/owner/x.apk"], {}],
      ["reinstall", ["com.example.app", "/Users/owner/x.ipa"], {}],
      // An upload id this client never made, or not a string.
      ["install", ["x.apk"], { uploadedArtifactId: "00000000-0000-4000-8000-000000000000" }],
      ["install", ["x.apk"], { uploadedArtifactId: { path: "/Users/owner/x.apk" } }],
      ["install", ["x.apk"], { uploadedArtifactId: "../../Users/owner/x.apk" }],
      // An install source would make the host fetch a URL or read a path.
      ["install", ["x.apk"], { uploadedArtifactId: uploadId, installSource: { kind: "url", url: "http://169.254.169.254/" } }],
      // diff screenshot reads image files on the host.
      ["diff", ["screenshot", "/Users/owner/x.png"], {}],
      ["diff", ["snapshot", "/Users/owner/x.json"], {}],
    ] as Array<[string, string[], Record<string, unknown>]>) {
      expect((await cmd(command, positionals, meta)).status, `${command} ${JSON.stringify([positionals, meta])}`).toBe(403);
    }
    // No refused request reached Simlock.
    expect(forwarded()).toBe(before);
  });

  it("13. uploads and artifacts belong to the client that created them (H-06)", async () => {
    const t = await setup({ limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 1, tokenDays: 7 } });
    await t.allocate(t.alice.secret, A);
    await t.allocate(t.mallory.secret, B);
    // Uploads must name one of the caller's own leases.
    expect((await t.call(t.alice.secret, "POST", "/v1/agent-device/upload/preflight", { sha256: "x" })).status).toBe(403);
    expect((await t.call(t.mallory.secret, "POST", "/v1/agent-device/upload/preflight", { sha256: "x" }, { "x-agent-device-lease-id": A })).status).toBe(403);
    const pre = await t.call(t.alice.secret, "POST", "/v1/agent-device/upload/preflight", { sha256: "x" }, { "x-agent-device-lease-id": A });
    const preflight = (await pre.json()) as { uploadId: string; upload?: unknown };
    const uploadId = preflight.uploadId;
    expect(uploadId).toBe("up-aaaa");
    // The upload ticket would carry the host's own Simlock token: the guard drops it, and the client
    // uploads through the guard instead (review).
    expect(preflight.upload).toBeUndefined();
    expect(JSON.stringify(preflight)).not.toContain("slk_");
    // Mallory cannot push bytes into, finalize or install Alice's upload.
    expect((await t.call(t.mallory.secret, "PUT", `/v1/agent-device/upload/direct/${uploadId}`, "bytes", { "x-agent-device-lease-id": B })).status).toBe(403);
    expect((await t.call(t.mallory.secret, "POST", "/v1/agent-device/upload/finalize", { uploadId }, { "x-agent-device-lease-id": B })).status).toBe(403);
    expect((await t.rpc(t.mallory.secret, "agent_device.command", { command: "install", leaseId: B, positionals: ["app.apk"], meta: { leaseId: B, uploadedArtifactId: uploadId } })).status).toBe(403);
    // Alice can.
    expect((await t.call(t.alice.secret, "POST", "/v1/agent-device/upload/finalize", { uploadId }, { "x-agent-device-lease-id": A })).status).toBe(200);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "install", leaseId: A, positionals: ["app.apk"], meta: { leaseId: A, uploadedArtifactId: uploadId } })).status).toBe(200);
    // Artifacts: only the client whose command produced one can download it; unknown ids are refused.
    const shot = await t.rpc(t.alice.secret, "agent_device.command", { command: "screenshot", leaseId: A });
    expect(JSON.stringify(await shot.json())).toContain("art-aaaa");
    expect((await t.call(t.mallory.secret, "GET", "/v1/agent-device/artifacts/art-aaaa")).status).toBe(404);
    expect((await t.call(t.mallory.secret, "GET", "/v1/agent-device/artifacts/guessed-id")).status).toBe(404);
    const mine = await t.call(t.alice.secret, "GET", "/v1/agent-device/artifacts/art-aaaa");
    expect(mine.status).toBe(200);
    expect(await mine.text()).toBe("PNGDATA");
  });

  it("13b. upload and artifact ids are forgotten an hour after last use, not while in use (mocked Simlock, injected clock)", async () => {
    let clock = Date.now();
    const t = await setup({ limits: { maxSessions: 2, maxLeaseMinutes: 240, maxUploadMB: 1, tokenDays: 7 } }, {}, { now: () => clock });
    await t.allocate(t.alice.secret, A);
    const lease = { "x-agent-device-lease-id": A };
    const pre = await t.call(t.alice.secret, "POST", "/v1/agent-device/upload/preflight", { sha256: "x" }, lease);
    const { uploadId } = (await pre.json()) as { uploadId: string };
    // A long upload: each chunk keeps the id remembered.
    clock += 50 * 60_000;
    expect((await t.call(t.alice.secret, "PUT", `/v1/agent-device/upload/direct/${uploadId}`, "bytes", lease)).status).toBe(200);
    clock += 50 * 60_000;
    expect((await t.call(t.alice.secret, "POST", "/v1/agent-device/upload/finalize", { uploadId }, lease)).status).toBe(200);
    const shot = await t.rpc(t.alice.secret, "agent_device.command", { command: "screenshot", leaseId: A });
    expect(JSON.stringify(await shot.json())).toContain("art-aaaa");
    clock += 59 * 60_000;
    expect((await t.call(t.alice.secret, "GET", "/v1/agent-device/artifacts/art-aaaa")).status).toBe(200);
    // An hour after last use both are dropped (agent-device itself dropped them long before).
    clock += 2 * 60_000;
    expect((await t.call(t.alice.secret, "GET", "/v1/agent-device/artifacts/art-aaaa")).status).toBe(404);
    expect((await t.call(t.alice.secret, "POST", "/v1/agent-device/upload/finalize", { uploadId }, lease)).status).toBe(403);
  });

  it("14. the device-command channel allows exactly the shapes Tapdance builds (#14)", async () => {
    const { deviceCommands: dc } = await import("@tapdance/provider-simlock");
    const all = GuardPolicySchema.parse({ allow: { notifications: true } });
    const built = [
      dc.android.startIntent({ action: "android.intent.action.VIEW", data: "https://example.com/a?b=c&d=e", component: "com.example/.Main", categories: ["android.intent.category.DEFAULT"], flags: "0x10000000", extras: { mode: "first run; rm -rf /", count: 3, fresh: true } }),
      dc.android.notifications(),
      dc.ios.linkLog(5),
      dc.ios.linkLog(10, "s"),
      ...dc.ios.setLanguage("de-DE"),
      ...dc.ios.setLanguage("zh-Hant-TW"),
      dc.ios.readLanguage(),
      dc.android.inputTap(400, 955),
      dc.android.home(),
      dc.android.stopApp("com.example"),
      dc.android.trimMemory("com.example"),
      dc.android.killBackground("com.example"),
      dc.android.pidOf("com.example"),
      dc.android.uiautomatorDump(),
      dc.android.guestState(),
      dc.android.chromeFlags(),
      dc.android.chromeDebugApp(),
      dc.android.chromeNotifications(),
      dc.android.focusedWindow(),
      dc.android.animatorScale(),
      dc.android.highTextContrast(),
      dc.android.setHighTextContrast(true),
      dc.android.setHighTextContrast(false),
      dc.ios.increaseContrast(),
      dc.ios.increaseContrast("enabled"),
      dc.ios.increaseContrast("disabled"),
      dc.ios.reduceMotion(),
      dc.ios.reduceMotion(true),
      dc.ios.reduceMotion(false),
      dc.android.appLocale("com.example", "de-DE"),
      dc.android.appLocale("com.example"),
      dc.android.shade(true),
      dc.android.postNotification("Hi there", "Body with $(stuff)"),
      dc.android.pushShared("/sdcard/Download/song.mid", "TVRoZA=="),
      dc.android.pushSandbox("com.example", "files/seed.json", "e30="),
      dc.android.pullShared("/sdcard/Download/export.pdf"),
      dc.android.pullSandbox("com.example", "files/export.json"),
      dc.android.mediaScan("/sdcard/Pictures/cat.png"),
      dc.ios.statusBarTime("09:41"),
      dc.ios.statusBarClear(),
      dc.android.logcat({ lines: 200 }),
      dc.android.logcat({ lines: dc.MAX_LOG_LINES, pid: "1234" }),
      dc.android.logcat(),
      dc.android.logcat({ crash: true }),
      dc.android.logcat({ crash: true, lines: 50 }),
    ];
    for (const cmd of built) expect(execOf(cmd, all), JSON.stringify(cmd.args)).toMatchObject({ ok: true });
    // logcat (#82): line counts up to the cap, and none of logcat's file, regex or buffer-clearing flags.
    for (const args of [
      ["logcat", "-d", "-t", String(dc.MAX_LOG_LINES + 1)],
      ["logcat", "-d", "-t", "100000"],
      ["logcat", "-d", "-t", "0"],
      ["logcat", "-d", "-t", "1;reboot"],
      ["logcat", "-d", "-e", ".*"],
      ["logcat", "-f", "/sdcard/Download/x"],
      ["logcat", "-c"],
      ["logcat", "-d", "--pid=1;reboot"],
    ]) {
      expect(execOf({ tool: "adb", args }, all).ok, args.join(" ")).toBe(false);
    }
    expect(() => dc.android.logcat({ lines: dc.MAX_LOG_LINES + 1 })).toThrow(/lines/);
    expect(() => dc.android.logcat({ pid: "1; reboot" })).toThrow(/pid/);
    // Injection attempts and paths outside the allowed areas.
    const refused: Array<{ tool: string; args: string[]; stdin?: string }> = [
      { tool: "adb", args: ["shell", "am", "start", "-W", "-a", "x; reboot"] },
      { tool: "adb", args: ["shell", "am", "start", "-W", "-d", "'a'b'"] },
      { tool: "adb", args: ["shell", "base64 -d > '/sdcard/../data/x'"], stdin: "e30=" },
      { tool: "adb", args: ["shell", "base64 -d > '/data/local/tmp/x'"], stdin: "e30=" },
      { tool: "adb", args: ["shell", "base64", "'/sdcard/Download/../../data/x'"] },
      { tool: "adb", args: ["shell", "run-as", "com.example", "sh", "-c", "'base64 -d > ../../x'"], stdin: "e30=" },
      { tool: "adb", args: ["shell", "run-as", "com.example", "sh", "-c", "'reboot'"] },
      { tool: "adb", args: ["shell", "settings", "put", "global", "adb_enabled", "0"] },
      { tool: "adb", args: ["shell", "dumpsys", "notification", "--noredact"], stdin: "x" },
      // Reading the animations (`setting animations` with no value) is that one key, with no stdin.
      { tool: "adb", args: ["shell", "settings", "get", "global", "animator_duration_scale; reboot"] },
      { tool: "adb", args: ["shell", "settings", "get", "secure", "android_id"] },
      { tool: "adb", args: ["shell", "settings", "get", "global", "animator_duration_scale"], stdin: "x" },
      // High contrast text is that one key with 0 or 1, and Increase Contrast one option with two states.
      { tool: "adb", args: ["shell", "settings", "put", "secure", "high_text_contrast_enabled", "1; reboot"] },
      { tool: "adb", args: ["shell", "settings", "put", "secure", "high_text_contrast_enabled", "2"] },
      { tool: "adb", args: ["shell", "settings", "put", "secure", "accessibility_enabled", "1"] },
      { tool: "adb", args: ["shell", "settings", "put", "secure", "high_text_contrast_enabled", "1", "x"] },
      { tool: "adb", args: ["shell", "settings", "put", "secure", "high_text_contrast_enabled"] },
      { tool: "adb", args: ["shell", "settings", "put", "global", "high_text_contrast_enabled", "1"] },
      { tool: "adb", args: ["shell", "settings", "get", "secure", "high_text_contrast_enabled", "x"] },
      { tool: "adb", args: ["shell", "settings", "put", "secure", "high_text_contrast_enabled", "1"], stdin: "x" },
      { tool: "adb", args: ["shell", "settings", "get", "secure", "high_text_contrast_enabled"], stdin: "x" },
      { tool: "simctl", args: ["ui", "increase_contrast", "enabled; rm"] },
      { tool: "simctl", args: ["ui", "increase_contrast", "enabled", "x"] },
      { tool: "simctl", args: ["ui", "increase_contrast", "enabled"], stdin: "x" },
      { tool: "simctl", args: ["ui", "booted", "increase_contrast", "enabled"] },
      { tool: "simctl", args: ["ui", "appearance", "dark"] },
      // An app's language is set to one locale or cleared: an app id and nothing else, with no stdin.
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales", "com.example; reboot"] },
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales", "com.example", "--locales", "de; reboot"] },
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales", "com.example", "--user", "10"] },
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales", "com.example"], stdin: "x" },
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales"] },
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales", "--locales"] },
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales", "-x"] },
      // The settle probe (#79) passes only as the exact fixed string, with no stdin.
      { tool: "adb", args: ["shell", `${dc.GUEST_STATE}; reboot`] },
      { tool: "adb", args: ["shell", `${dc.GUEST_STATE}\nreboot`] },
      { tool: "adb", args: ["shell", dc.GUEST_STATE, "; reboot"] },
      { tool: "adb", args: ["shell", ...dc.GUEST_STATE.split(" ")] },
      { tool: "adb", args: ["shell", dc.GUEST_STATE], stdin: "reboot" },
      { tool: "adb", args: ["shell", dc.GUEST_STATE.replace("/proc/stat", "/data/system/users/0/accounts.db")] },
      { tool: "adb", args: ["push", "/Users/owner/.ssh/id_rsa", "/sdcard/Download/k"] },
      { tool: "adb", args: ["pull", "/sdcard/Download/x", "/Users/owner/x"] },
      { tool: "simctl", args: ["addmedia", "/Users/owner/Pictures/private.jpg"] },
      { tool: "simctl", args: ["status_bar", "override", "--time", "9:41; rm"] },
      { tool: "simctl", args: ["spawn", "defaults", "write", "-g", "AppleLanguages", "-array", "de; rm"] },
      { tool: "simctl", args: ["spawn", "defaults", "write", "-g", "NSShowAllViews", "-string", "YES"] },
      { tool: "simctl", args: ["spawn", "defaults", "write", "com.apple.Preferences", "x", "-string", "y"] },
    ];
    // With the device shell off, only the fixed shapes pass.
    const fixedOnly = GuardPolicySchema.parse({ allow: { notifications: true, deviceShell: false } });
    for (const cmd of refused) expect(execOf(cmd, fixedOnly).ok, JSON.stringify(cmd.args)).toBe(false);
    // With it on (the default), `adb shell` reaches the emulator's own shell; anything that touches the
    // Mac (push/pull of Mac paths, simctl) is still refused, and phones never get a shell.
    const hostReach = refused.filter((c) => c.tool !== "adb" || c.args[0] !== "shell");
    expect(hostReach.length).toBeGreaterThanOrEqual(3);
    for (const cmd of hostReach) expect(execOf(cmd, all).ok, JSON.stringify(cmd.args)).toBe(false);
    expect(execOf({ tool: "adb", args: ["shell", "dumpsys media.audio_flinger"] }, all).ok).toBe(true);
    expect(execOf({ tool: "adb", args: ["shell", "dumpsys media.audio_flinger"] }, all, { physical: true }).ok).toBe(false);
    for (const args of [["forward", "tcp:1", "tcp:2"], ["reverse", "tcp:1", "tcp:2"], ["emu", "screenrecord", "start", "/Users/owner/x.webm"], ["install", "/Users/owner/x.apk"], ["shell"], ["shell", "  "]]) {
      expect(execOf({ tool: "adb", args }, all).ok, args.join(" ")).toBe(false);
    }
    // On an emulator, reading notifications is inspection (#35) and posting is interaction (#49); a
    // phone's stay behind `notifications`. Files can be turned off.
    const defaults = GuardPolicySchema.parse({ allow: { deviceShell: false } });
    expect(execOf(dc.android.notifications(), defaults).ok).toBe(true);
    expect(execOf(dc.android.notifications(), defaults, { physical: true }).ok).toBe(false);
    // The settle probe is inspection: allowed with the device shell off.
    expect(execOf(dc.android.guestState(), defaults).ok).toBe(true);
    expect(execOf(dc.android.guestState(), GuardPolicySchema.parse({ allow: { deviceShell: false, inspection: false } })).ok).toBe(false);
    // So is reading the animations.
    expect(execOf(dc.android.animatorScale(), defaults).ok).toBe(true);
    // On a phone too, as which app is in front: one value of the system, nothing of its owner.
    expect(execOf(dc.android.animatorScale(), defaults, { physical: true }).ok).toBe(true);
    expect(execOf(dc.android.animatorScale(), GuardPolicySchema.parse({ allow: { deviceShell: false, inspection: false } })).ok).toBe(false);
    // high-contrast: the read is inspection and the change a setting, on Android and on iOS.
    const noSettings = GuardPolicySchema.parse({ allow: { deviceShell: false, settings: false } });
    const noInspection = GuardPolicySchema.parse({ allow: { deviceShell: false, inspection: false } });
    for (const read of [dc.android.highTextContrast(), dc.ios.increaseContrast()]) {
      expect(execOf(read, noSettings).ok, read.args.join(" ")).toBe(true);
      expect(execOf(read, noInspection).ok, read.args.join(" ")).toBe(false);
    }
    for (const change of [dc.android.setHighTextContrast(true), dc.ios.increaseContrast("enabled")]) {
      expect(execOf(change, noInspection).ok, change.args.join(" ")).toBe(true);
      expect(execOf(change, noSettings).ok, change.args.join(" ")).toBe(false);
    }
    // A physical lease gets the same answers as an emulator's: the rules do not ask what the device is.
    expect(execOf(dc.android.highTextContrast(), defaults, { physical: true }).ok).toBe(true);
    expect(execOf(dc.android.setHighTextContrast(true), defaults, { physical: true }).ok).toBe(true);
    expect(execOf(dc.android.setHighTextContrast(true), noSettings, { physical: true }).ok).toBe(false);
    // An app's language, set or cleared, is a setting: refused with settings off, also when the device shell is on.
    for (const allow of [{ settings: false }, { settings: false, deviceShell: false }]) {
      for (const cmd of [dc.android.appLocale("com.example", "de-DE"), dc.android.appLocale("com.example")]) expect(execOf(cmd, GuardPolicySchema.parse({ allow })).ok, JSON.stringify([allow, cmd.args])).toBe(false);
    }
    expect(execOf(dc.android.appLocale("com.example"), defaults).ok).toBe(true);
    expect(execOf(dc.android.postNotification("a", "b"), defaults).ok).toBe(true);
    expect(execOf(dc.android.postNotification("a", "b"), defaults, { physical: true }).ok).toBe(false);
    expect(execOf({ tool: "adb", args: ["shell", "input", "tap", "1", "2; reboot"] }, defaults).ok).toBe(false);
    expect(execOf(dc.android.pushShared("/sdcard/Download/a.txt", "YQ=="), GuardPolicySchema.parse({ allow: { files: false, deviceShell: false } })).ok).toBe(false);
    // The builders refuse what they cannot quote.
    expect(() => dc.android.startIntent({ data: "it's" })).toThrow(/single quote/);
    expect(() => dc.android.pushShared("/sdcard/Download/../x", "")).toThrow();
  });

  it("14e. a simulator's defaults pass only as the device language and Reduce Motion (malicious client)", async () => {
    const { deviceCommands: dc } = await import("@tapdance/provider-simlock");
    const all = GuardPolicySchema.parse({ allow: { notifications: true } });
    expect(dc.ios.reduceMotion()).toEqual({ tool: "simctl", args: ["spawn", "defaults", "read", "com.apple.Accessibility", "ReduceMotionEnabled"] });
    expect(dc.ios.reduceMotion(true)).toEqual({ tool: "simctl", args: ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true"] });
    expect(dc.ios.reduceMotion(false)).toEqual({ tool: "simctl", args: ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "false"] });
    for (const cmd of [dc.ios.reduceMotion(), dc.ios.reduceMotion(true), dc.ios.reduceMotion(false)]) expect(execOf(cmd, all), cmd.args.join(" ")).toEqual({ ok: true, value: cmd });
    const write = (...rest: string[]) => ["spawn", "defaults", "write", ...rest];
    const read = (...rest: string[]) => ["spawn", "defaults", "read", ...rest];
    const refused: string[][] = [
      // Another key of that domain, another domain, another type, another value.
      write("com.apple.Accessibility", "VoiceOverTouchEnabled", "-bool", "true"),
      write("com.apple.Accessibility", "ReduceMotionEnabled", "-string", "true"),
      write("com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "YES"),
      write("com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "1"),
      write("com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "True"),
      write("com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true; rm"),
      write("com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true", "x"),
      write("com.apple.Accessibility", "ReduceMotionEnabled", "-bool"),
      write("com.apple.Accessibility", "ReduceMotionEnabled"),
      write("com.apple.accessibility", "ReduceMotionEnabled", "-bool", "true"),
      write("com.apple.Accessibility", "reducemotionenabled", "-bool", "true"),
      write("com.apple.Accessibility.x", "ReduceMotionEnabled", "-bool", "true"),
      write("com.apple.springboard", "ReduceMotionEnabled", "-bool", "true"),
      write("-g", "ReduceMotionEnabled", "-bool", "true"),
      write("/Users/owner/Library/Preferences/com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true"),
      ["spawn", "defaults", "delete", "com.apple.Accessibility", "ReduceMotionEnabled"],
      ["spawn", "defaults", "import", "com.apple.Accessibility", "/Users/owner/x.plist"],
      ["spawn", "defaults", "export", "com.apple.Accessibility", "/Users/owner/x.plist"],
      ["spawn", "booted", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true"],
      ["spawn", "sh", "-c", "defaults write com.apple.Accessibility ReduceMotionEnabled -bool true"],
      ["spawn", "defaults write com.apple.Accessibility ReduceMotionEnabled -bool true"],
      // The read is that one key: not the whole domain, not another key or domain.
      read("com.apple.Accessibility"),
      read("com.apple.Accessibility", "ReduceMotionEnabled", "x"),
      read("com.apple.Accessibility", "VoiceOverTouchEnabled"),
      read("com.apple.Preferences", "ReduceMotionEnabled"),
      read("com.apple.Accessibility", "ReduceMotionEnabled; rm"),
      read(),
      ["spawn", "defaults", "read-type", "com.apple.Accessibility", "ReduceMotionEnabled"],
      ["spawn", "defaults", "domains"],
    ];
    for (const args of refused) expect(execOf({ tool: "simctl", args }, all).ok, JSON.stringify(args)).toBe(false);
    for (const cmd of [dc.ios.reduceMotion(), dc.ios.reduceMotion(true)]) {
      expect(execOf({ ...cmd, stdin: "x" }, all).ok, cmd.args.join(" ")).toBe(false);
      // Not as adb: there it would be nothing the device API knows.
      expect(execOf({ tool: "adb", args: cmd.args }, GuardPolicySchema.parse({ allow: { deviceShell: false } })).ok, cmd.args.join(" ")).toBe(false);
    }
    // The read is inspection and the change a setting; with both switches off nothing passes.
    const noSettings = GuardPolicySchema.parse({ allow: { settings: false } });
    const noInspection = GuardPolicySchema.parse({ allow: { inspection: false } });
    const neither = GuardPolicySchema.parse({ allow: { settings: false, inspection: false } });
    expect(execOf(dc.ios.reduceMotion(), noSettings).ok).toBe(true);
    expect(execOf(dc.ios.reduceMotion(), noInspection)).toEqual({ ok: false, reason: expect.stringContaining("allow.inspection") });
    for (const on of [true, false]) {
      expect(execOf(dc.ios.reduceMotion(on), noInspection).ok).toBe(true);
      expect(execOf(dc.ios.reduceMotion(on), noSettings)).toEqual({ ok: false, reason: expect.stringContaining("allow.settings") });
      expect(execOf(dc.ios.reduceMotion(on), neither).ok).toBe(false);
    }
    expect(execOf(dc.ios.reduceMotion(), neither).ok).toBe(false);
    // The device language beside it passes as before.
    for (const cmd of [...dc.ios.setLanguage("de-DE"), dc.ios.readLanguage()]) expect(execOf(cmd, all).ok, cmd.args.join(" ")).toBe(true);
  });

  it("14f. Reduce Motion over HTTP: only tool and args are forwarded, args that are no strings are refused, and the change needs the settings switch (mocked Simlock)", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const post = (body: unknown) => t.call(t.alice.secret, "POST", `/v1/leases/${A}/exec`, body);
    const lists: Array<{ tool: string; args: string[] }> = [
      { tool: "simctl", args: ["spawn", "defaults", "read", "com.apple.Accessibility", "ReduceMotionEnabled"] },
      { tool: "simctl", args: ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true"] },
      { tool: "simctl", args: ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "false"] },
    ];
    // Whatever else the body carries (a device, flags, an environment, a folder) is dropped: Simlock gets the tool and the words, and picks the lease's simulator itself.
    for (const cmd of lists) expect((await post({ ...cmd, device: "booted", udid: "AAAA", flags: ["--set", "/Users/owner/sims"], env: { SIMCTL_CHILD_HOME: "/Users/owner" }, timeoutMs: 1, cwd: "/Users/owner" })).status, cmd.args.join(" ")).toBe(200);
    expect(t.forwardedExecs().map((s) => JSON.parse(s.body) as unknown)).toEqual(lists);
    // Args that are no strings, or no array, are refused whatever they would join to.
    for (const args of [
      ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", true],
      ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", ["true"]],
      ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", { toString: "true" }],
      ["spawn", "defaults", "read", "com.apple.Accessibility", ["ReduceMotionEnabled"]],
      ["spawn", "defaults", "read", "com.apple.Accessibility", "ReduceMotionEnabled", null],
      "spawn defaults read com.apple.Accessibility ReduceMotionEnabled",
      { 0: "spawn", 1: "defaults", 2: "read", 3: "com.apple.Accessibility", 4: "ReduceMotionEnabled", length: 5 },
    ]) expect((await post({ tool: "simctl", args })).status, JSON.stringify(args)).toBe(403);
    // With stdin, another key, and for another client's lease, nothing passes either.
    expect((await post({ ...lists[1], stdin: "x" })).status).toBe(403);
    expect((await t.exec(t.alice.secret, A, "simctl", ["spawn", "defaults", "write", "com.apple.Accessibility", "VoiceOverTouchEnabled", "-bool", "true"])).status).toBe(403);
    expect((await t.exec(t.mallory.secret, A, "simctl", lists[0]!.args)).status).toBe(404);
    expect(t.forwardedExecs()).toHaveLength(lists.length);
    // With the settings switch off the change is refused, as before this rule existed; the read is inspection.
    const off = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, settings: false } });
    await off.allocate(off.alice.secret, A);
    expect(await Promise.all(lists.map(async (cmd) => (await off.exec(off.alice.secret, A, cmd.tool, cmd.args)).status))).toEqual([200, 403, 403]);
    const blind = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, inspection: false } });
    await blind.allocate(blind.alice.secret, A);
    expect(await Promise.all(lists.map(async (cmd) => (await blind.exec(blind.alice.secret, A, cmd.tool, cmd.args)).status))).toEqual([403, 200, 200]);
  });

  it("14b. a pulled file may sit one subfolder deep, and no deeper or stranger (malicious client)", async () => {
    const { deviceCommands: dc } = await import("@tapdance/provider-simlock");
    // The device shell is off, so only the file rules can let these through.
    const filesOnly = GuardPolicySchema.parse({ allow: { deviceShell: false } });
    expect(execOf(dc.android.pullShared("/sdcard/Download/reports/a.json"), filesOnly)).toMatchObject({ ok: true });
    expect(execOf(dc.android.pullSandbox("com.example", "files/exports/a.json"), filesOnly)).toMatchObject({ ok: true });
    const refused = ["a/b/c.json", "../a.json", "./a.json", ".../a.json", "/a.json", "reports/", "reports/..", "-x/a.json", "a;b/c.json", "a b/c.json", "$(id)/c.json", "`id`/c.json", "a\nb/c.json", "a\0b/c.json", "reports/a.json\n"];
    for (const rest of refused) {
      expect(execOf({ tool: "adb", args: ["shell", "base64", `'/sdcard/Download/${rest}'`] }, filesOnly).ok, JSON.stringify(rest)).toBe(false);
      expect(execOf({ tool: "adb", args: ["shell", "run-as", "com.example", "base64", `files/${rest}`] }, filesOnly).ok, JSON.stringify(rest)).toBe(false);
      expect(() => dc.android.pullShared(`/sdcard/Download/${rest}`), JSON.stringify(rest)).toThrow();
      expect(() => dc.android.pullSandbox("com.example", `files/${rest}`), JSON.stringify(rest)).toThrow();
    }
  });

  it("14c. an app-sandbox name the unquoted device shell would split is refused (malicious client)", async () => {
    const { deviceCommands: dc } = await import("@tapdance/provider-simlock");
    // The device shell is off, so only the file rules can let these through.
    const filesOnly = GuardPolicySchema.parse({ allow: { deviceShell: false } });
    for (const relative of ["files/a b", "files/a(b)", "files/sub/a b"]) {
      expect(execOf({ tool: "adb", args: ["shell", "run-as", "com.example", "base64", relative] }, filesOnly).ok, relative).toBe(false);
      expect(execOf({ tool: "adb", args: ["shell", "run-as", "com.example", "sh", "-c", `'base64 -d > ${relative}'`], stdin: "YQ==" }, filesOnly).ok, relative).toBe(false);
      expect(() => dc.android.pullSandbox("com.example", relative), relative).toThrow();
      expect(() => dc.android.pushSandbox("com.example", relative, "YQ=="), relative).toThrow();
    }
    for (const relative of ["files/a-b_c.1+2.json", "files/exports/a.json"]) {
      expect(execOf(dc.android.pullSandbox("com.example", relative), filesOnly), relative).toMatchObject({ ok: true });
      expect(execOf(dc.android.pushSandbox("com.example", relative, "YQ=="), filesOnly), relative).toMatchObject({ ok: true });
    }
    // Shared storage is single-quoted, so a space and parentheses stay allowed there.
    expect(execOf(dc.android.pullShared("/sdcard/Download/a b (1).png"), filesOnly)).toMatchObject({ ok: true });
    expect(execOf(dc.android.pushShared("/sdcard/Download/a b (1).png", "YQ=="), filesOnly)).toMatchObject({ ok: true });
  });

  it("16d. builds: off by default, allow-listed repos only, streamed log, installed on the lease (#45)", async () => {
    const { mkdir: mk } = await import("node:fs/promises");
    const off = await setup();
    await off.allocate(off.alice.secret, A);
    const body = { repo: "https://github.com/acme/app", ref: "main" };
    expect((await off.call(off.alice.secret, "POST", `/v1/leases/${A}/build`, body)).status).toBe(403);

    const runner: import("@tapdance/provider-simlock").CommandRunner = async (command, args, o) => {
      if (command === "git" && args[0] === "clone") await mk(join(args.at(-1)!, "App.xcodeproj"), { recursive: true });
      if (command === "git" && args.includes("rev-parse")) return { code: 0, output: `${"b".repeat(40)}\n` };
      if (command === "xcodebuild") {
        await mk(join(args[args.indexOf("-derivedDataPath") + 1]!, "Build", "Products", "Debug-iphonesimulator", "App.app"), { recursive: true });
        o.onLine("** BUILD SUCCEEDED ** token=slk_SHOULDNOTLEAK123456");
      }
      return { code: 0, output: "" };
    };
    const t = await setup(
      { allow: { ...GuardPolicySchema.parse({}).allow, builds: true }, builds: { repos: ["https://github.com/acme/app"], protectedRefs: [], gitAuth: "none", timeoutMinutes: 5 } },
      { buildRunner: runner },
    );
    await t.allocate(t.alice.secret, A);
    expect((await t.call(t.alice.secret, "POST", `/v1/leases/${A}/build`, { ...body, repo: "https://github.com/evil/app" })).status).toBe(403);
    expect((await t.call(t.mallory.secret, "POST", `/v1/leases/${A}/build`, body)).status).toBe(404);
    const r = await t.call(t.alice.secret, "POST", `/v1/leases/${A}/build`, body);
    expect(r.status).toBe(200);
    const lines = (await r.text()).trim().split("\n").map((l) => JSON.parse(l) as { log?: string; result?: { sha: string; installed: boolean } });
    expect(lines.at(-1)!.result).toMatchObject({ sha: "b".repeat(40), installed: true });
    expect(lines.some((l) => l.log?.includes("BUILD SUCCEEDED"))).toBe(true);
    expect(lines.some((l) => l.log?.includes("slk_SHOULDNOTLEAK"))).toBe(false);
    const install = t.upstream.seen.find((x) => x.path.endsWith("/exec") && x.body.includes('"install"'));
    expect(install?.body).toContain("App.app");
  });

  it("16e. host build files reach the build but never the client: no route reads or writes them, the log names only path and hash (fake git and Xcode, mocked)", async () => {
    const { mkdir: mk } = await import("node:fs/promises");
    const { addBuildFile } = await import("@tapdance/provider-simlock");
    let seenInCheckout = "";
    const runner: import("@tapdance/provider-simlock").CommandRunner = async (command, args, o) => {
      if (command === "git" && args[0] === "clone") await mk(join(args.at(-1)!, "App.xcodeproj"), { recursive: true });
      if (command === "git" && args.includes("rev-parse")) return { code: 0, output: `${"b".repeat(40)}\n` };
      if (command === "xcodebuild") {
        seenInCheckout = await readFile(join(o.cwd!, "GoogleService-Info.plist"), "utf8");
        await mk(join(args[args.indexOf("-derivedDataPath") + 1]!, "Build", "Products", "Debug-iphonesimulator", "App.app"), { recursive: true });
      }
      return { code: 0, output: "" };
    };
    const t = await setup(
      { allow: { ...GuardPolicySchema.parse({}).allow, builds: true }, builds: { repos: ["https://github.com/acme/app"], protectedRefs: [], gitAuth: "none", timeoutMinutes: 5 } },
      { buildRunner: runner },
    );
    await addBuildFile(join(t.home, "worker", "builds"), "https://github.com/acme/app", "GoogleService-Info.plist", Buffer.from("API_KEY=PLIST_SECRET_VALUE"));
    await t.allocate(t.alice.secret, A);
    // A client cannot list, read or add build files: there is no such route, and the build request takes no files.
    for (const [method, path] of [
      ["GET", "/v1/builds/files"],
      ["POST", "/v1/builds/files"],
      ["GET", `/v1/leases/${A}/build/files`],
      ["POST", `/v1/leases/${A}/build/files`],
    ] as const) {
      const r = await t.call(t.alice.secret, method, path, method === "POST" ? { path: "x", content: "y" } : undefined);
      expect(r.status, `${method} ${path}`).toBeGreaterThanOrEqual(400);
      expect(await r.text()).not.toContain("PLIST_SECRET_VALUE");
    }
    const r = await t.call(t.alice.secret, "POST", `/v1/leases/${A}/build`, { repo: "https://github.com/acme/app", ref: "main", files: { ".env": "EVIL=1" } });
    const text = await r.text();
    expect(seenInCheckout).toBe("API_KEY=PLIST_SECRET_VALUE");
    expect(text).toContain("using host build file GoogleService-Info.plist (sha256 ");
    expect(text).not.toContain("PLIST_SECRET_VALUE");
    expect(text).not.toContain("EVIL");
  });

  it("16g. a build reply says whether it was reused, the ref and the installed package; refusals and sign-in failures say why (fake git and Gradle, mocked; #85 #88 #89)", async () => {
    const { mkdir: mk } = await import("node:fs/promises");
    const SHA = "b".repeat(40);
    const gradleArgs: string[][] = [];
    const runner: import("@tapdance/provider-simlock").CommandRunner = async (command, args, o) => {
      if (command === "git" && args[0] === "clone") {
        await mk(args.at(-1)!, { recursive: true });
        await writeFile(join(args.at(-1)!, "gradlew"), "#!/bin/sh\n");
      }
      if (command === "git" && args.includes("rev-parse")) return { code: 0, output: `${SHA}\n` };
      if (command.endsWith("gradlew")) {
        gradleArgs.push(args);
        const out = join(o.cwd!, "app", "build", "outputs", "apk", "debug");
        await mk(out, { recursive: true });
        await writeFile(join(out, "app-debug.apk"), REAL_APK);
      }
      return { code: 0, output: "" };
    };
    const policy = { allow: { ...GuardPolicySchema.parse({}).allow, builds: true }, builds: { repos: ["https://github.com/acme/app"], protectedRefs: [], gitAuth: "none" as const, timeoutMinutes: 5, gradleDaemonIdleMinutes: 10 } };
    const body = { repo: "https://github.com/acme/app", ref: "main" };
    type Line = { log?: string; result?: Record<string, unknown>; error?: { code: string; message: string; hint?: string; details?: Record<string, unknown> } };
    const parse = async (r: Response) => (await r.text()).trim().split("\n").map((l) => JSON.parse(l) as Line);

    const t = await setup(policy, { buildRunner: runner, leasePlatform: "android" });
    await t.allocate(t.alice.secret, A);
    const first = (await parse(await t.call(t.alice.secret, "POST", `/v1/leases/${A}/build`, body))).at(-1)!.result!;
    expect(first).toMatchObject({ sha: SHA, ref: "main", reused: false, installed: true, appId: "com.measify.pianolune", versionCode: 3 });
    expect(first["builtAt"]).toBeUndefined();
    expect(gradleArgs[0]).toContain("-Dorg.gradle.daemon.idletimeout=600000");
    const again = (await parse(await t.call(t.alice.secret, "POST", `/v1/leases/${A}/build`, body))).at(-1)!.result!;
    expect(again).toMatchObject({ sha: SHA, reused: true, builtAt: expect.stringMatching(/^\d{4}-/), appId: "com.measify.pianolune" });

    // The device refuses an older versionCode: the hint names the package the host built.
    const old = await setup(policy, { buildRunner: runner, leasePlatform: "android", installFails: "adb: failed to install /x/app-debug.apk: Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected: Update version code 2 is older than current 3]" });
    await old.allocate(old.alice.secret, A);
    const refused = (await parse(await old.call(old.alice.secret, "POST", `/v1/leases/${A}/build`, body))).at(-1)!.error!;
    expect(refused).toMatchObject({ code: "DEVICE_ERROR", details: { reason: "INSTALL_DOWNGRADE", appId: "com.measify.pianolune" } });
    expect(refused.hint).toContain('uninstall_app {app_id: "com.measify.pianolune"}');
    expect(refused.hint).toContain("tapdance app uninstall com.measify.pianolune");
    expect(refused.hint).not.toContain("<appId>");

    // The host cannot sign in to the repository: AUTH_FAILED, with git's own line.
    const denied: import("@tapdance/provider-simlock").CommandRunner = async (command, args, o) => {
      if (command === "git" && args[0] === "clone") {
        o.onLine("git@github.com: Permission denied (publickey).");
        o.onLine("fatal: Could not read from remote repository.");
        return { code: 128, output: "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.\n" };
      }
      return runner(command, args, o);
    };
    const ssh = "git" + "@github.com:acme/app.git";
    const noAuth = await setup({ ...policy, builds: { ...policy.builds, repos: [ssh] } }, { buildRunner: denied, leasePlatform: "android" });
    await noAuth.allocate(noAuth.alice.secret, A);
    const lines = await parse(await noAuth.call(noAuth.alice.secret, "POST", `/v1/leases/${A}/build`, { repo: ssh, ref: "main" }));
    const failed = lines.at(-1)!.error!;
    expect(failed).toMatchObject({ code: "AUTH_FAILED", details: { reason: "GIT_AUTH", gitAuth: "none" } });
    expect(failed.message).toContain("Permission denied (publickey)");
    expect(lines.some((l) => l.log === "git@github.com: Permission denied (publickey).")).toBe(true);
  });

  describe("16f. installs from CI: the host downloads a GitHub Actions artifact with its own gh (fake gh, mocked)", () => {
    const SHA = "d".repeat(40);
    const APK = Buffer.from("fake-apk-".repeat(100));
    /** A zip built in memory; `mode` sets Unix file type bits (a symlink is 0o120777). */
    const zipOf = (entries: Array<{ name: string; data: Buffer; mode?: number }>) => {
      const parts: Buffer[] = [];
      const central: Buffer[] = [];
      let offset = 0;
      for (const e of entries) {
        const name = Buffer.from(e.name);
        const crc = crc32(e.data);
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(e.data.length, 18);
        local.writeUInt32LE(e.data.length, 22);
        local.writeUInt16LE(name.length, 26);
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0);
        c.writeUInt16LE((3 << 8) | 20, 4);
        c.writeUInt32LE(crc, 16);
        c.writeUInt32LE(e.data.length, 20);
        c.writeUInt32LE(e.data.length, 24);
        c.writeUInt16LE(name.length, 28);
        c.writeUInt32LE(((e.mode ?? 0o100644) << 16) >>> 0, 38);
        c.writeUInt32LE(offset, 42);
        parts.push(local, name, e.data);
        central.push(c, name);
        offset += 30 + name.length + e.data.length;
      }
      const cd = Buffer.concat(central);
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0);
      end.writeUInt16LE(entries.length, 8);
      end.writeUInt16LE(entries.length, 10);
      end.writeUInt32LE(cd.length, 12);
      end.writeUInt32LE(offset, 16);
      return Buffer.concat([...parts, cd, end]);
    };
    /** A fake gh: one successful run 42 on main of acme/app with artifact "app-debug" holding `zip`. */
    const fakeGh = (opts: { zip?: Buffer; size?: number; branch?: string; headRepo?: string } = {}) => {
      const calls: string[][] = [];
      const runner: import("@tapdance/provider-simlock").CommandRunner = async (command, args, o) => {
        calls.push([command, ...args]);
        const path = args.find((a) => a.startsWith("repos/")) ?? "";
        const json = (v: unknown) => ({ code: 0, output: `${JSON.stringify(v)}\n` });
        const run = { id: 42, head_branch: opts.branch ?? "main", head_sha: SHA, conclusion: "success", status: "completed", head_repo: opts.headRepo ?? "acme/app" };
        if (path.endsWith("/zip")) {
          await writeFile(o.stdoutPath!, opts.zip ?? zipOf([{ name: "app-debug.apk", data: APK }]));
          return { code: 0, output: "" };
        }
        if (path.endsWith("/artifacts")) return json([{ id: 777, name: "app-debug", size: opts.size ?? 2048, expired: false }]);
        if (/\/runs\/\d+$/.test(path)) return json(run);
        if (path.endsWith("/runs")) return json([run]);
        return json("main");
      };
      return { runner, calls, downloads: () => calls.filter((c) => c.some((a) => a.endsWith("/zip"))).length };
    };
    const on = (extra: Partial<GuardPolicy["artifacts"]> = {}) => ({
      allow: { ...GuardPolicySchema.parse({}).allow, artifacts: true },
      artifacts: { repos: ["acme/app"], branches: [], maxMB: 1, ...extra },
    });
    const body = { repo: "acme/app", artifact: "app-debug" };
    const ciInstall = (t: Awaited<ReturnType<typeof setup>>, secret: string, b: unknown, lease = A) => t.call(secret, "POST", `/v1/leases/${lease}/ci-install`, b);
    const lines = async (r: Response) => (await r.text()).trim().split("\n").map((l) => JSON.parse(l) as { log?: string; result?: Record<string, unknown>; error?: { code: string; message: string; hint?: string } });
    const installs = (t: Awaited<ReturnType<typeof setup>>) => t.upstream.seen.filter((x) => x.path.endsWith("/exec") && x.body.includes('"install"'));

    it("is off by default, and a token needs the install scope", async () => {
      const gh = fakeGh();
      const off = await setup({}, { leasePlatform: "android" }, { ciRunner: gh.runner });
      await off.allocate(off.alice.secret, A);
      const refused = await ciInstall(off, off.alice.secret, body);
      expect(refused.status).toBe(403);
      expect(await refused.text()).toContain("tapdance host artifacts enable");
      const t = await setup(on(), { leasePlatform: "android" }, { ciRunner: gh.runner });
      const viewer = await t.tokens.issue("no-install", 7, ["interaction", "inspection"]);
      await t.allocate(viewer.secret, A);
      expect((await ciInstall(t, viewer.secret, body)).status).toBe(403);
      // "artifacts" is the owner's switch, never a scope a token could carry.
      const { scopeNames } = await import("./policy.js");
      expect(scopeNames()).not.toContain("artifacts");
      expect(gh.calls).toHaveLength(0);
      expect(installs(t)).toHaveLength(0);
    });

    it("refuses another client's lease, repositories off the list and injection in every field (also on an iOS lease, #121), before gh runs", async () => {
      const gh = fakeGh();
      const t = await setup(on({ branches: ["main"] }), { leasePlatform: "android" }, { ciRunner: gh.runner });
      await t.allocate(t.alice.secret, A);
      expect((await ciInstall(t, t.mallory.secret, body)).status).toBe(404);
      for (const [b, status] of [
        [{ repo: "evil/app", artifact: "app-debug" }, 403],
        [{ repo: "https://gitlab.com/acme/app", artifact: "app-debug" }, 400],
        [{ repo: "acme/app;id", artifact: "app-debug" }, 400],
        [{ repo: "acme/app", artifact: "../../.ssh/id_ed25519" }, 400],
        [{ repo: "acme/app", artifact: "x --method DELETE" }, 400],
        [{ repo: "acme/app", artifact: "app-debug", run: "42/../../../user" }, 400],
        [{ repo: "acme/app", artifact: "app-debug", run: "42 -X DELETE" }, 400],
        [{ repo: "acme/app", artifact: "app-debug", branch: "main&per_page=100" }, 400],
        [{ repo: "acme/app", artifact: "app-debug", branch: "--hostname=evil.example" }, 400],
        [{ repo: "acme/app", artifact: "app-debug", branch: "feature" }, 403],
        [{ repo: "acme/app", artifact: "app-debug", url: "https://evil.example/x.apk" }, 400],
        [{ repo: "acme/app", artifact: "app-debug", path: "/Users/owner/Downloads/x.apk" }, 400],
        ["not json", 400],
      ] as const) {
        expect((await ciInstall(t, t.alice.secret, b)).status, JSON.stringify(b)).toBe(status);
      }
      const ios = await setup(on(), { leasePlatform: "ios" }, { ciRunner: gh.runner });
      await ios.allocate(ios.alice.secret, A);
      for (const b of [{ repo: "evil/app", artifact: "app" }, { repo: "acme/app", artifact: "../../etc/passwd" }, { repo: "acme/app", artifact: "app", path: "/Users/owner/.ssh/id_ed25519" }]) {
        const refused = await ciInstall(ios, ios.alice.secret, b);
        expect([400, 403], JSON.stringify(b)).toContain(refused.status);
      }
      expect(gh.calls).toHaveLength(0);
      expect(installs(ios)).toHaveLength(0);
      expect(installs(t)).toHaveLength(0);
    });

    it("refuses a run on a branch off the list, a fork's run and an oversized artifact before any download", async () => {
      for (const [gh, policy, reason] of [
        [fakeGh({ branch: "feature" }), on({ branches: ["main"] }), /only from runs on main/],
        [fakeGh({ headRepo: "mallory/app" }), on(), /another repository/],
        [fakeGh({ size: 2 * 1024 * 1024 }), on(), /up to 1 MB/],
      ] as const) {
        const t = await setup(policy, { leasePlatform: "android" }, { ciRunner: gh.runner });
        await t.allocate(t.alice.secret, A);
        const out = await lines(await ciInstall(t, t.alice.secret, { ...body, run: "42" }));
        expect(out.at(-1)!.error?.message).toMatch(reason);
        expect(gh.downloads()).toBe(0);
        expect(installs(t)).toHaveLength(0);
      }
    });

    it("refuses a zip with ../ or symlink entries and an .aab, and installs nothing", async () => {
      for (const [zip, reason] of [
        [zipOf([{ name: "app-debug.apk", data: APK }, { name: "../../../.zshrc", data: Buffer.from("evil") }]), /leaves its folder/],
        [zipOf([{ name: "app-debug.apk", data: Buffer.from("/Users/owner/.ssh/id_ed25519"), mode: 0o120777 }]), /symbolic link/],
        [zipOf([{ name: "app-release.aab", data: APK }]), /App Bundle/],
      ] as const) {
        const gh = fakeGh({ zip });
        const t = await setup(on(), { leasePlatform: "android" }, { ciRunner: gh.runner });
        await t.allocate(t.alice.secret, A);
        const out = await lines(await ciInstall(t, t.alice.secret, body));
        expect(out.at(-1)!.error?.message).toMatch(reason);
        expect(installs(t)).toHaveLength(0);
        expect(existsSync(join(t.home, ".zshrc"))).toBe(false);
      }
    });

    it("installs the APK on the lease, names the exact run, reuses the download and audits the commit", async () => {
      const gh = fakeGh();
      const t = await setup(on(), { leasePlatform: "android" }, { ciRunner: gh.runner });
      await t.allocate(t.alice.secret, A);
      const r = await ciInstall(t, t.alice.secret, body);
      expect(r.status).toBe(200);
      const first = (await lines(r)).at(-1)!.result!;
      expect(first).toMatchObject({ repo: "acme/app", runId: "42", sha: SHA, branch: "main", artifact: "app-debug", cached: false, installed: true });
      expect(first["apkSha256"]).toMatch(/^[0-9a-f]{12}$/);
      const install = installs(t)[0]!;
      const args = (JSON.parse(install.body) as { tool: string; args: string[] });
      expect(args.tool).toBe("adb");
      expect(args.args.slice(0, 3)).toEqual(["install", "-r", "-t"]);
      expect(args.args[3]!.startsWith(join(t.home, "worker", "artifacts"))).toBe(true);
      // gh ran with argument arrays and the host's environment, never a shell.
      expect(gh.calls.every((c) => c[0] === "gh")).toBe(true);
      const again = (await lines(await ciInstall(t, t.alice.secret, body))).at(-1)!.result!;
      expect(again).toMatchObject({ runId: "42", cached: true, apkSha256: first["apkSha256"] });
      expect(gh.downloads()).toBe(1);
      const log = await readFile(join(t.home, "worker", "audit.log"), "utf8");
      expect(log).toContain(`ci-install installed acme/app run 42 sha ${SHA} branch main artifact app-debug`);
    });

    // #121, mocked gh and plutil: an iOS lease installs a simulator .app with simctl; a device build and
    // a link inside the app are refused before anything is installed.
    it("installs a simulator .app on an iOS lease and refuses a device build or a link (#121)", async () => {
      const app = (extra: Array<{ name: string; data: Buffer; mode?: number }> = []) =>
        zipOf([{ name: "Demo.app/Info.plist", data: Buffer.from("plist") }, { name: "Demo.app/Demo", data: Buffer.from([0xcf, 0xfa, 0xed, 0xfe]) }, ...extra]);
      const withPlutil = (gh: ReturnType<typeof fakeGh>, platforms: string[]): import("@tapdance/provider-simlock").CommandRunner => async (command, args, o) =>
        command === "plutil" ? { code: 0, output: args[1] === "CFBundleIdentifier" ? "com.acme.demo\n" : JSON.stringify(platforms) } : gh.runner(command, args, o);
      const gh = fakeGh({ zip: app() });
      const t = await setup(on(), { leasePlatform: "ios" }, { ciRunner: withPlutil(gh, ["iPhoneSimulator"]) });
      await t.allocate(t.alice.secret, A);
      const out = await lines(await ciInstall(t, t.alice.secret, body));
      expect(out.at(-1)!.result).toMatchObject({ runId: "42", installed: true, appId: "com.acme.demo" });
      const install = JSON.parse(installs(t)[0]!.body) as { tool: string; args: string[] };
      expect(install.tool).toBe("simctl");
      expect(install.args[0]).toBe("install");
      expect(install.args[1]!.startsWith(join(t.home, "worker", "artifacts"))).toBe(true);
      expect(install.args[1]!.endsWith("Demo.app")).toBe(true);
      for (const [zip, platforms, reason] of [
        [app(), ["iPhoneOS"], /not a simulator build/],
        [app([{ name: "Demo.app/evil", data: Buffer.from("/Users/owner/.ssh"), mode: 0o120777 }]), ["iPhoneSimulator"], /symbolic link/],
      ] as const) {
        const bad = fakeGh({ zip });
        const u = await setup(on(), { leasePlatform: "ios" }, { ciRunner: withPlutil(bad, [...platforms]) });
        await u.allocate(u.alice.secret, A);
        const refused = await lines(await ciInstall(u, u.alice.secret, body));
        expect(refused.at(-1)!.error?.message).toMatch(reason);
        expect(installs(u)).toHaveLength(0);
      }
    });

    it("names the installed package, and the real package in a downgrade hint (#89)", async () => {
      const gh = fakeGh({ zip: zipOf([{ name: "androidApp-debug.apk", data: REAL_APK }]) });
      const t = await setup(on(), { leasePlatform: "android" }, { ciRunner: gh.runner });
      await t.allocate(t.alice.secret, A);
      const out = await lines(await ciInstall(t, t.alice.secret, body));
      expect(out.at(-1)!.result).toMatchObject({ runId: "42", installed: true, appId: "com.measify.pianolune", versionCode: 3 });
      expect(out.some((l) => l.log === "Installing app-debug (com.measify.pianolune versionCode 3) on the lease")).toBe(true);
      expect(await readFile(join(t.home, "worker", "audit.log"), "utf8")).toContain("app com.measify.pianolune");
      const old = await setup(on(), { leasePlatform: "android", installFails: "Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected: Update version code 2 is older than current 3]" }, { ciRunner: gh.runner });
      await old.allocate(old.alice.secret, A);
      const refused = (await lines(await ciInstall(old, old.alice.secret, body))).at(-1)!.error as { code: string; hint?: string; details?: Record<string, unknown> };
      expect(refused).toMatchObject({ code: "DEVICE_ERROR", details: { reason: "INSTALL_DOWNGRADE", appId: "com.measify.pianolune" } });
      expect(refused.hint).toContain('uninstall_app {app_id: "com.measify.pianolune"}');
    });
  });

  it("16c. a scoped token gets only its areas, never more than the policy (#46)", async () => {
    const t = await setup({ limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 512, tokenDays: 7 } });
    const viewer = await t.tokens.issue("ci-readonly", 7, ["interaction", "inspection", "screenshots"]);
    await t.allocate(viewer.secret, A);
    const cmd = (command: string, positionals: string[] = []) => t.rpc(viewer.secret, "agent_device.command", { command, leaseId: A, positionals });
    expect((await cmd("press", ["@e1"])).status).toBe(200);
    expect((await cmd("snapshot")).status).toBe(200);
    // install, files, recording, device shell: outside its scopes.
    const upload = await t.call(viewer.secret, "POST", "/v1/agent-device/upload", "APK", { "content-type": "application/octet-stream", "x-agent-device-lease-id": A });
    expect(upload.status).toBe(403);
    expect((await cmd("record", ["start"])).status).toBe(403);
    expect((await t.exec(viewer.secret, A, "adb", ["shell", "id"])).status).toBe(403);
    // The refusal names the token's limit and the pairing that would allow it, not a policy switch
    // that is already on (self-test C5).
    const refused = await (await cmd("record", ["start"])).text();
    expect(refused).toContain("this token is limited to interaction, inspection, screenshots, and recording is not one of them");
    expect(refused).toContain("--scope interaction,inspection,screenshots,recording");
    expect(refused).not.toContain("allow.recording");
    expect(await upload.text()).toContain("install is not one of them");
    // The unscoped token still gets everything the policy allows.
    await t.allocate(t.alice.secret, B);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "record", leaseId: B, positionals: ["start"] })).status).toBe(200);
  });

  it("16b. files can go to the Files app's On My iPhone and come back (#47)", async () => {
    const { mkdtemp: mt, readFile: rf, realpath: rp } = await import("node:fs/promises");
    const group = await rp(await mt(join(tmpdir(), "td-files-")));
    const t = await setup({}, { filesGroup: group });
    await t.allocate(t.alice.secret, A);
    const put = await t.call(t.alice.secret, "POST", `/v1/leases/${A}/files?destination=files&name=tones.mid`, "MThd", { "content-type": "application/octet-stream" });
    expect(put.status).toBe(200);
    expect(await rf(join(group, "File Provider Storage", "tones.mid"), "utf8")).toBe("MThd");
    const got = await t.call(t.alice.secret, "GET", `/v1/leases/${A}/files?area=files&path=tones.mid`);
    expect(got.status).toBe(200);
    expect(await got.text()).toBe("MThd");
    expect((await t.call(t.alice.secret, "GET", `/v1/leases/${A}/files?area=files&path=${encodeURIComponent("../x")}`)).status).not.toBe(200);
    expect((await t.call(t.alice.secret, "POST", `/v1/leases/${A}/files?destination=files&name=.hidden`, "x", { "content-type": "application/octet-stream" })).status).toBe(403);
  });

  it("15. the device shell reaches leased emulators only, never phones", async () => {
    const t = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, physicalDevices: true }, limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 512, tokenDays: 7 } });
    await t.allocate(t.alice.secret, A);
    await t.allocate(t.alice.secret, B, { physical: true });
    expect((await t.exec(t.alice.secret, A, "adb", ["shell", "dumpsys media.audio_flinger | grep -c Track"])).status).toBe(200);
    expect((await t.exec(t.alice.secret, B, "adb", ["shell", "dumpsys media.audio_flinger"])).status).toBe(403);
    expect((await t.exec(t.mallory.secret, A, "adb", ["shell", "id"])).status).toBe(404);
    const off = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, deviceShell: false } });
    await off.allocate(off.alice.secret, A);
    expect((await off.exec(off.alice.secret, A, "adb", ["shell", "id"])).status).toBe(403);
  });

  it("16. files reach a leased iOS simulator's Photos or app container only (#5)", async () => {
    const { mkdir: mk, readFile: rf, symlink, writeFile: wf } = await import("node:fs/promises");
    const root = await mkdtemp(join(tmpdir(), "td-container-"));
    await mk(join(root, "Documents"));
    await wf(join(root, "Documents", "export.json"), '{"ok":true}');
    const outside = await mkdtemp(join(tmpdir(), "td-outside-"));
    await wf(join(outside, "secret.txt"), "owner's file");
    await symlink(join(outside, "secret.txt"), join(root, "Documents", "link.txt"));
    const { realpath: rp } = await import("node:fs/promises");
    const t = await setup({}, { container: await rp(root) });
    await t.allocate(t.alice.secret, A);
    const put = (secret: string, lease: string, q: string, body = "data") => t.call(secret, "POST", `/v1/leases/${lease}/files?${q}`, body, { "content-type": "application/octet-stream" });
    const get = (secret: string, lease: string, q: string) => t.call(secret, "GET", `/v1/leases/${lease}/files?${q}`);
    // Writes land in the app's Documents, under the given plain name only.
    expect((await put(t.alice.secret, A, "destination=documents&app=com.example&name=seed.json", '{"n":1}')).status).toBe(200);
    expect(await rf(join(root, "Documents", "seed.json"), "utf8")).toBe('{"n":1}');
    for (const name of ["../escape.json", "/Users/owner/x", ".hidden", "a/b.json", ""]) {
      // Refused by the route check (encoded slashes and dots: 404) or by the name rule (403).
      expect([403, 404], name).toContain((await put(t.alice.secret, A, `destination=documents&app=com.example&name=${encodeURIComponent(name)}`)).status);
    }
    const { readdir: rd } = await import("node:fs/promises");
    expect((await rd(join(root, "Documents"))).sort()).toEqual(["export.json", "link.txt", "seed.json"]);
    // No writing through a link that points out of the container.
    expect((await put(t.alice.secret, A, "destination=documents&app=com.example&name=link.txt", "overwrite")).status).toBe(403);
    expect(await rf(join(outside, "secret.txt"), "utf8")).toBe("owner's file");
    // Photos takes media only; the staged copy is handed to simctl addmedia and removed.
    expect((await put(t.alice.secret, A, "destination=photos&name=cat.png", "PNG")).status).toBe(200);
    expect(t.upstream.seen.some((x) => x.path.endsWith("/exec") && x.body.includes("addmedia"))).toBe(true);
    expect((await put(t.alice.secret, A, "destination=photos&name=script.sh")).status).toBe(403);
    // Reads stay inside the container, links included.
    const ok = await get(t.alice.secret, A, "app=com.example&path=Documents%2Fexport.json");
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe('{"ok":true}');
    expect((await get(t.alice.secret, A, "app=com.example&path=Documents%2Flink.txt")).status).toBe(403);
    for (const path of ["../../etc/passwd", "/etc/passwd", "Documents/../../x", "Other/x"]) {
      expect([403, 404], path).toContain((await get(t.alice.secret, A, `app=com.example&path=${encodeURIComponent(path)}`)).status);
    }
    // Another client's lease, an Android lease, and the policy switch.
    expect((await put(t.mallory.secret, A, "destination=documents&app=com.example&name=x.json")).status).toBe(404);
    const android = await setup({}, { leasePlatform: "android", container: root });
    await android.allocate(android.alice.secret, A);
    expect((await android.call(android.alice.secret, "POST", `/v1/leases/${A}/files?destination=photos&name=a.png`, "x")).status).toBe(400);
    const off = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, files: false } }, { container: root });
    await off.allocate(off.alice.secret, A);
    expect((await off.call(off.alice.secret, "GET", `/v1/leases/${A}/files?app=com.example&path=Documents%2Fexport.json`)).status).toBe(403);
  });

  // MOCKED simctl: the fake refuses the file and names the path it was given, that path's folder, or the path as a file URL.
  it("a photo the simulator refuses is named by its file name, not by where the guard staged it", async () => {
    const { dirname } = await import("node:path");
    const { pathToFileURL } = await import("node:url");
    const refused = async (says: (path: string) => string, name = "cat.png") => {
      const t = await setup({}, { addmediaFails: says });
      await t.allocate(t.alice.secret, A);
      const r = await t.call(t.alice.secret, "POST", `/v1/leases/${A}/files?destination=photos&name=${encodeURIComponent(name)}`, "PNG", { "content-type": "application/octet-stream" });
      expect(r.status).toBe(400);
      const message = ((await r.json()) as { error: { message: string } }).error.message;
      expect(message).not.toContain(t.home);
      expect(message).not.toContain("staging");
      expect(message).not.toMatch(/\/[^/ ]+\//);
      return message;
    };
    expect(await refused((path) => `Could not import ${path}`)).toBe("simctl addmedia failed: Could not import cat.png");
    expect(await refused((path) => `Nothing to import in ${dirname(path)}`)).toBe("simctl addmedia failed: Nothing to import in the folder of cat.png");
    expect(await refused((path) => `Could not import ${pathToFileURL(path).href}`, "my cat.png")).toBe("simctl addmedia failed: Could not import file://my%20cat.png");
  });

  it("17. uploads keep agent-device's artifact and resume headers (#23)", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const headers = {
      "x-agent-device-lease-id": A,
      "content-type": "application/octet-stream",
      "x-artifact-type": "file",
      "x-artifact-filename": "app-debug.apk",
      "x-artifact-hash": "a".repeat(64),
      "x-artifact-hash-algorithm": "sha256",
      "content-range": "bytes 0-3/4",
      "x-upload-offset": "0",
    };
    expect((await t.call(t.alice.secret, "POST", "/v1/agent-device/upload", "APK!", headers)).status).toBe(200);
    const forwarded = t.upstream.seen.find((x) => x.path === "/v1/agent-device/upload")!.headers;
    for (const [k, v] of Object.entries(headers)) expect(forwarded[k], k).toBe(v);
    // The client's credential never reaches Simlock; the guard sends the local one.
    expect(forwarded["authorization"]).toBe("Bearer slk_LOCALONLYSECRET");
  });

  it("18. a restarted guard still knows whose lease is whose (an update must not cut a running agent off)", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    expect((await stat(join(t.home, "worker", "leases.json"))).mode & 0o777).toBe(0o600);
    const again = await startGuard({
      upstream: { kind: "local", baseUrl: t.upstream.url, token: "slk_LOCALONLYSECRET", tenant: "local", runId: "r", clientId: "c", source: "test" },
      policy: t.policy,
      env: t.env,
    });
    cleanups.push(again.close);
    const shot = (secret: string) =>
      fetch(`${again.url}/v1/agent-device/rpc`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "agent_device.command", params: { leaseId: A, meta: { leaseId: A }, command: "screenshot" } }),
      });
    expect((await shot(t.alice.secret)).status).toBe(200);
    expect((await shot(t.mallory.secret)).status).toBe(403);
  });

  it("20. crash reports: only this lease's simulator, only since the lease began (#59)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-crash-"));
    const ips = (udid: string, app = "Pianolune") =>
      `${JSON.stringify({ app_name: app, bundleID: `com.measify.${app.toLowerCase()}`, app_version: "1.0.0" })}\n${JSON.stringify({ exception: { type: "EXC_BREAKPOINT", signal: "SIGTRAP" }, procPath: `/Users/x/Library/Developer/CoreSimulator/Devices/${udid}/data/App`, faultingThread: 0, threads: [{ frames: [{ imageIndex: 0, symbol: "main" }] }], usedImages: [{ name: "Pianolune" }] })}`;
    await writeFile(join(dir, "Pianolune-2026-11-02-225531.ips"), ips(SIM_UDID));
    await writeFile(join(dir, "Other-2026-11-02-225600.ips"), ips("00000000-0000-0000-0000-000000000000", "Other"));
    await writeFile(join(dir, "Safari-2026-11-02-225700.ips"), "{}\n{}"); // the Mac's own app
    const t = await setup({}, { crashDir: dir });
    await t.allocate(t.alice.secret, A);
    const list = (await (await t.call(t.alice.secret, "GET", `/v1/leases/${A}/crashes`)).json()) as { reports: Array<{ name: string; exception?: string }> };
    expect(list.reports.map((r) => r.name)).toEqual(["Pianolune-2026-11-02-225531.ips"]);
    expect(list.reports[0]!.exception).toBe("EXC_BREAKPOINT (SIGTRAP)");
    const latest = await t.call(t.alice.secret, "GET", `/v1/leases/${A}/crashes/latest`);
    expect(latest.status).toBe(200);
    expect(await latest.text()).toContain(SIM_UDID);
    expect((await t.call(t.alice.secret, "GET", `/v1/leases/${A}/crashes/Other-2026-11-02-225600.ips`)).status).toBe(404);
    expect((await t.call(t.alice.secret, "GET", `/v1/leases/${A}/crashes/..%2Fx.ips`)).status).toBe(404);
    expect((await t.call(t.mallory.secret, "GET", `/v1/leases/${A}/crashes`)).status).toBe(404);
  });

  it("21. an iOS app's console: launched with stdout/stderr in files the guard picks, read back by the owner only (#59)", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const launch = await t.call(t.alice.secret, "POST", `/v1/leases/${A}/console`, { appId: "com.measify.pianolune", args: ["-flag"] });
    expect(launch.status).toBe(200);
    const sent = JSON.parse(t.upstream.seen.filter((x) => x.path.endsWith("/exec")).at(-1)!.body) as { tool: string; args: string[] };
    expect(sent.tool).toBe("simctl");
    expect(sent.args.slice(0, 2)).toEqual(["launch", "--terminate-running-process"]);
    const out = join(t.home, "worker", "console", `${A}.out.log`);
    expect(sent.args).toContain(`--stdout=${out}`);
    expect(sent.args.slice(-2)).toEqual(["com.measify.pianolune", "-flag"]);
    // A caller cannot point the output elsewhere.
    expect((await t.call(t.alice.secret, "POST", `/v1/leases/${A}/console`, { appId: "com.x", args: ["--stdout=/etc/x"] })).status).toBe(400);
    await writeFile(out, "Api: REQUEST https://api.pianolune.com/v1/import\nApi: RESPONSE 200 OK\n");
    const read = (await (await t.call(t.alice.secret, "GET", `/v1/leases/${A}/console?lines=1`)).json()) as { stdout: string[]; captured: boolean };
    expect(read).toMatchObject({ stdout: ["Api: RESPONSE 200 OK"], captured: true });
    expect((await t.call(t.mallory.secret, "GET", `/v1/leases/${A}/console`)).status).toBe(404);
  });

  it("22. timed iOS taps: iOS leases only, interaction and input on, steps checked (#58)", async () => {
    const body = { steps: [{ t: 0, x: 10, y: 10 }], viewport: { width: 402, height: 874 }, orientation: "portrait" };
    const android = await setup({}, { leasePlatform: "android" });
    await android.allocate(android.alice.secret, A, { platform: "android" });
    expect((await android.call(android.alice.secret, "POST", `/v1/leases/${A}/touches`, body)).status).toBe(400);
    const off = await setup({ allow: { ...GuardPolicySchema.parse({}).allow, input: false } });
    await off.allocate(off.alice.secret, A);
    const refused = await off.call(off.alice.secret, "POST", `/v1/leases/${A}/touches`, body);
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("allow.input");
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    expect((await t.call(t.alice.secret, "POST", `/v1/leases/${A}/touches`, { ...body, steps: [{ t: 500, x: 1, y: 1 }, { t: 0, x: 1, y: 1 }] })).status).toBe(400);
    expect((await t.call(t.alice.secret, "POST", `/v1/leases/${A}/touches`, { ...body, orientation: "sideways" })).status).toBe(400);
    expect((await t.call(t.mallory.secret, "POST", `/v1/leases/${A}/touches`, body)).status).toBe(404);
  });

  it("19. agent-device's diagnostics for a failed request reach only the session's owner", async () => {
    const t = await setup();
    await t.allocate(t.alice.secret, A);
    const path = (lease: string) => `/v1/agent-device/sessions/tok_c3ffdeb1-118a%3Atd-8e267af7a097-${lease.slice(0, 12)}/requests/152ae64bc4d8b38c/diagnostics`;
    expect((await t.call(t.alice.secret, "GET", path(A))).status).toBe(200);
    expect(t.upstream.seen.some((x) => x.path === path(A))).toBe(true);
    expect((await t.call(t.mallory.secret, "GET", path(A))).status).toBe(404);
    expect((await t.call(t.alice.secret, "GET", path(B))).status).toBe(404);
    expect((await t.call(t.alice.secret, "GET", "/v1/agent-device/sessions/other/requests/x/diagnostics")).status).toBe(404);
  });

  it("20. diagnostics of a failed allocate reach only the token that tried it, until another token gets that lease (MOCKED Simlock)", async () => {
    const fake: FakeOptions = { allocateError: { code: -32000, message: "DEVICE_UNAVAILABLE" } };
    const t = await setup({}, fake);
    const path = (lease: string) => `/v1/agent-device/sessions/tok_c3ffdeb1-118a%3Atd-8e267af7a097-${lease.slice(0, 12)}/requests/152ae64bc4d8b38c/diagnostics`;
    expect(await (await t.allocate(t.alice.secret, A)).json()).toMatchObject({ error: { message: "DEVICE_UNAVAILABLE" } });
    // The failed allocate still owns nothing: no device command, but its diagnostics can be read.
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "snapshot", leaseId: A })).status).toBe(403);
    expect((await t.call(t.alice.secret, "GET", path(A))).status).toBe(200);
    // Another client cannot read them, and a failed attempt on A opens nothing about B.
    expect((await t.call(t.mallory.secret, "GET", path(A))).status).toBe(404);
    expect((await t.call(t.alice.secret, "GET", path(B))).status).toBe(404);
    // Mallory's own failed attempt on B opens its diagnostics to Mallory only.
    await t.allocate(t.mallory.secret, B);
    expect((await t.call(t.mallory.secret, "GET", path(B))).status).toBe(200);
    expect((await t.call(t.alice.secret, "GET", path(B))).status).toBe(404);
    // Once the lease id is granted to another token, the old failed attempt no longer opens it.
    delete fake.allocateError;
    expect((await t.allocate(t.mallory.secret, A)).status).toBe(200);
    expect((await t.call(t.alice.secret, "GET", path(A))).status).toBe(404);
    expect((await t.call(t.mallory.secret, "GET", path(A))).status).toBe(200);
    // Forwarded only when allowed: no refused request reached Simlock.
    expect(t.upstream.seen.filter((x) => x.path.endsWith("/diagnostics")).length).toBe(3);
  });
});

/**
 * The cost guard (policy.hostStop). Mocked throughout: a fake Simlock, a fake clock and uptime, and a
 * fake stop runner that records the command. Nothing here powers a machine off.
 */
describe("worker guard: several sessions at once (limits.maxSessions above 1; malicious client, MOCKED Simlock)", () => {
  // Every switch on, so each refusal below comes from lease ownership and not from a switch that is off.
  const two = {
    limits: { maxSessions: 2, maxLeaseMinutes: 60, maxUploadMB: 1, tokenDays: 7 },
    allow: { ...GuardPolicySchema.parse({}).allow, notifications: true, builds: true, artifacts: true, shareLinks: true },
  };
  /** Every route keyed by a lease id in its path, with a body an owner could send. */
  const leaseRoutes = (lease: string): Array<[method: string, path: string, body?: unknown]> => [
    ["GET", `/v1/leases/${lease}`],
    ["DELETE", `/v1/leases/${lease}`],
    ["POST", `/v1/leases/${lease}/exec`, { tool: "simctl", args: ["terminate", "com.example.app"] }],
    ["POST", `/v1/leases/${lease}/exec`, { tool: "adb", args: ["shell", "id"] }],
    ["POST", `/v1/leases/${lease}/exec`, { tool: "adb", args: ["logcat", "-d", "-t", "10"] }],
    ["GET", `/v1/leases/${lease}/stream`],
    ["GET", `/v1/leases/${lease}/events`],
    ["GET", `/v1/leases/${lease}/input`],
    ["POST", `/v1/leases/${lease}/files?destination=photos&name=a.png`, "bytes"],
    ["POST", `/v1/leases/${lease}/files?destination=files&name=a.json`, "bytes"],
    ["POST", `/v1/leases/${lease}/files?destination=documents&app=com.example.app&name=a.json`, "bytes"],
    ["GET", `/v1/leases/${lease}/files?app=com.example.app&path=Documents/a.json`],
    ["GET", `/v1/leases/${lease}/files?area=files&path=a.json`],
    ["POST", `/v1/leases/${lease}/build`, { repo: "https://github.com/acme/app", ref: "main" }],
    ["POST", `/v1/leases/${lease}/ci-install`, { repo: "acme/app", artifact: "app" }],
    ["GET", `/v1/leases/${lease}/crashes`],
    ["GET", `/v1/leases/${lease}/crashes/latest`],
    ["POST", `/v1/leases/${lease}/console`, { appId: "com.example.app" }],
    ["GET", `/v1/leases/${lease}/console`],
    ["POST", `/v1/leases/${lease}/touches`, { steps: [{ x: 10, y: 10, atMs: 0 }] }],
    ["POST", `/v1/leases/${lease}/shares`, { hash: "0".repeat(64) }],
    ["GET", `/v1/leases/${lease}/shares`],
    ["DELETE", `/v1/leases/${lease}/shares`],
  ];
  /** Lease calls and one command of every policy area, as the device client sends them. */
  const rpcCalls = (lease: string): Array<[method: string, params: Record<string, unknown>]> => [
    ["agent_device.lease.release", { leaseId: lease }],
    ["agent_device.lease.heartbeat", { leaseId: lease, ttlMs: 60_000 }],
    ...(
      [
        ["open", []],
        ["close", []],
        ["snapshot", []],
        ["apps", []],
        ["press", []],
        ["fill", []],
        ["clipboard", []],
        ["uninstall", ["com.example.app"]],
        ["settings", ["wifi", "on"]],
        ["perf", ["frames"]],
        ["push", ["com.example.app", "{}"]],
        ["screenshot", []],
        ["record", ["start"]],
        ["logs", []],
      ] as Array<[string, string[]]>
    ).map(([command, positionals]): [string, Record<string, unknown>] => ["agent_device.command", { command, positionals, leaseId: lease }]),
  ];
  const inputSocket = (url: string, secret: string, lease: string) =>
    new Promise<"open" | "refused">((resolve) => {
      const ws = new WebSocket(`${url.replace(/^http/, "ws")}/v1/leases/${lease}/input`, { headers: { authorization: `Bearer ${secret}` } });
      ws.on("open", () => (ws.close(), resolve("open")));
      ws.on("error", () => resolve("refused"));
    });

  it("23. two tokens each hold a lease: neither reaches the other's on any route or call keyed by a lease id, by a lease id in a header or in the answer to `devices` on its own lease, and nothing of it reaches Simlock", async () => {
    const udids = { [A]: "AAAAAAAA-803F-4A80-AAA5-457DAF09EC13", [B]: "BBBBBBBB-803F-4A80-AAA5-457DAF09EC13" };
    const t = await setup(two, { udids });
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, B)).status).toBe(200);
    // Each makes an artifact of its own (the fake names it after the lease), to ask for below.
    for (const [secret, own] of [[t.alice.secret, A], [t.mallory.secret, B]] as const) expect((await t.rpc(secret, "agent_device.command", { command: "screenshot", leaseId: own })).status).toBe(200);
    const diagnosticsOf = (lease: string) => `/v1/agent-device/sessions/td-8e267af7a097-${lease.slice(0, 12)}/requests/152ae64bc4d8b38c/diagnostics`;
    const reached = t.upstream.seen.length;
    for (const [secret, theirs] of [[t.alice.secret, B], [t.mallory.secret, A]] as const) {
      for (const [method, path, body] of leaseRoutes(theirs)) {
        const r = await t.call(secret, method, path, body);
        expect({ method, path, status: r.status, body: await r.json() }).toEqual({ method, path, status: 404, body: { error: { code: "UNKNOWN_LEASE", message: "No such lease for this token" } } });
      }
      for (const [method, params] of rpcCalls(theirs)) {
        const r = await t.rpc(secret, method, params);
        expect({ method, command: params["command"], status: r.status, body: await r.json() }).toEqual({ method, command: params["command"], status: 403, body: { error: { code: "FORBIDDEN", message: "refused: lease is not one of yours on this worker" } } });
      }
      expect(await inputSocket(t.url, secret, theirs)).toBe("refused");
      expect((await t.call(secret, "GET", diagnosticsOf(theirs))).status).toBe(404);
      // Its own artifact and its own session's diagnostics, with the other's lease id in the header
      // the daemon reads the tenant from: refused, and the header reaches nothing.
      const own = theirs === A ? B : A;
      const named = { "x-agent-device-lease-id": theirs };
      expect((await t.call(secret, "GET", `/v1/agent-device/artifacts/art-${own.slice(0, 4)}`, undefined, named)).status).toBe(403);
      expect((await t.call(secret, "GET", diagnosticsOf(own), undefined, named)).status).toBe(403);
      // A lease id that is held cannot be asked for again, by its holder's neighbour or anyone.
      expect((await t.allocate(secret, theirs)).status).toBe(409);
    }
    expect(t.upstream.seen.length).toBe(reached);
    // Each still holds and drives its own lease, and only that one.
    for (const [secret, own] of [[t.alice.secret, A], [t.mallory.secret, B]] as const) {
      const status = (await (await t.call(secret, "GET", "/v1/status")).json()) as { leases: Array<{ id: string }> };
      expect(status.leases.map((l) => l.id)).toEqual([own]);
      expect((await t.rpc(secret, "agent_device.command", { command: "press", leaseId: own })).status).toBe(200);
      expect((await t.exec(secret, own, "simctl", ["terminate", "com.example.app"])).status).toBe(200);
      expect((await t.rpc(secret, "agent_device.lease.heartbeat", { leaseId: own, ttlMs: 60_000 })).status).toBe(200);
      expect(await inputSocket(t.url, secret, own)).toBe("open");
      // `devices` on its own lease: the daemon lists both leases' devices, the guard passes on its own.
      const listed = (await (await t.rpc(secret, "agent_device.command", { command: "devices", leaseId: own })).json()) as { result: { data: { devices: unknown[] } } };
      expect(listed.result.data.devices).toEqual([{ id: udids[own], name: `device of ${own.slice(0, 4)}` }]);
      // With its own lease id in the header, its artifact and its diagnostics are served.
      const named = { "x-agent-device-lease-id": own };
      expect((await t.call(secret, "GET", `/v1/agent-device/artifacts/art-${own.slice(0, 4)}`, undefined, named)).status).toBe(200);
      expect((await t.call(secret, "GET", diagnosticsOf(own), undefined, named)).status).toBe(200);
    }
    // The four requests that carried a lease id in that header to Simlock each carried their own.
    const carried = t.upstream.seen.filter((s) => s.headers["x-agent-device-lease-id"] !== undefined).map((s) => [s.path.includes("aaaa") ? A : B, s.headers["x-agent-device-lease-id"]]);
    expect(carried).toHaveLength(4);
    expect(carried.filter(([own, sent]) => own !== sent)).toEqual([]);
  });

  it("27. `devices` with one session is answered as the daemon answered it; an answer of another shape is an empty list, and a refusal is passed on", async () => {
    const fake: FakeOptions = {};
    const t = await setup({}, fake);
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    const devices = async () => (await t.rpc(t.alice.secret, "agent_device.command", { command: "devices", leaseId: A })).json();
    // What the fake answered, whole: its one device, and the rest of the reply.
    const first = await devices();
    expect(first).toEqual({ jsonrpc: "2.0", result: { ok: true, echo: JSON.parse(t.upstream.seen.at(-1)!.body), data: { devices: [{ id: SIM_UDID, name: "device of aaaa" }] } } });
    // A list with entries that are not this lease's device, or not devices at all.
    fake.devicesAnswer = { jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: ["emulator-5556", { id: "emulator-5556", name: "another" }, null, { id: SIM_UDID, name: "mine" }] } } };
    expect(await devices()).toEqual({ jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: [{ id: SIM_UDID, name: "mine" }] } } });
    // Any other shape: an empty list, with nothing of the answer in it.
    for (const other of [{ jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: "emulator-5556, emulator-5558" } } }, { jsonrpc: "2.0", id: 1, result: [{ id: "emulator-5556" }] }, { jsonrpc: "2.0", id: 1, result: { ok: true, devices: [{ id: "emulator-5556" }] } }, ["emulator-5556"], "emulator-5556"]) {
      fake.devicesAnswer = other;
      expect(await devices()).toEqual({ jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: [] } } });
    }
    // A refusal names no device and is passed on, as for any command.
    fake.devicesAnswer = { jsonrpc: "2.0", id: 1, error: { code: -32000, message: "lease is not active" } };
    expect(await devices()).toEqual(fake.devicesAnswer);
    // A lease whose device the guard cannot read lists nothing.
    fake.devicesAnswer = { jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: [{ id: SIM_UDID, name: "mine" }] } } };
    t.upstream.live.delete(A);
    expect(await devices()).toEqual({ jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: [] } } });
  });

  it("28. a release the daemon refuses keeps the session and its owner, at every limit; a lease that ended on the daemon is dropped at the next lease; a release that succeeds frees one session", async () => {
    const fake: FakeOptions = { releaseError: { code: -32000, message: "lease scope mismatch" } };
    const t = await setup({}, fake);
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    // The daemon answers the release with an error, as HTTP 200: the lease still runs there.
    const refused = await t.rpc(t.alice.secret, "agent_device.lease.release", { leaseId: A });
    expect(await refused.json()).toMatchObject({ error: { message: "lease scope mismatch" } });
    expect([...t.upstream.live]).toEqual([A]);
    // The session is still taken, for its owner too, and the lease is still its owner's.
    expect((await t.allocate(t.mallory.secret, B)).status).toBe(429);
    expect((await t.allocate(t.alice.secret, C)).status).toBe(429);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "press", leaseId: A })).status).toBe(200);
    expect((await t.rpc(t.mallory.secret, "agent_device.command", { command: "press", leaseId: A })).status).toBe(403);
    expect([...t.upstream.live]).toEqual([A]);
    // The lease ends on the daemon (its TTL, or the `close` a client sends before its release, after
    // which the daemon answers the release with an error): the next lease finds that out and gets the session.
    t.upstream.live.delete(A);
    expect((await t.allocate(t.mallory.secret, B)).status).toBe(200);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "press", leaseId: A })).status).toBe(403);
    // A release that succeeds frees the session at once, and only that one.
    delete fake.releaseError;
    expect((await t.rpc(t.mallory.secret, "agent_device.lease.release", { leaseId: B })).status).toBe(200);
    expect((await t.rpc(t.mallory.secret, "agent_device.command", { command: "press", leaseId: B })).status).toBe(403);
    expect((await t.allocate(t.alice.secret, C)).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, D)).status).toBe(429);
    expect([...t.upstream.live]).toEqual([C]);
  });

  it("29. the limit counts leases, not tokens: one token can hold every session", async () => {
    const t = await setup(two);
    expect((await t.allocate(t.mallory.secret, A)).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, B)).status).toBe(200);
    expect((await t.allocate(t.alice.secret, C)).status).toBe(429);
  });

  it("30. a release or a DELETE sent while that lease's allocate still runs is answered as the daemon answered it and frees nothing: the lease the allocate then gets has its owner and is counted", async () => {
    const fake: FakeOptions = { allocateDelayMs: 300 };
    const t = await setup({}, fake);
    const soon = () => new Promise((r) => setTimeout(r, 50));
    // The release reaches the daemon before the lease exists there; the allocate is granted after it.
    const first = t.allocate(t.alice.secret, A);
    await soon();
    const early = await t.rpc(t.alice.secret, "agent_device.lease.release", { leaseId: A });
    expect(early.status).toBe(200);
    expect(await early.json()).toMatchObject({ result: { ok: true, echo: { method: "agent_device.lease.release", params: { leaseId: A } } } });
    expect((await first).status).toBe(200);
    expect([...t.upstream.live]).toEqual([A]);
    // The lease is its owner's and takes the one session, for its owner and for anyone else.
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "press", leaseId: A })).status).toBe(200);
    expect((await t.rpc(t.mallory.secret, "agent_device.command", { command: "press", leaseId: A })).status).toBe(403);
    expect((await t.allocate(t.alice.secret, B)).status).toBe(429);
    expect((await t.allocate(t.mallory.secret, B)).status).toBe(429);
    expect([...t.upstream.live]).toEqual([A]);
    // Once the allocate has answered, a release frees the session as before.
    expect((await t.rpc(t.alice.secret, "agent_device.lease.release", { leaseId: A })).status).toBe(200);
    // The same through the route that ends a lease.
    const second = t.allocate(t.alice.secret, C);
    await soon();
    expect((await t.call(t.alice.secret, "DELETE", `/v1/leases/${C}`)).status).toBe(200);
    expect((await second).status).toBe(200);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "press", leaseId: C })).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, D)).status).toBe(429);
    expect([...t.upstream.live]).toEqual([C]);
    // The same when the daemon answers the release only after it granted the lease: what counts is
    // that the release was sent while the allocate ran.
    expect((await t.rpc(t.alice.secret, "agent_device.lease.release", { leaseId: C })).status).toBe(200);
    fake.releaseAnswerDelayMs = 400;
    for (const [id, release] of [
      [D, () => t.rpc(t.alice.secret, "agent_device.lease.release", { leaseId: D })],
      [B, () => t.call(t.alice.secret, "DELETE", `/v1/leases/${B}`)],
    ] as const) {
      const allocate = t.allocate(t.alice.secret, id);
      await soon();
      const late = release();
      expect((await allocate).status).toBe(200);
      expect((await late).status).toBe(200);
      expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "press", leaseId: id })).status).toBe(200);
      expect((await t.allocate(t.mallory.secret, C)).status).toBe(429);
      expect([...t.upstream.live]).toEqual([id]);
      delete fake.releaseAnswerDelayMs;
      expect((await t.rpc(t.alice.secret, "agent_device.lease.release", { leaseId: id })).status).toBe(200);
      fake.releaseAnswerDelayMs = 400;
    }
  });

  it("31. an answer to `devices` that is not JSON, or that says it is and cannot be read, is an empty list or the caller's own device, never what the daemon sent", async () => {
    const mine = "AAAAAAAA-803F-4A80-AAA5-457DAF09EC13";
    const theirs = "BBBBBBBB-803F-4A80-AAA5-457DAF09EC13";
    const fake: FakeOptions = { udids: { [A]: mine, [B]: theirs } };
    const t = await setup(two, fake);
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, B)).status).toBe(200);
    const devices = async () => {
      const answer = await t.rpc(t.alice.secret, "agent_device.command", { command: "devices", leaseId: A });
      expect(answer.headers.get("content-type")).toBe("application/json");
      const text = await answer.text();
      expect(text).not.toContain(theirs);
      return JSON.parse(text) as unknown;
    };
    const empty = { jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: [] } } };
    const both = JSON.stringify({ jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: [{ id: mine }, { id: theirs }] } } });
    // Text that names the other session's device.
    fake.devicesRaw = { contentType: "text/plain", body: `${mine}\n${theirs}\n` };
    expect(await devices()).toEqual(empty);
    // A device list sent as text is read as one and filtered like any other.
    fake.devicesRaw = { contentType: "text/plain", body: both };
    expect(await devices()).toEqual({ jsonrpc: "2.0", id: 1, result: { ok: true, data: { devices: [{ id: mine }] } } });
    // Called JSON, but two lines of it (a progress line, then the result).
    fake.devicesRaw = { contentType: "application/x-ndjson", body: `{"progress":1}\n${both}\n` };
    expect(await devices()).toEqual(empty);
  });

  it("24. at limit 2 a third lease is refused with the session-limit mark, whoever asks; releasing one frees exactly one slot", async () => {
    const t = await setup(two);
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, B)).status).toBe(200);
    const allocates = () => t.upstream.seen.filter((s) => s.body.includes("lease.allocate")).length;
    for (const secret of [t.mallory.secret, t.alice.secret]) {
      const third = await t.allocate(secret, C);
      expect(third.status).toBe(429);
      expect(await third.json()).toEqual({
        error: { code: "NO_CAPACITY", message: expect.stringContaining("This worker allows 2 session(s) at a time"), data: { details: { reason: "SESSION_LIMIT" } } },
      });
    }
    expect(allocates()).toBe(2);
    // A lease id that is held is another refusal, with no mark: waiting does not free it.
    const taken = await t.allocate(t.mallory.secret, A);
    expect(taken.status).toBe(409);
    expect(((await taken.json()) as { error: { data?: unknown } }).error.data).toBeUndefined();
    // One release (lease.release), one slot.
    expect((await t.rpc(t.alice.secret, "agent_device.lease.release", { leaseId: A })).status).toBe(200);
    expect((await t.allocate(t.mallory.secret, C)).status).toBe(200);
    expect((await t.allocate(t.alice.secret, D)).status).toBe(429);
    // One release (DELETE), one slot.
    expect((await t.call(t.mallory.secret, "DELETE", `/v1/leases/${B}`)).status).toBe(200);
    expect((await t.allocate(t.alice.secret, D)).status).toBe(200);
    expect((await t.allocate(t.alice.secret, A)).status).toBe(429);
    expect(allocates()).toBe(4);
  });

  it("25. a lease id taken while the request was being checked is refused without the mark (fake uptime clock, never powers anything off)", async () => {
    // With a cost guard the allocate waits for the uptime before it reserves: two requests for one id
    // both pass the first check, and the later one finds the id taken with a slot still free.
    const t = await setup({ ...two, hostStop: { idleMinutes: 0, maxUptimeHours: 8 } }, {}, {
      platform: "linux",
      uptimeSeconds: async () => (await new Promise((r) => setTimeout(r, 100)), 600),
      hostStopRunner: async () => ({ ok: false, out: "not run in a test" }),
    });
    const answers = await Promise.all([t.allocate(t.alice.secret, A), t.allocate(t.mallory.secret, A)]);
    expect(answers.map((r) => r.status).sort()).toEqual([200, 429]);
    const refused = (await answers.find((r) => r.status === 429)!.json()) as { error: { code: string; data?: unknown } };
    expect(refused.error.code).toBe("NO_CAPACITY");
    expect(refused.error.data).toBeUndefined();
  });

  it("26. a client at a full guard asks again until its wait ends, then gets the refusal it got before; the mark reaches it through the real device client", async () => {
    const t = await setup();
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    const provider = new (class extends SimlockProvider {
      protected override sessionLimitRetryMs = 100;
    })({ kind: "remote", baseUrl: t.url, token: t.mallory.secret, tenant: "tapdance", runId: "tapdance", clientId: "c", source: "test" });
    const progress: string[] = [];
    const refusal = await provider.lease("s", { platform: "ios", ttlMs: 60_000, waitTimeoutMs: 3_000 }, { onProgress: (m) => progress.push(m) }).catch((e: unknown) => e);
    expect(refusal).toMatchObject({
      code: "DEVICE_ERROR",
      message: expect.stringMatching(/^lease failed: This worker allows 1 session\(s\) at a time; another lease is running/),
      details: expect.objectContaining({ reason: "SESSION_LIMIT" }),
    });
    expect(progress.some((m) => m.startsWith("Waiting for a free session on the host"))).toBe(true);
    const lines = (await readFile(join(t.home, "worker", "audit.log"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { client?: string; reason?: string });
    expect(lines.filter((l) => l.client === t.mallory.token.id && l.reason === "session limit").length).toBeGreaterThan(1);
    // The guard kept no list of who waits, and none of the asks reached Simlock.
    expect(t.upstream.seen.filter((s) => s.body.includes("lease.allocate"))).toHaveLength(1);
    expect((await t.rpc(t.alice.secret, "agent_device.command", { command: "press", leaseId: A })).status).toBe(200);
  });
});

describe("cost guard (fake Simlock, fake clock, fake stop runner)", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const until = async (ok: () => boolean, ms = 2000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (ok()) return;
    throw new Error("timed out waiting");
  };
  const costGuard = (
    stop: { idleMinutes: number; maxUptimeHours: number },
    status: unknown,
    o: { platform?: NodeJS.Platform; uptime?: number; fails?: boolean } = {},
    fake: FakeOptions = {},
    policy: Partial<GuardPolicy> = {},
  ) => {
    const clock = { now: 1_000_000_000 };
    const calls: string[][] = [];
    const logs: string[] = [];
    const ready = setup({ hostStop: stop, ...policy }, { status, ...fake }, {
      platform: o.platform ?? "linux",
      now: () => clock.now,
      hostStopIntervalMs: 15,
      uptimeSeconds: async () => o.uptime ?? 600,
      log: (m) => logs.push(m),
      hostStopRunner: async (file, args) => {
        calls.push([file, ...args]);
        return o.fails ? { ok: false, out: "sudo: a password is required" } : { ok: true, out: "" };
      },
    });
    return { ready, clock, calls, logs };
  };
  const NO_LEASES = { leases: [], devices: [] };

  it("powers off with the fixed command after the idle limit, audits it, then refuses new leases", async () => {
    const c = costGuard({ idleMinutes: 30, maxUptimeHours: 0 }, NO_LEASES);
    const t = await c.ready;
    await sleep(80);
    expect(c.calls).toEqual([]);
    c.clock.now += 31 * 60_000;
    await until(() => c.calls.length > 0);
    expect(c.calls[0]).toEqual(["sudo", "-n", "/usr/bin/systemctl", "poweroff"]);
    const log = await readFile(join(t.home, "worker", "audit.log"), "utf8");
    expect(log).toContain('"path":"host-stop"');
    expect(log).toContain("idle for 31 min");
    const refused = await t.allocate(t.alice.secret, A);
    expect(refused.status).toBe(503);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("NO_CAPACITY");
    expect(c.calls).toHaveLength(1);
  });

  it("does not power off while Simlock reports a lease, even one made locally, not through the guard", async () => {
    const c = costGuard({ idleMinutes: 30, maxUptimeHours: 0 }, { leases: [{ id: C }], devices: [] });
    await c.ready;
    c.clock.now += 120 * 60_000;
    await sleep(120);
    expect(c.calls).toEqual([]);
  });

  it("does not power off while a guard request is open, and counts its end as activity", async () => {
    const c = costGuard({ idleMinutes: 30, maxUptimeHours: 0 }, NO_LEASES, {}, { leaseDelayMs: 300 });
    const t = await c.ready;
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    const open = t.call(t.alice.secret, "GET", `/v1/leases/${A}`);
    await sleep(30);
    c.clock.now += 60 * 60_000;
    await sleep(100);
    expect(c.calls).toEqual([]);
    await open;
    await sleep(80);
    expect(c.calls).toEqual([]); // the request just ended: idle time starts again from then
    c.clock.now += 31 * 60_000;
    await until(() => c.calls.length > 0);
  });

  it("does not power off while a build runs", async () => {
    let finish: () => void = () => undefined;
    const gate = new Promise<void>((r) => (finish = r));
    const { mkdir: mk } = await import("node:fs/promises");
    const runner: import("@tapdance/provider-simlock").CommandRunner = async (command, args) => {
      if (command === "git" && args[0] === "clone") await mk(join(args.at(-1)!, "App.xcodeproj"), { recursive: true });
      if (command === "git" && args.includes("rev-parse")) return { code: 0, output: `${"b".repeat(40)}\n` };
      if (command === "xcodebuild") {
        await gate;
        await mk(join(args[args.indexOf("-derivedDataPath") + 1]!, "Build", "Products", "Debug-iphonesimulator", "App.app"), { recursive: true });
      }
      return { code: 0, output: "" };
    };
    const c = costGuard({ idleMinutes: 30, maxUptimeHours: 0 }, NO_LEASES, {}, { buildRunner: runner }, {
      allow: { ...GuardPolicySchema.parse({}).allow, builds: true },
      builds: { repos: ["https://github.com/acme/app"], protectedRefs: [], gitAuth: "none", timeoutMinutes: 5 },
    });
    const t = await c.ready;
    await t.allocate(t.alice.secret, A);
    const build = t.call(t.alice.secret, "POST", `/v1/leases/${A}/build`, { repo: "https://github.com/acme/app", ref: "main" }).then((r) => r.text());
    await sleep(50);
    c.clock.now += 60 * 60_000;
    await sleep(100);
    expect(c.calls).toEqual([]);
    finish();
    await build;
  });

  it("past the uptime cap refuses new leases with the owner's reason, and powers off once none runs", async () => {
    // A lease still runs, so the guard cannot power off before the refusal below is checked.
    const status = { leases: [{ id: C }], devices: [] };
    const c = costGuard({ idleMinutes: 0, maxUptimeHours: 8 }, status, { uptime: 9 * 3600 });
    const t = await c.ready;
    const refused = await t.allocate(t.alice.secret, A);
    expect(refused.status).toBe(503);
    const body = (await refused.json()) as { error: { code: string; message: string; hint: string } };
    expect(body.error.code).toBe("NO_CAPACITY");
    expect(body.error.message).toContain("uptime cap (8 h)");
    expect(body.error.hint).toContain("owner set an uptime cap");
    // Not the session limit: no mark a waiting client would ask again for.
    expect((body.error as { data?: unknown }).data).toBeUndefined();
    expect(t.upstream.seen.some((s) => s.body.includes("lease.allocate"))).toBe(false);
    expect(c.calls).toEqual([]);
    status.leases = [];
    await until(() => c.calls.length > 0);
  });

  it("logs a failing stop command once an hour and keeps serving", async () => {
    const c = costGuard({ idleMinutes: 1, maxUptimeHours: 0 }, NO_LEASES, { fails: true });
    const t = await c.ready;
    c.clock.now += 2 * 60_000;
    await until(() => c.calls.length >= 3);
    expect(c.logs.filter((l) => l.includes("failed")).length).toBe(1);
    c.clock.now += 61 * 60_000;
    await until(() => c.logs.filter((l) => l.includes("failed")).length === 2);
    expect((await t.call(t.alice.secret, "GET", "/v1/status")).status).toBe(200);
  });

  it("never acts on macOS, whatever the policy says", async () => {
    const c = costGuard({ idleMinutes: 1, maxUptimeHours: 1 }, NO_LEASES, { platform: "darwin", uptime: 99 * 3600 });
    const t = await c.ready;
    c.clock.now += 24 * 60 * 60_000;
    await sleep(100);
    expect(c.calls).toEqual([]);
    expect((await t.allocate(t.alice.secret, A)).status).toBe(200);
    expect(c.logs.some((l) => l.includes("ignored on macOS"))).toBe(true);
  });
});


describe("worker guard: tokens trusted by hash (`worker guard trust`)", () => {
  // Built from parts, like every token in these tests: the secret exists only on the client.
  const secret = ["tdg", "trusted".padEnd(32, "x")].join("_");
  const digest = createHash("sha256").update(secret).digest("hex");

  it("a trusted hash lets the matching secret in and nothing else, and uses issue's hash format", async () => {
    const t = await setup();
    expect(t.alice.token.hash).toBe(createHash("sha256").update(t.alice.secret).digest("hex"));
    const { token, added } = await t.tokens.trust(digest, "cloud-laptop", 7);
    expect(added).toBe(true);
    expect(token).toMatchObject({ label: "cloud-laptop", hash: digest });
    expect((await t.tokens.verify(secret))?.id).toBe(token.id);
    expect((await t.call(secret, "GET", "/v1/status")).status).toBe(200);
    expect((await t.call(`${secret}y`, "GET", "/v1/status")).status).toBe(401);
    expect((await t.call(digest, "GET", "/v1/status")).status).toBe(401);
  });

  it("trusting the same hash again changes nothing; a malformed hash is refused", async () => {
    const t = await setup();
    const first = await t.tokens.trust(digest, "cloud-laptop", 7);
    const again = await t.tokens.trust(digest.toUpperCase(), "cloud-laptop", 7);
    expect(again).toMatchObject({ added: false, token: { id: first.token.id } });
    expect((await t.tokens.all()).filter((x) => x.hash === digest)).toHaveLength(1);
    for (const bad of ["", digest.slice(1), `${digest}0`, `${digest.slice(1)}g`, ` ${digest}`, secret]) {
      await expect(t.tokens.trust(bad, "x", 7)).rejects.toMatchObject({ code: "USAGE" });
    }
    await expect(t.tokens.trust(digest, "bad label\n", 7)).rejects.toMatchObject({ code: "USAGE" });
    expect(await t.tokens.all()).toHaveLength(3);
  });

  it("trust, issue and revoke running at once all land (one writer at a time)", async () => {
    const t = await setup();
    const other = createHash("sha256").update(`${secret}2`).digest("hex");
    const [, issued, revoked] = await Promise.all([t.tokens.trust(digest, "a", 7), t.tokens.issue("b", 7), t.tokens.revoke(t.alice.token.id), t.tokens.trust(other, "c", 7)]);
    expect(revoked).toBe(1);
    const all = await t.tokens.all();
    expect(all.map((x) => x.hash)).toEqual(expect.arrayContaining([digest, other, issued.token.hash]));
    expect(all.find((x) => x.id === t.alice.token.id)?.revokedAt).toBeDefined();
    expect(existsSync(`${t.tokens.path}.lock`)).toBe(false);
  });

  it("a revoked or expired trusted hash is refused, and trusting it again does not bring it back", async () => {
    const t = await setup();
    const revoked = await t.tokens.trust(digest, "cloud-laptop", 7);
    await t.tokens.revoke(revoked.token.id);
    expect(await t.tokens.verify(secret)).toBeUndefined();
    expect((await t.call(secret, "GET", "/v1/status")).status).toBe(401);
    await expect(t.tokens.trust(digest, "cloud-laptop", 7)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const other = ["tdg", "expiring".padEnd(32, "z")].join("_");
    const otherDigest = createHash("sha256").update(other).digest("hex");
    await t.tokens.trust(otherDigest, "ci", 7);
    const all = await t.tokens.all();
    await writeFile(t.tokens.path, JSON.stringify(all.map((x) => (x.hash === otherDigest ? { ...x, expiresAt: new Date(Date.now() - 1000).toISOString() } : x))));
    expect(await t.tokens.verify(other)).toBeUndefined();
    await expect(t.tokens.trust(otherDigest, "ci", 7)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
