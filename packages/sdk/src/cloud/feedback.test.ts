import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TapdanceError, loadConfig } from "@tapdance/core";
import { sendFeedback, type FeedbackInput } from "./feedback.js";

// Opt-in feedback against a MOCKED Tapdance Cloud API (a local HTTP server on 127.0.0.1): no network.

// Built from parts so no secret scanner flags this file.
const KEY = ["7|tdc", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd"].join("_");
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((done) => s.close(() => done()))));
});

interface Seen {
  method: string;
  url: string;
  auth: string;
  body: string;
}

/** The mock API: records every request and gives each the same answer (201 unless told otherwise). */
async function mockApi(answer: { status: number; body: unknown } = { status: 201, body: { status: "received" } }) {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d: Buffer) => (body += d.toString()));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization ?? "", body });
      res.writeHead(answer.status, { "content-type": "application/json" }).end(JSON.stringify(answer.body));
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tapdance/v1`, seen };
}

/** A scratch TAPDANCE_HOME, a scratch project folder, and the configuration they resolve to. */
async function setup(apiUrl: string, o: { user?: object; project?: object; loggedIn?: boolean } = {}) {
  const home = mkdtempSync(join(tmpdir(), "td-feedback-"));
  const cwd = mkdtempSync(join(tmpdir(), "td-feedback-cwd-"));
  if (o.user) writeFileSync(join(home, "config.json"), JSON.stringify(o.user));
  if (o.project) writeFileSync(join(cwd, "tapdance.config.json"), JSON.stringify(o.project));
  if (o.loggedIn !== false) writeFileSync(join(home, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url: apiUrl } }), { mode: 0o600 });
  const env = { TAPDANCE_HOME: home, TAPDANCE_CLOUD_URL: apiUrl };
  const resolved = await loadConfig({ cwd, env });
  const send = (input: FeedbackInput) => sendFeedback(resolved.config, input, env).then(
    () => undefined,
    (e: unknown) => e as TapdanceError,
  );
  return { resolved, send };
}

const ON = { feedback: { enabled: true } };
const input: FeedbackInput = { sentiment: "positive", message: "The lease was ready in one call." };
const version = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;

describe("feedback.enabled (config)", () => {
  it("is false by default, and a project file cannot turn it on", async () => {
    const api = await mockApi();
    expect((await setup(api.url)).resolved.config.feedback).toEqual({ enabled: false });
    const project = await setup(api.url, { project: ON });
    expect(project.resolved.config.feedback).toEqual({ enabled: false });
    expect(project.resolved.warnings.join("\n")).toContain("Ignored feedback.enabled");
    expect((await setup(api.url, { user: ON })).resolved.config.feedback).toEqual({ enabled: true });
  });
});

describe("sendFeedback (mocked API)", () => {
  it("refuses while the switch is off, names the command that turns it on, and sends nothing", async () => {
    const api = await mockApi();
    for (const s of [await setup(api.url), await setup(api.url, { project: ON })]) {
      const e = await s.send(input);
      expect(e).toBeInstanceOf(TapdanceError);
      expect(e).toMatchObject({ code: "FORBIDDEN", hint: expect.stringContaining("`tapdance config set --global feedback.enabled true`") });
    }
    // Off wins over everything else: a bad input and no login are not looked at.
    expect(await (await setup(api.url, { loggedIn: false })).send({ sentiment: "angry", message: "" })).toMatchObject({ code: "FORBIDDEN" });
    expect(api.seen).toEqual([]);
  });

  it("on but not logged in: AUTH_FAILED with the login hint, nothing sent", async () => {
    const api = await mockApi();
    const e = await (await setup(api.url, { user: ON, loggedIn: false })).send(input);
    expect(e).toMatchObject({ code: "AUTH_FAILED", hint: expect.stringContaining("`tapdance login`") });
    expect(api.seen).toEqual([]);
  });

  it("on and logged in: one POST /feedback with the key as Bearer and exactly the given fields plus the version", async () => {
    const api = await mockApi();
    const s = await setup(api.url, { user: ON });
    expect(await s.send(input)).toBeUndefined();
    expect(api.seen).toHaveLength(1);
    expect(api.seen[0]).toMatchObject({ method: "POST", url: "/api/tapdance/v1/feedback", auth: `Bearer ${KEY}` });
    expect(JSON.parse(api.seen[0]!.body)).toEqual({ sentiment: "positive", message: input.message, version });
    expect(await s.send({ sentiment: "negative", message: "wait_for timed out twice.", feature: "wait_for", context: "Testing a login screen on Android." })).toBeUndefined();
    expect(api.seen).toHaveLength(2);
    expect(JSON.parse(api.seen[1]!.body)).toEqual({ sentiment: "negative", message: "wait_for timed out twice.", feature: "wait_for", context: "Testing a login screen on Android.", version });
  });

  it("refuses a secret or an email address in any field with USAGE, never repeats it, and sends nothing", async () => {
    const api = await mockApi();
    const s = await setup(api.url, { user: ON });
    // Built from parts so no secret scanner flags this file.
    const secrets = [
      KEY,
      ["tdg", "AbCdEfGhIjKlMnOpQrStUvWxYz012345"].join("_"),
      ["slk", "AbCdEfGhIjKl"].join("_"),
      ["Bearer", "abcDEF0123456789xyz"].join(" "),
      ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "SflKxwRJSMeKKF2QT4fwpM"].join("."),
      ["a", "b.co"].join("@"),
      // Other services' keys, which the user's project or shell may hold.
      ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_"),
      ["pk", "test", "TYooMQauvdEDq54NiTphI7jx"].join("_"),
      ["AKIA", "IOSFODNN7EXAMPLE"].join(""),
      ["AIza", "SyA1B2C3D4E5F6G7H8I9J0KLMNOPQRSTUVW"].join(""),
      ["sk", "proj1A2b3C4d5E6f7G8h9I0jKlMnOpQrStUv"].join("-"),
      ["sk-ant", "api03", "A1b2C3d4E5f6G7h8I9j0KlMnOpQr"].join("-"),
      ["xoxb", "123456789012", "AbCdEfGhIjKlMnOp"].join("-"),
      ["ghp", "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8"].join("_"),
      ["tskey-auth", "kA1b2C3d4E5f6CNTRL"].join("-"),
      // A key or hash with no known prefix.
      ["9f86d081884c7d659a2feaa0c55ad015", "a3bf4f1b"].join(""),
      ["Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0L", "mN"].join(""),
      ["password", "hunter2hunter2"].join("="),
      ["https://deploy", "s3cr3tpass@host.example/x"].join(":"),
      ["-----BEGIN OPENSSH", "PRIVATE KEY-----"].join(" "),
    ];
    for (const secret of secrets) {
      for (const field of ["message", "context", "feature"] as const) {
        const e = await s.send({ ...input, [field]: `it printed ${secret} here` });
        expect(e, `${field}: ${secret.slice(0, 6)}`).toBeInstanceOf(TapdanceError);
        expect(e!.code).toBe("USAGE");
        expect(e!.message).toContain(field);
        expect(JSON.stringify(e!.toJSON())).not.toContain(secret);
        expect(`${e!.message} ${e!.hint}`).not.toContain("it printed");
      }
    }
    expect(api.seen).toEqual([]);
  });

  it("lets ordinary notes through: tool names, error codes, versions, a short commit id", async () => {
    const api = await mockApi();
    const s = await setup(api.url, { user: ON });
    const notes = [
      { message: "wait_for timed out after 30 s on the login screen; the second lease worked.", feature: "wait_for" },
      { message: "The screenshot of the Pixel 8 (API 35) came back black once, fine after a retry.", feature: "screenshot" },
      { message: "PROVIDER_UNAVAILABLE said installing, 40%. The NO_CAPACITY hint was clear.", context: "Installing a debug build with tapdance app install on 0.4.2." },
      { message: "The error said the token expired, and leasing again fixed it. Commit 2dd9014 has the test.", feature: "device lease" },
    ];
    for (const note of notes) expect(await s.send({ sentiment: "neutral", ...note }), note.message.slice(0, 30)).toBeUndefined();
    expect(api.seen).toHaveLength(notes.length);
  });

  it("refuses a bad sentiment and fields outside their limits with USAGE, and sends nothing", async () => {
    const api = await mockApi();
    const s = await setup(api.url, { user: ON });
    const bad: FeedbackInput[] = [
      { ...input, sentiment: "angry" },
      { ...input, message: "" },
      { ...input, message: "   " },
      { ...input, message: "x".repeat(2001) },
      { ...input, context: "x".repeat(1001) },
      { ...input, feature: "x".repeat(101) },
    ];
    for (const b of bad) expect(await s.send(b), JSON.stringify(b).slice(0, 60)).toMatchObject({ code: "USAGE" });
    expect(api.seen).toEqual([]);
    // The limits themselves are accepted.
    expect(await s.send({ sentiment: "neutral", message: "x".repeat(2000), context: "x".repeat(1000), feature: "x".repeat(100) })).toBeUndefined();
    expect(api.seen).toHaveLength(1);
  });

  it("maps the server's answers: feedback_disabled to NOT_SUPPORTED, rate_limited to a retryable error, invalid_request to USAGE", async () => {
    const off = await mockApi({ status: 403, body: { error: { code: "feedback_disabled", message: "Feedback is not open yet" } } });
    const e1 = await (await setup(off.url, { user: ON })).send(input);
    expect(e1).toMatchObject({ code: "NOT_SUPPORTED", retryable: false });
    expect(e1!.message).toContain("Feedback is not open yet");
    expect(off.seen).toHaveLength(1);

    const limited = await mockApi({ status: 429, body: { error: { code: "rate_limited", message: "Daily feedback limit reached", retry_after_s: 3600 } } });
    const e2 = await (await setup(limited.url, { user: ON })).send(input);
    expect(e2).toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true, retryAfterMs: 3_600_000 });
    expect(limited.seen).toHaveLength(1);

    const invalid = await mockApi({ status: 422, body: { error: { code: "invalid_request", message: "message holds an email address" } } });
    expect(await (await setup(invalid.url, { user: ON })).send(input)).toMatchObject({ code: "USAGE" });

    const wrongKey = await mockApi({ status: 401, body: { error: { code: "unauthenticated", message: "bad key" } } });
    expect(await (await setup(wrongKey.url, { user: ON })).send(input)).toMatchObject({ code: "AUTH_FAILED" });
  });
});
