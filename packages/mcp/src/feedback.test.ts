import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { Tapdance } from "@tapdance/sdk";
import { FakeProvider } from "@tapdance/sdk/testing";
import { FEEDBACK_INSTRUCTION, FEEDBACK_TOOL, SERVER_INSTRUCTIONS, TOOLS, createMcpServer } from "./index.js";

// The opt-in send_feedback tool against a MOCKED Tapdance Cloud API (a local HTTP server) and a
// MOCKED provider (FakeProvider): no network, no device.

// Built from parts so no secret scanner flags this file.
const KEY = ["7|tdc", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcd"].join("_");
const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((done) => s.close(() => done()))));
});

async function mockApi() {
  const seen: Array<{ method: string; url: string; auth: string; body: string }> = [];
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (d: Buffer) => (body += d.toString()));
    req.on("end", () => {
      seen.push({ method: req.method ?? "", url: req.url ?? "", auth: req.headers.authorization ?? "", body });
      res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ status: "received" }));
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/tapdance/v1`, seen };
}

async function connect(apiUrl: string, o: { user?: object; project?: object } = {}) {
  const home = mkdtempSync(join(tmpdir(), "td-mcp-feedback-"));
  const cwd = mkdtempSync(join(tmpdir(), "td-mcp-feedback-cwd-"));
  if (o.user) writeFileSync(join(home, "config.json"), JSON.stringify(o.user));
  if (o.project) writeFileSync(join(cwd, "tapdance.config.json"), JSON.stringify(o.project));
  writeFileSync(join(home, "credentials.json"), JSON.stringify({ cloud: { apiKey: KEY, url: apiUrl } }), { mode: 0o600 });
  const tapdance = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home, TAPDANCE_CLOUD_URL: apiUrl }, session: { id: "mcp-feedback-test", source: "test" }, provider: new FakeProvider() });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "0" });
  await Promise.all([createMcpServer(tapdance).connect(a), client.connect(b)]);
  const call = async (args: Record<string, unknown>) => {
    const r = (await client.callTool({ name: "send_feedback", arguments: args })) as { content: Array<{ type: string; text?: string }>; isError?: boolean };
    return { isError: r.isError === true, text: r.content.find((c) => c.type === "text")?.text ?? "" };
  };
  return { client, call };
}

const ON = { feedback: { enabled: true } };

describe("MCP send_feedback (mocked API, mocked provider)", () => {
  it("is not listed and adds nothing to the instructions while feedback.enabled is off, also when a project file asks for it", async () => {
    const api = await mockApi();
    expect(TOOLS.map((t) => t.name)).not.toContain("send_feedback");
    expect(SERVER_INSTRUCTIONS).not.toContain("send_feedback");
    for (const o of [{}, { project: ON }]) {
      const { client, call } = await connect(api.url, o);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
      expect(client.getInstructions()).toBe(SERVER_INSTRUCTIONS);
      expect((await call({ sentiment: "positive", message: "It worked." })).isError).toBe(true);
    }
    expect(api.seen).toEqual([]);
  });

  it("is listed with one instruction line when the user's config turns it on, and sends one POST", async () => {
    const api = await mockApi();
    const { client, call } = await connect(api.url, { user: ON });
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...TOOLS.map((t) => t.name), "send_feedback"].sort());
    expect(tools.find((t) => t.name === "send_feedback")?.inputSchema.required?.sort()).toEqual(["message", "sentiment"]);
    expect(client.getInstructions()).toBe(`${SERVER_INSTRUCTIONS}\n${FEEDBACK_INSTRUCTION}`);
    expect(FEEDBACK_INSTRUCTION).toContain("send_feedback");

    const sent = await call({ sentiment: "negative", message: "wait_for timed out twice.", feature: "wait_for" });
    expect(sent.isError, sent.text).toBe(false);
    expect(JSON.parse(sent.text)).toEqual({ sent: true });
    expect(api.seen).toHaveLength(1);
    expect(api.seen[0]).toMatchObject({ method: "POST", url: "/api/tapdance/v1/feedback", auth: `Bearer ${KEY}` });
    const body = JSON.parse(api.seen[0]!.body) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["feature", "message", "sentiment", "version"]);
    expect(body).toMatchObject({ sentiment: "negative", message: "wait_for timed out twice.", feature: "wait_for" });
  });

  it("refuses an unknown input key, a bad sentiment and a secret, and sends nothing", async () => {
    const api = await mockApi();
    const { call } = await connect(api.url, { user: ON });
    const valid = { sentiment: "positive", message: "It worked." };
    expect(FEEDBACK_TOOL.input.safeParse(valid).success).toBe(true);
    expect(FEEDBACK_TOOL.input.safeParse({ ...valid, feature: "lease", context: "A login test." }).success).toBe(true);
    for (const bad of [{ ...valid, nonsense: 1 }, { ...valid, device: "Pixel 8" }, { ...valid, sentiment: "angry" }, { sentiment: "positive" }, { ...valid, message: "x".repeat(2001) }]) {
      expect(FEEDBACK_TOOL.input.safeParse(bad).success, JSON.stringify(bad).slice(0, 60)).toBe(false);
    }
    expect((await call({ ...valid, nonsense: 1 })).isError).toBe(true);
    const secret = ["slk", "AbCdEfGhIjKl"].join("_");
    const refused = await call({ ...valid, context: `the log said ${secret}` });
    expect(refused.isError).toBe(true);
    expect(JSON.parse(refused.text)).toMatchObject({ error: { code: "USAGE" } });
    expect(refused.text).not.toContain(secret);
    expect(api.seen).toEqual([]);
  });
});
