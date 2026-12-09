import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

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
