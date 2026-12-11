import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// `tapdance feedback` through the built CLI against a MOCKED Tapdance Cloud API (a local HTTP server, no network).
const cli = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const version = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

// Built from parts so no secret scanner flags this file.
const KEY = ["7|tdc", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd"].join("_");

let server: Server | undefined;
afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

/** Records every request and gives each the same answer (201 unless told otherwise). */
async function mockApi(answer: { status: number; body: unknown } = { status: 201, body: { status: "received" } }) {
  const seen: Array<{ method: string; url: string; auth: string; body: string }> = [];
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d: Buffer) => (body += d.toString()));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization ?? "", body });
      res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/tapdance/v1`, seen };
}

/** Runs the built CLI without blocking this process, so the mock server can answer it. */
function tapdance(args: string[], env: Record<string, string>, cwd = mkdtempSync(join(tmpdir(), "td-cwd-"))): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [cli, ...args], { cwd, env: { PATH: process.env["PATH"] ?? "", TAPDANCE_SESSION_ID: "feedback-test", ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString()));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString()));
    child.on("close", (code) => done({ code, stdout, stderr }));
    child.stdin.end("");
  });
}

/** A scratch TAPDANCE_HOME: feedback turned on in the user's config and a saved login, unless told otherwise. */
function home(apiUrl: string, o: { on?: boolean; loggedIn?: boolean } = {}): Record<string, string> {
  const dir = mkdtempSync(join(tmpdir(), "td-feedback-"));
  if (o.on !== false) writeFileSync(join(dir, "config.json"), JSON.stringify({ feedback: { enabled: true } }));
  if (o.loggedIn !== false) writeFileSync(join(dir, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url: apiUrl } }), { mode: 0o600 });
  return { TAPDANCE_HOME: dir, TAPDANCE_CLOUD_URL: apiUrl };
}

const NOTE = ["--sentiment", "positive", "--message", "The lease was ready in one call."];

describe("tapdance feedback (mock API)", () => {
  it("is off by default: refused with the command that turns it on, nothing sent; a project file cannot turn it on", async () => {
    const api = await mockApi();
    const env = home(api.url, { on: false });
    const text = await tapdance(["feedback", ...NOTE], env);
    expect(text.code).toBe(5);
    expect(text.stderr).toContain("FORBIDDEN");
    expect(text.stderr).toContain("tapdance config set --global feedback.enabled true");
    const project = mkdtempSync(join(tmpdir(), "td-project-"));
    writeFileSync(join(project, "tapdance.config.json"), JSON.stringify({ feedback: { enabled: true } }));
    const json = await tapdance(["--json", "feedback", ...NOTE], env, project);
    expect(json.code).toBe(5);
    expect(JSON.parse(json.stdout)).toMatchObject({ error: { code: "FORBIDDEN", hint: expect.stringContaining("tapdance config set --global feedback.enabled true") } });
    expect(api.seen).toEqual([]);

    // The command the hint names turns it on, through `config set` as it is.
    const set = await tapdance(["config", "set", "--global", "feedback.enabled", "true"], env);
    expect(set.code, set.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(env["TAPDANCE_HOME"]!, "config.json"), "utf8"))).toMatchObject({ feedback: { enabled: true } });
    const sent = await tapdance(["feedback", ...NOTE], env);
    expect(sent.code, sent.stderr).toBe(0);
    expect(api.seen).toHaveLength(1);
  });

  it("on but not logged in: AUTH_FAILED with the login hint, nothing sent", async () => {
    const api = await mockApi();
    const r = await tapdance(["--json", "feedback", ...NOTE], home(api.url, { loggedIn: false }));
    expect(r.code).toBe(5);
    expect(JSON.parse(r.stdout)).toMatchObject({ error: { code: "AUTH_FAILED", hint: expect.stringContaining("tapdance login") } });
    expect(api.seen).toEqual([]);
  });

  it("on and logged in: one POST with the key as Bearer and exactly the given fields plus the version", async () => {
    const api = await mockApi();
    const env = home(api.url);
    const text = await tapdance(["feedback", ...NOTE], env);
    expect(text.code, text.stderr).toBe(0);
    expect(text.stdout.trim().split("\n")).toHaveLength(1);
    expect(text.stdout).toContain("Feedback sent");
    expect(api.seen).toHaveLength(1);
    expect(api.seen[0]).toMatchObject({ method: "POST", url: "/api/tapdance/v1/feedback", auth: `Bearer ${KEY}` });
    expect(JSON.parse(api.seen[0]!.body)).toEqual({ sentiment: "positive", message: "The lease was ready in one call.", version });

    const json = await tapdance(["--json", "feedback", "--sentiment", "negative", "--message", "wait_for timed out twice.", "--feature", "wait_for", "--context", "Testing a login screen on Android."], env);
    expect(json.code, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout)).toEqual({ sent: true });
    expect(api.seen).toHaveLength(2);
    expect(JSON.parse(api.seen[1]!.body)).toEqual({ sentiment: "negative", message: "wait_for timed out twice.", feature: "wait_for", context: "Testing a login screen on Android.", version });
    for (const r of [text, json]) expect(`${r.stdout}${r.stderr}`).not.toContain("tdc_");
  });

  it("refuses a secret or an email address with USAGE, prints it nowhere, and sends nothing", async () => {
    const api = await mockApi();
    const env = home(api.url);
    // Built from parts so no secret scanner flags this file.
    const secrets = [
      KEY,
      ["tdg", "AbCdEfGhIjKlMnOpQrStUvWxYz012345"].join("_"),
      ["slk", "AbCdEfGhIjKl"].join("_"),
      ["Bearer", "abcDEF0123456789xyz"].join(" "),
      ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "SflKxwRJSMeKKF2QT4fwpM"].join("."),
      ["a", "b.co"].join("@"),
    ];
    const fields = ["message", "context", "feature"];
    for (const [i, secret] of secrets.entries()) {
      // Each kind of secret in a different field, in text and in JSON output by turns.
      const field = fields[i % 3]!;
      const args = field === "message" ? ["--sentiment", "neutral", "--message", `it printed ${secret} here`] : ["--sentiment", "neutral", "--message", "It worked.", `--${field}`, `it printed ${secret} here`];
      const r = await tapdance([...(i % 2 ? ["--json"] : []), "feedback", ...args], { ...env, TAPDANCE_DEBUG: "1" });
      expect(r.code, `${field} ${i}`).toBe(2);
      expect(`${r.stdout}${r.stderr}`).toContain("USAGE");
      expect(`${r.stdout}${r.stderr}`).toContain(field);
      expect(`${r.stdout}${r.stderr}`).not.toContain(secret);
      expect(`${r.stdout}${r.stderr}`).not.toContain("it printed");
    }
    expect(api.seen).toEqual([]);
  });

  it("refuses a bad sentiment, an over-long field and a missing option with exit 2, and sends nothing", async () => {
    const api = await mockApi();
    const env = home(api.url);
    const bad = await tapdance(["--json", "feedback", "--sentiment", "angry", "--message", "It broke."], env);
    expect(bad.code).toBe(2);
    expect(JSON.parse(bad.stdout)).toMatchObject({ error: { code: "USAGE" } });
    const long = await tapdance(["--json", "feedback", "--sentiment", "neutral", "--message", "x".repeat(2001)], env);
    expect(long.code).toBe(2);
    expect(JSON.parse(long.stdout)).toMatchObject({ error: { code: "USAGE" } });
    const longFeature = await tapdance(["--json", "feedback", ...NOTE, "--feature", "x".repeat(101)], env);
    expect(JSON.parse(longFeature.stdout)).toMatchObject({ error: { code: "USAGE" } });
    expect((await tapdance(["feedback", "--sentiment", "neutral"], env)).code).toBe(2);
    expect((await tapdance(["feedback", "--help"], env)).code).toBe(0);
    expect(api.seen).toEqual([]);
  });

  it("says NOT_SUPPORTED when the service has feedback off, and a retryable error when the account is rate limited", async () => {
    const off = await mockApi({ status: 403, body: { error: { code: "feedback_disabled", message: "Feedback is not open yet" } } });
    const r = await tapdance(["--json", "feedback", ...NOTE], home(off.url));
    expect(r.code).toBe(8);
    expect(JSON.parse(r.stdout)).toMatchObject({ error: { code: "NOT_SUPPORTED", message: expect.stringContaining("Feedback is not open yet") } });
    expect(off.seen).toHaveLength(1);
    await new Promise<void>((done) => server!.close(() => done()));

    const limited = await mockApi({ status: 429, body: { error: { code: "rate_limited", message: "Daily feedback limit reached", retry_after_s: 3600 } } });
    const l = await tapdance(["--json", "feedback", ...NOTE], home(limited.url));
    expect(l.code).toBe(4);
    expect(JSON.parse(l.stdout)).toMatchObject({ error: { code: "PROVIDER_UNAVAILABLE", retryable: true, retryAfterMs: 3_600_000 } });
    expect(limited.seen).toHaveLength(1);
  });
});
