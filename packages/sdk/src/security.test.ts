// Every test here runs against FakeProvider (an in-memory stand-in, not a device) or on plain data.
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { redactObject, type LeaseHandle, type UiElement } from "@tapdance/core";
import { Tapdance, runScenario, validateScenario, type DeviceOperation, type DeviceOperationResult } from "./index.js";
import { runChecks } from "./checks.js";
import { NOT_JUDGED, NOT_PROOF, buildDeclarations, findSecrets, logSecrets, maskSecrets, passwordFields } from "./security.js";
import { FakeProvider } from "./testing.js";

// The sample values are put together here, so no file of the repository holds a text of these shapes.
const BEARER = ["a1b2c3d4e5f6", "g7h8i9j0k1l2_m3"].join("");
const JWT = ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk"].join(".");
const AWS = ["AKIA", "IOSFODNN7", "EXAMPLE"].join("");
const GITHUB = `ghp_${"a1B2".repeat(9)}`;
const STRIPE = ["sk", "live", "4eC39HqLyjWDarjtT1zdp7dc"].join("_");
const KEY_HEADER = `-----BEGIN RSA ${"PRIVATE"} KEY-----`;
const KEY_END = `-----END RSA ${"PRIVATE"} KEY-----`;
const KEY_BODY = ["MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7", "VJTUt9Us8cKjMzEfYyjiWA4R4ypbHqGC1dMZbm2ZKQ==".padStart(52, "x")];
const at = (text: string) => `12-12 10:00:01.000  4242  4242 F Net     : ${text}`;

describe("secret-shaped text in log lines", () => {
  it("finds each shape, and shows its kind, its line and a masked form only", () => {
    const lines = [at("start"), at(`Authorization: Bearer ${BEARER}`), at(`id token ${JWT}`), at(`key=${AWS} region eu`), at(`cloning with ${GITHUB}`), at(`charge with ${STRIPE}`)];
    const found = findSecrets(lines);
    expect(found.map((f) => [f.kind, f.index])).toEqual([["bearer token", 1], ["JSON Web Token", 2], ["AWS access key id", 3], ["GitHub token", 4], ["Stripe live secret key", 5]]);
    expect(found.map((f) => f.masked)).toEqual([
      `Bearer [masked, ${BEARER.length} characters]`,
      `eyJ[masked, ${JWT.length - 3} more characters]`,
      "AKIA[masked, 16 more characters]",
      "ghp_[masked, 36 more characters]",
      "sk_live_[masked, 24 more characters]",
    ]);
    for (const value of [BEARER, JWT, AWS.slice(4), GITHUB.slice(4), STRIPE.slice(8)]) expect(JSON.stringify(found.map((f) => [f.kind, f.masked]))).not.toContain(value);
    // The masked forms pass through the report's own redaction as they are.
    expect(redactObject(found.map((f) => `checks-fault-logs.txt line 3: ${f.kind}, ${f.masked}`))).toEqual(found.map((f) => `checks-fault-logs.txt line 3: ${f.kind}, ${f.masked}`));
    const masked = maskSecrets(lines.join("\n"), found);
    for (const value of [BEARER, JWT, AWS, GITHUB, STRIPE]) expect(masked).not.toContain(value);
    expect(masked).toContain("Authorization: Bearer [masked]");
  });

  it("a bearer token that is a JSON Web Token is one finding", () => {
    expect(findSecrets([at(`Authorization: Bearer ${JWT}`)]).map((f) => f.kind)).toEqual(["bearer token"]);
  });

  it("a private key over several lines is one finding at its header, and its body is what gets masked", () => {
    const lines = [at("before"), at(KEY_HEADER), at(KEY_BODY[0]!), at(KEY_BODY[1]!), at(KEY_END), at("after onTrimMemoryRunningCritical")];
    const found = findSecrets(lines);
    expect(found).toEqual([{ kind: "private key", index: 1, masked: `${KEY_HEADER} [key body masked]`, values: KEY_BODY }]);
    expect(maskSecrets(lines.join("\n"), found)).toBe([at("before"), at(KEY_HEADER), at("[masked]"), at("[masked]"), at(KEY_END), at("after onTrimMemoryRunningCritical")].join("\n"));
    // On one line, as a logger writes it with the line breaks escaped.
    const line = at(`${KEY_HEADER}\\n${KEY_BODY[0]}\\n${KEY_END} done`);
    const one = findSecrets([line]);
    expect(one).toMatchObject([{ kind: "private key", index: 0 }]);
    expect(maskSecrets(line, one)).toBe(at(`${KEY_HEADER}\\[masked]\\n${KEY_END} done`));
    // A header alone is still reported; a line that is not key body ends the key.
    expect(findSecrets([at(KEY_HEADER), at("next line of the log")])).toEqual([{ kind: "private key", index: 0, masked: `${KEY_HEADER} [key body masked]`, values: [] }]);
  });

  it("leaves near misses alone", () => {
    const near = [
      "Bearer token missing from the request",
      "Bearer authentication-required-for-this-endpoint",
      `Bearer ${BEARER.slice(0, 19)}`,
      "the bearer of bad news eyJ is not a token",
      `eyJhbGciOiJIUzI1NiJ9.${"x".repeat(12)}`,
      `${AWS.slice(0, 19)} is one character short`,
      `${AWS}MORE is longer than a key id`,
      AWS.toLowerCase(),
      `ghp_${"a1B2".repeat(8)}`,
      ["sk", "test", "4eC39HqLyjWDarjtT1zdp7dc"].join("_"),
      "-----BEGIN CERTIFICATE-----",
      "-----BEGIN PUBLIC KEY-----",
      "private key missing: BEGIN PRIVATE KEY",
    ];
    expect(findSecrets(near.map(at))).toEqual([]);
  });

  it("a long line of token-like runs is looked through in good time", () => {
    // The longest line logcat writes is about 4,000 characters; this one is made to make the token shapes work hardest.
    const line = at("eyJhbGciOiJIUzI1NiJ9-".repeat(200));
    const started = Date.now();
    expect(findSecrets(Array.from({ length: 50 }, () => line))).toEqual([]);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("says which log file still holds what was found: one that is not a copy in the run's folder, one that cannot be rewritten", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-sec-"));
    const session = await mkdtemp(join(tmpdir(), "td-sec-session-"));
    const line = at(`Fatal: header was Bearer ${BEARER}`);
    // The copy into the run's folder failed, so the check that read the log names the session's own file.
    const own = join(session, "log-3.txt");
    await writeFile(own, `# fake\n${line}\n`);
    const kept = await logSecrets([{ file: own, lines: [{ at: 2, text: line }] }], "dev.tapdance.demo", dir);
    expect(kept.summary).toBe(`1 secret-shaped text in the 1 fault-level or crash log line of dev.tapdance.demo this run read (bearer token), shown masked here and still in log-3.txt. ${NOT_JUDGED}`);
    expect(kept.details).toEqual(["log-3.txt is not a copy in the run's folder, so it was not rewritten and still holds what was found", `log-3.txt line 2: bearer token, Bearer [masked, ${BEARER.length} characters]`]);
    expect(kept.files).toEqual([own]);
    expect(readFileSync(own, "utf8")).toContain(BEARER);
    expect(JSON.stringify({ ...kept, found: undefined })).not.toContain(BEARER);

    // A copy in the run's folder that cannot be read back and written.
    const gone = join(dir, "checks-fault-logs.txt");
    const unwritten = await logSecrets([{ file: gone, lines: [{ at: 2, text: line }] }], "dev.tapdance.demo", dir);
    expect(unwritten.summary).toContain("(bearer token), shown masked here and still in checks-fault-logs.txt.");
    expect(unwritten.details).toEqual(["checks-fault-logs.txt could not be rewritten, so the file still holds what was found", `checks-fault-logs.txt line 2: bearer token, Bearer [masked, ${BEARER.length} characters]`]);

    // The usual case: the copy is rewritten, and nothing more is said.
    await writeFile(gone, `# fake\n${line}\n`);
    const masked = await logSecrets([{ file: gone, lines: [{ at: 2, text: line }] }], "dev.tapdance.demo", dir);
    expect(masked.summary).toContain("(bearer token), shown masked. ");
    expect(masked.details).toHaveLength(1);
    expect(readFileSync(gone, "utf8")).toBe(`# fake\n${at("Fatal: header was Bearer [masked]")}\n`);
  });
});

describe("a password field not marked secure", () => {
  const field = (e: Partial<UiElement>): UiElement => ({ ref: "@e1", role: "text-field", ...e });
  const screen = (...elements: UiElement[]) => [{ checkpoint: "sign in", elements }];

  it("reports a text field that says password and that the tree does not mark as a password field", () => {
    const r = passwordFields(screen(field({ label: "Email", secure: false }), field({ ref: "@e2", label: "Password", identifier: "pw", secure: false }), field({ ref: "@e3", role: "EditText", label: "hunter2", placeholder: "Confirm password", secure: false })));
    expect(r.details).toEqual([
      'sign in: the text field "Password" (id pw, @e2) is not marked as a password field in the UI tree',
      'sign in: the text field "Confirm password" (@e3) is not marked as a password field in the UI tree',
    ]);
    expect(r.summary).toMatch(/^2 text fields that say password and are not marked as a password field at the 1 checkpoint\./);
    expect(r.summary).toContain(NOT_JUDGED);
    // The tree's mark is what is read: nothing is said about what the screen shows, and what was typed is not repeated.
    expect(JSON.stringify(r)).not.toMatch(/is shown|visible/);
    expect(JSON.stringify(r)).not.toContain("hunter2");
  });

  it("passes over a field that is marked, by the tree's flag or by its role", () => {
    const r = passwordFields(screen(field({ label: "Password", secure: true }), field({ ref: "@e2", role: "secure-text-field", label: "Passcode" })));
    expect(r.details).toBeUndefined();
    expect(r.summary).toBe(`2 password fields at the 1 checkpoint marked as a password field. ${NOT_PROOF}`);
  });

  it("does not judge a field the tree says nothing about, and says so", () => {
    const r = passwordFields(screen(field({ label: "Password" })));
    expect(r.details).toBeUndefined();
    expect(r.summary).toContain("1 more field not judged: the UI tree does not say whether it is a password field.");
  });

  it("leaves near misses alone: other words, other elements, no checkpoint", () => {
    const near = screen(
      field({ label: "Password hint", secure: false }),
      field({ label: "Search passwords", role: "search", secure: false }),
      field({ label: "mypassword", secure: false }),
      { ref: "@e5", role: "text", label: "Password" },
      { ref: "@e6", role: "button", label: "Forgot password" },
      { ref: "@e7", role: "switch", label: "Show password", secure: false },
    );
    expect(passwordFields(near)).toEqual({ summary: `No text field at the 1 checkpoint says password in its label or hint. ${NOT_PROOF}` });
    expect(passwordFields([]).summary).toMatch(/^No checkpoint passed/);
  });
});

/** An APK whose manifest is not one this reads, and simulator apps with an XML Info.plist: the file reading itself is tested in provider-simlock. */
describe("the build's own declarations", () => {
  const plist = (dict: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${dict}</dict></plist>\n`;
  const app = async (name: string, dict: string) => {
    const dir = join(await mkdtemp(join(tmpdir(), "td-sec-")), name);
    await mkdir(dir);
    await writeFile(join(dir, "Info.plist"), plist(dict));
    return dir;
  };

  it("reports an iOS build that sets NSAllowsArbitraryLoads, and says when iOS does not apply the key", async () => {
    const open = await buildDeclarations(await app("Open.app", "<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>"));
    expect(open.details).toEqual(["Open.app: NSAllowsArbitraryLoads is set in Info.plist: App Transport Security is off, except for a domain the file gives its own settings"]);
    expect(open.summary).toBe(`Open.app declares 1 setting to look at. ${NOT_JUDGED}`);
    const narrowed = await buildDeclarations(await app("Narrowed.app", "<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/><key>NSAllowsArbitraryLoadsInWebContent</key><true/></dict>"));
    expect(narrowed.details).toEqual(["Narrowed.app: NSAllowsArbitraryLoads is set in Info.plist, and iOS does not apply it because the file also has NSAllowsArbitraryLoadsInWebContent; what that allows is not judged"]);
    expect(JSON.stringify(narrowed)).not.toContain("is off");
    const closed = await buildDeclarations(await app("Closed.app", "<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><false/></dict>"));
    expect(closed).toEqual({ summary: `Closed.app does not set NSAllowsArbitraryLoads, which would switch App Transport Security off; its other keys are not judged. ${NOT_PROOF}` });
  });

  it("Android: says what else decides about cleartext traffic, a network security configuration or the default of the target", async () => {
    const of = (declared: Record<string, unknown>) => buildDeclarations("/builds/app-debug.apk", async () => ({ platform: "android", ...declared }));
    const targets = "android:usesCleartextTraffic is not declared: Android then allows cleartext traffic for a build that targets API 27 or lower, and the target is not read.";
    const configured = "The build names a network security configuration, which decides about cleartext traffic in place of android:usesCleartextTraffic from Android 7 (API 24) on; that file is not read.";

    expect(await of({ debuggable: true, usesCleartextTraffic: true, allowBackup: false })).toEqual({
      summary: `app-debug.apk declares 2 settings to look at. ${NOT_JUDGED}`,
      details: ["app-debug.apk: the build is debuggable (android:debuggable), as a debug build is", "app-debug.apk: cleartext network traffic is allowed (android:usesCleartextTraffic)"],
    });
    // The attribute is not the last word when the build names a configuration.
    const both = await of({ usesCleartextTraffic: true, allowBackup: false, networkSecurityConfig: true });
    expect(both.details).toEqual(["app-debug.apk: cleartext network traffic is allowed by android:usesCleartextTraffic, unless the network security configuration the build names says otherwise"]);
    expect(both.summary).toBe(`app-debug.apk declares 1 setting to look at. ${configured} ${NOT_JUDGED}`);
    // Not declared: allowed or not by the build's target, which is not read, so it is said and not counted as a finding.
    expect(await of({ allowBackup: false })).toEqual({ summary: `app-debug.apk declares none of: debuggable, cleartext traffic allowed, backup allowed. ${targets} ${NOT_PROOF}` });
    expect((await of({ allowBackup: false, networkSecurityConfig: true })).summary).toBe(`app-debug.apk declares none of: debuggable, cleartext traffic allowed, backup allowed. ${configured} ${NOT_PROOF}`);
    expect((await of({ usesCleartextTraffic: false, allowBackup: false })).summary).toBe(`app-debug.apk declares none of: debuggable, cleartext traffic allowed, backup allowed. ${NOT_PROOF}`);
    // Backup has one default, so a build that does not declare it is reported.
    expect((await of({ usesCleartextTraffic: false })).details).toEqual(["app-debug.apk: backup of the app's data is allowed (android:allowBackup is not declared, and Android's default is to allow it)"]);
  });

  it("says so when there is no build file or it cannot be read", async () => {
    expect((await buildDeclarations(undefined)).summary).toBe("The scenario installed no build, so there is no build file to read");
    const dir = await mkdtemp(join(tmpdir(), "td-sec-"));
    await writeFile(join(dir, "app.aab"), "not read");
    const r = await buildDeclarations(join(dir, "app.aab"));
    expect(r.details).toBeUndefined();
    expect(r.summary).toMatch(/^app\.aab could not be read for its declarations/);
  });
});

/** Still not a device: log lines and a screen a test sets, and a hook after a tap. */
class FakeSecurityProvider extends FakeProvider {
  logLines: string[] = [];
  crashLines: string[] = [];
  afterTap?: () => void;
  async tap(...args: Parameters<FakeProvider["tap"]>) {
    const r = await super.tap(...args);
    this.afterTap?.();
    return r;
  }
  async logs() {
    return { source: "fake", lines: [...this.logLines], truncated: false };
  }
  async crashLogs() {
    return { source: "fake crash", lines: [...this.crashLines], truncated: false };
  }
  async device(_handle: LeaseHandle, _operation: DeviceOperation): Promise<DeviceOperationResult> {
    return { ok: true, message: "done", data: {} };
  }
}

async function setup(provider: FakeSecurityProvider) {
  const home = await mkdtemp(join(tmpdir(), "td-sec-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-sec-proj-"));
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "security-test", source: "test" }, provider });
  return { t, cwd };
}

describe("the security checks in a scenario run (MOCKED: FakeProvider)", () => {
  it("report as info after the four checks and leave a passing run's verdict as it was", async () => {
    const provider = new FakeSecurityProvider();
    provider.screen = { app: "dev.tapdance.demo", elements: [{ ref: "@e1", role: "text-field", label: "Password", secure: false }, { ref: "@e2", role: "button", label: "Sign in" }], truncated: false, warnings: [] };
    const { t, cwd } = await setup(provider);
    await t.lease({ platform: "ios" });
    await mkdir(join(cwd, "Demo.app"));
    await writeFile(join(cwd, "Demo.app", "Info.plist"), '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict></dict></plist>\n');
    const scenario = validateScenario({ name: "Sign in", app: { id: "dev.tapdance.demo", path: "Demo.app" }, steps: [{ checkpoint: { name: "sign in" } }] });
    const report = await runScenario(t, scenario, { file: join(cwd, "a.yaml") });

    expect(report.checks.map((c) => c.id)).toEqual(["crashes", "fault_logs", "accessibility", "frames", "log_secrets", "password_fields", "build_declarations"]);
    const security = report.checks.slice(4);
    expect(security.map((c) => c.status)).toEqual(["info", "info", "info"]);
    expect(security[0]!.summary).toContain(NOT_PROOF);
    expect(security[1]).toMatchObject({ details: [expect.stringContaining('sign in: the text field "Password" (@e1) is not marked as a password field')] });
    expect(security[2]).toMatchObject({ details: ["Demo.app: NSAllowsArbitraryLoads is set in Info.plist: App Transport Security is off, except for a domain the file gives its own settings"] });
    // Two findings, and the run is what it would be without them.
    expect(report.status).toBe("pass");
    expect(report.verdict.status).toBe("pass");
    expect(report.verdict.criteria.map((c) => c.name)).not.toEqual(expect.arrayContaining(["log_secrets", "password_fields", "build_declarations"]));
    // The findings are on the page and in the tables of report.md and proof.md.
    expect(readFileSync(report.proofPath, "utf8")).toContain("is not marked as a password field in the UI tree");
    for (const file of [report.summaryPath, report.proofMarkdownPath]) expect(readFileSync(file, "utf8")).toContain("| password_fields | INFO | 1 text field that says password and is not marked as a password field at the 1 checkpoint.");
    expect(readFileSync(report.proofMessagePath, "utf8")).toContain("\nSecurity, not judged: password_fields\n");
  });

  it("say why when the run has nothing for them to read, and are still info", async () => {
    const { t } = await setup(new FakeSecurityProvider());
    await t.lease({ platform: "android" });
    const report = await runScenario(t, validateScenario({ name: "Bare", steps: [{ press_key: { key: "home" } }] }));
    expect(report.checks.slice(4).map((c) => [c.id, c.status, c.summary])).toEqual([
      ["log_secrets", "info", "No log line of the app was read in this run, so there was nothing to look through for secrets"],
      ["password_fields", "info", "No checkpoint passed in this run, so no screen was read for password fields; add a checkpoint step"],
      ["build_declarations", "info", "The scenario installed no build, so there is no build file to read"],
    ]);
    expect(report.status).toBe("pass");
    expect(readFileSync(report.proofMessagePath, "utf8")).not.toContain("Security");
  });

  it("a secret in a log line the run read is named by kind and line, and no file of the run's folder holds it", async () => {
    const provider = new FakeSecurityProvider();
    provider.logLines = [at(`old line with ${AWS.replace("EXAMPLE", "BEFORE1")}`)];
    provider.afterTap = () => provider.logLines.push(at("Fatal: request failed"), at(`Fatal: retry with key ${AWS}`), at(`Fatal: header was Bearer ${BEARER}`));
    const { t, cwd } = await setup(provider);
    await t.lease({ platform: "android" });
    const report = await runScenario(t, validateScenario({ name: "Leak", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] }), { out: join(cwd, "run") });

    const secrets = report.checks.find((c) => c.id === "log_secrets")!;
    expect(secrets).toMatchObject({
      status: "info",
      summary: `2 secret-shaped texts in the 3 fault-level or crash log lines of dev.tapdance.demo this run read (AWS access key id, bearer token), shown masked. ${NOT_JUDGED}`,
      // Line 1 of the kept file names the log's source, and line 2 is the line from before the run.
      details: ["checks-fault-logs.txt line 4: AWS access key id, AKIA[masked, 16 more characters]", `checks-fault-logs.txt line 5: bearer token, Bearer [masked, ${BEARER.length} characters]`],
      files: [join(report.evidenceDir, "checks-fault-logs.txt")],
    });
    // The fault_logs check read the same lines: it fails the run as before, with the values taken out of its lines.
    expect(report.checks.find((c) => c.id === "fault_logs")).toMatchObject({ status: "fail", details: [at("Fatal: request failed"), at("Fatal: retry with key [masked]"), at("Fatal: header was Bearer [masked]")] });
    const names = await readdir(report.evidenceDir);
    expect(names).toEqual(expect.arrayContaining(["report.json", "report.md", "proof.html", "proof.md", "proof-message.txt", "checks-fault-logs.txt"]));
    for (const name of names) {
      const text = readFileSync(join(report.evidenceDir, name), "latin1");
      expect(text, name).not.toContain(AWS);
      expect(text, name).not.toContain(BEARER);
    }
    // A line the device held before the first step is not the run's, so it is not looked through.
    expect(readFileSync(join(report.evidenceDir, "checks-fault-logs.txt"), "utf8")).toContain(AWS.replace("EXAMPLE", "BEFORE1"));
    expect(readFileSync(report.proofMessagePath, "utf8")).toContain("\nSecurity, not judged: log_secrets\n");
  });

  it("Android: the crash lines of the app's own process are looked through, another process's are not", async () => {
    const provider = new FakeSecurityProvider();
    const crash = (pid: number, text: string) => `12-12 10:00:01.000  ${pid}  ${pid} E AndroidRuntime: ${text}`;
    provider.afterTap = () =>
      provider.crashLines.push(crash(4242, "FATAL EXCEPTION: main"), crash(4242, "Process: dev.tapdance.demo, PID: 4242"), crash(4242, `java.lang.IllegalStateException: refused ${JWT}`), crash(600, `Process: com.other.app, PID: 600 ${AWS}`));
    const { t, cwd } = await setup(provider);
    await t.lease({ platform: "android" });
    const report = await runScenario(t, validateScenario({ name: "Crash", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] }), { out: join(cwd, "run") });
    expect(report.checks.find((c) => c.id === "log_secrets")).toMatchObject({
      summary: expect.stringContaining("1 secret-shaped text in the 3 fault-level or crash log lines of dev.tapdance.demo this run read (JSON Web Token)"),
      details: [`checks-crashes.txt line 4: JSON Web Token, eyJ[masked, ${JWT.length - 3} more characters]`],
    });
    expect(report.checks.find((c) => c.id === "crashes")!.details).toContain(crash(4242, "java.lang.IllegalStateException: refused [masked]"));
    for (const name of await readdir(report.evidenceDir)) expect(readFileSync(join(report.evidenceDir, name), "latin1"), name).not.toContain(JWT);
  });

  it("a private key in the lines the run read: its body is in no file of the run's folder, and the report names it by its header", async () => {
    const provider = new FakeSecurityProvider();
    provider.afterTap = () => provider.logLines.push(at("Fatal: could not sign"), at(KEY_HEADER), at(KEY_BODY[0]!), at(KEY_BODY[1]!), at(KEY_END));
    const { t, cwd } = await setup(provider);
    await t.lease({ platform: "android" });
    const report = await runScenario(t, validateScenario({ name: "Key", app: { id: "dev.tapdance.demo" }, steps: [{ tap: { text: "Sign in" } }] }), { out: join(cwd, "run") });
    // Line 1 of the kept file names the log's source.
    expect(report.checks.find((c) => c.id === "log_secrets")).toMatchObject({ status: "info", details: [`checks-fault-logs.txt line 3: private key, ${KEY_HEADER} [key body masked]`] });
    // The report's own redaction leaves the masked lines readable: the header and the END line stay, the body is gone.
    expect(report.checks.find((c) => c.id === "fault_logs")!.details).toEqual([at("Fatal: could not sign"), at(KEY_HEADER), at("[masked]"), at("[masked]"), at(KEY_END)]);
    for (const name of await readdir(report.evidenceDir)) {
      const text = readFileSync(join(report.evidenceDir, name), "latin1");
      for (const body of KEY_BODY) expect(text, name).not.toContain(body);
    }
  });

  it("a security check that throws says so and is still info", async () => {
    const { t, cwd } = await setup(new FakeSecurityProvider());
    await t.lease({ platform: "android" });
    // Not a path: reading it throws, where every other failure of these checks is a sentence of its own.
    const checks = await runChecks(t, { platform: "android", before: {}, audits: [], dir: cwd, build: 5 as never });
    expect(checks.map((c) => c.id)).toEqual(["crashes", "fault_logs", "accessibility", "frames", "log_secrets", "password_fields", "build_declarations"]);
    const thrown = checks[6]!;
    expect(thrown.status).toBe("info");
    expect(thrown.summary).toMatch(/^The check could not run: /);
    expect(typeof thrown.durationMs).toBe("number");
    for (const c of checks.slice(4)) expect([c.status, typeof c.durationMs], c.id).toEqual(["info", "number"]);
  });
});
