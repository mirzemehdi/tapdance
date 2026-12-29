import { readFileSync, readdirSync } from "node:fs";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEVICE_SETTINGS, DEVICE_SETTING_READS, type ElementTarget, TapdanceError, parseTarget } from "@tapdance/core";
import {
  SimlockHttp,
  fromAgentDeviceError,
  isPrivateHost,
  parseExecStream,
  readLocalProfile,
  remoteConnection,
  toAgentDeviceTarget,
  toUiElement,
  validateAppPath,
} from "./index.js";
import { BACKEND_SYNTAX, CODE_MAP, readerHint } from "./agent-device-errors.js";
import { WORKER_OFFLINE_HINT } from "./http.js";
import { RAW_INPUT_APPS, SimlockProvider, type SimlockProviderOptions, actionResult, appInFront, bundleIdOf, minimumOsVersionOf, describeBadHealth, editableFocus, focusedPackage, frontApp, iosAppPredicate, matchesTarget, parseSimctlApps, summarizeDiff, switchKnobPoint, toLogResult, triesNote, withoutFillTargetDoubt } from "./provider.js";

describe("exec stream", () => {
  it("collects stdout, stderr and the exit code", () => {
    const body = 'event: output\ndata: {"stream":"stdout","chunk":"a\\n"}\n\nevent: output\ndata: {"stream":"stderr","chunk":"warn"}\n\nevent: exit\ndata: {"exitCode":3}\n\n';
    expect(parseExecStream(body)).toEqual({ exitCode: 3, stdout: "a\n", stderr: "warn" });
  });

  it("turns an error event into a TapdanceError", () => {
    expect(() => parseExecStream('event: error\ndata: {"code":"EXEC_TIMEOUT","message":"slow"}\n\n')).toThrow(/EXEC_TIMEOUT/);
  });

  it("reads Simlock 0.5's nested error event", () => {
    const timeout = (() => {
      try {
        parseExecStream('event: error\ndata: {"error":{"code":"EXEC_TIMEOUT","message":"adb ran past 120 s"}}\n\n');
      } catch (e) {
        return e as TapdanceError;
      }
    })();
    expect(timeout).toMatchObject({ code: "TIMEOUT", message: "EXEC_TIMEOUT: adb ran past 120 s" });
    expect(() => parseExecStream('event: error\ndata: {"error":{"code":"WORKER_UNREACHABLE","message":"gone"}}\n\n')).toThrow(
      expect.objectContaining({ code: "WORKER_OFFLINE", hint: WORKER_OFFLINE_HINT }),
    );
  });

  it("refuses a stream with no exit", () => {
    expect(() => parseExecStream("event: output\ndata: {}\n\n")).toThrow(/without an exit/);
  });
});

describe("connections", () => {
  it("knows private hosts", () => {
    for (const h of ["127.0.0.1", "localhost", "10.1.2.3", "192.168.0.4", "172.20.0.1", "100.101.102.103", "mac.tail1234.ts.net", "::1"]) expect(isPrivateHost(h)).toBe(true);
    for (const h of ["8.8.8.8", "gateway.example.com", "172.32.0.1", "100.128.0.1"]) expect(isPrivateHost(h)).toBe(false);
  });

  // The real agent-device client, as the provider makes it. Nothing is sent: each call asks for the socket
  // transport, which agent-device refuses for a remote URL, after its check of the URL itself.
  it("lets agent-device send the token over plain http to a private host, and to no public one", async () => {
    const outcome = (baseUrl: string) => {
      const provider = new SimlockProvider({ kind: "remote", baseUrl, token: "t", tenant: "x", runId: "r", clientId: "c" } as never);
      const client = (provider as unknown as { client(data: unknown): { sessions: { list(options: unknown): Promise<unknown> } } }).client({ agentDeviceSession: "td-x", tenant: "x", runId: "r", clientId: "c" });
      return client.sessions.list({ daemonTransport: "socket" }).then(
        () => "sent",
        (error: { details?: { reason?: string }; message: string }) => error.details?.reason ?? error.message,
      );
    };
    const pastTheUrlCheck = "Remote daemon base URL only supports HTTP transport. Remove --daemon-transport socket.";
    for (const url of ["http://mac.tail1234.ts.net:4700", "http://100.101.102.103:4700", "http://192.168.0.4:4700", "https://gateway.example.com"]) expect(await outcome(url), url).toBe(pastTheUrlCheck);
    for (const url of ["http://gateway.example.com", "http://8.8.8.8:4700"]) expect(await outcome(url), url).toBe("insecure_credential_transport");
  });

  it("refuses to send a token over plain http to a public host", () => {
    expect(() => remoteConnection({ endpoint: "http://gw.example.com", token: "t", sessionId: "s" })).toThrow(/plain HTTP/);
    expect(remoteConnection({ endpoint: "http://100.64.0.2:4700", token: "t", sessionId: "s" }).baseUrl).toBe("http://100.64.0.2:4700");
    expect(remoteConnection({ endpoint: "https://gw.example.com/v1/agent-device/", token: "t", sessionId: "s" }).baseUrl).toBe("https://gw.example.com");
  });

  it("needs a token for a remote endpoint", () => {
    expect(() => remoteConnection({ endpoint: "https://gw.example.com", token: undefined, sessionId: "s" })).toThrow(TapdanceError);
  });

  it("gives each session its own stable agent-device client id", () => {
    const a = remoteConnection({ endpoint: "https://gw.example.com", token: "t", sessionId: "s1" });
    const b = remoteConnection({ endpoint: "https://gw.example.com", token: "t", sessionId: "s2" });
    expect(a.clientId).toMatch(/^[0-9a-f]{16}$/);
    expect(a.clientId).not.toBe(b.clientId);
  });

  it("reads Simlock's local agent-device profile", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-profile-"));
    const file = join(dir, "agent-device-profile.json");
    await writeFile(file, JSON.stringify({ daemonBaseUrl: "http://127.0.0.1:4701/v1/agent-device", daemonAuthToken: "slk_x", tenant: "local", runId: "simlock-local", clientId: "a51a51a51a51a51a" }));
    const c = await readLocalProfile(file);
    expect(c).toMatchObject({ kind: "local", baseUrl: "http://127.0.0.1:4701", tenant: "local", runId: "simlock-local" });
    await expect(readLocalProfile(join(dir, "missing.json"))).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", hint: expect.stringMatching(/tapdance worker start/) });
  });
});

describe("targets and elements", () => {
  it("builds agent-device selectors with escaping", () => {
    expect(toAgentDeviceTarget({ kind: "text", text: 'Say "hi"' })).toEqual({ selector: 'label="Say \\"hi\\"" || text="Say \\"hi\\"" || value="Say \\"hi\\""' });
    expect(toAgentDeviceTarget({ kind: "ref", ref: "e7" })).toEqual({ ref: "@e7" });
    expect(toAgentDeviceTarget({ kind: "id", id: "login" })).toEqual({ selector: 'id="login"' });
    expect(toAgentDeviceTarget({ kind: "point", x: 10.4, y: 20.6 })).toEqual({ x: 10, y: 21 });
  });

  it("maps snapshot nodes to compact elements", () => {
    const el = toUiElement({ ref: "e3", type: "SearchField", kind: "search", label: "Search", value: "Search", placeholder: "Search", rect: { x: 16, y: 150.6, width: 361, height: 36 }, depth: 2, editable: true, enabled: true });
    expect(el).toEqual({ ref: "@e3", role: "search", label: "Search", editable: true, rect: { x: 16, y: 151, width: 361, height: 36 }, depth: 2 });
  });

  it("keeps whether a text field is marked as a password field, only where the snapshot says so", () => {
    expect(toUiElement({ ref: "e4", type: "SecureTextField", kind: "text-field", label: "Password", password: true }).secure).toBe(true);
    expect(toUiElement({ ref: "e5", type: "TextField", kind: "text-field", label: "Password", password: false }).secure).toBe(false);
    expect(toUiElement({ ref: "e6", type: "TextField", kind: "text-field", label: "Password" })).not.toHaveProperty("secure");
  });

  it("an element that is no text field does not gain the key: Android's snapshot has the flag on every node", () => {
    // Seen on an Android emulator (2026-12-27): texts, images, groups and buttons all carried password: false.
    for (const node of [
      { ref: "e1", type: "android.widget.Button", kind: "button", label: "Sign in", password: false },
      { ref: "e2", type: "android.widget.TextView", label: "Password", password: false },
      { ref: "e3", type: "android.widget.ImageView", password: false },
      { ref: "e4", type: "android.view.ViewGroup", editable: false, password: false },
    ]) {
      expect(toUiElement(node), node.type).not.toHaveProperty("secure");
    }
    expect(toUiElement({ ref: "e5", type: "android.widget.EditText", label: "Password", password: false }).secure).toBe(false);
    expect(toUiElement({ ref: "e6", type: "android.view.View", editable: true, label: "Password", password: false }).secure).toBe(false);
    expect(toUiElement({ ref: "e7", type: "android.widget.EditText", password: true }).secure).toBe(true);
  });

  it("summarizes settle diffs with additions first and a cap", () => {
    const diff = [{ kind: "removed", text: "@e1 [cell] \"A\"" }, { kind: "added", text: "@e2 [text-field] \"Email\"" }];
    expect(summarizeDiff(diff)).toEqual(['+ @e2 [text-field] "Email"', '- @e1 [cell] "A"']);
    const big = Array.from({ length: 50 }, (_, i) => ({ kind: "added", text: `@e${i}` }));
    expect(summarizeDiff(big)).toHaveLength(31);
  });
});

describe("action results", () => {
  it("says when the action replaced the screen", () => {
    const r = actionResult({ settle: { settled: true, surfaceChange: { from: "com.example.app", to: "com.apple.SafariViewService", disclosure: "A web sheet opened." } } }, "Tapped");
    expect(r).toMatchObject({ ok: true, message: "Tapped", screenChanged: true, hint: expect.stringMatching(/inspect_screen/) });
    expect(r.changes).toBeUndefined();
    expect(r.warning).toContain("A web sheet opened.");
  });

  it("reports how a target was resolved, with alternatives", () => {
    expect(actionResult({ resolution: { source: "ref", phase: "pre-action", kind: "label-fallback" } }, "Tapped")).toMatchObject({ resolvedBy: "label-fallback", warning: expect.stringMatching(/stale/) });
    const r = actionResult(
      { resolution: { source: "runtime", phase: "pre-action", kind: "disambiguated", matchCount: 3, alternatives: [{ diagnosticRef: "d1", label: "Next" }, { diagnosticRef: "d2", role: "button" }] } },
      "Tapped",
    );
    expect(r).toMatchObject({ resolvedBy: "disambiguated", alternatives: ["Next", "button"] });
    expect(actionResult({ resolution: { source: "ref", phase: "pre-action", kind: "exact" } }, "Tapped").resolvedBy).toBeUndefined();
  });

  it("keeps the diff, passes warnings and hints through, and lists what is still on screen", () => {
    const r = actionResult(
      {
        warning: "Keyboard covers the field",
        hint: "Dismiss the keyboard",
        settle: { diff: { lines: [{ kind: "removed", text: "@e4 [alert] \"Saved\"" }] }, tail: [{ ref: "e9", role: "button", label: "Done" }, { ref: "e10", role: "cell" }] },
      },
      "Tapped",
    );
    expect(r.changes).toEqual(['- @e4 [alert] "Saved"']);
    expect(r.stillOnScreen).toEqual(['@e9 [button] "Done"', "@e10 [cell]"]);
    expect(r.warning).toContain("Keyboard covers the field");
    expect(r.hint).toBe("Dismiss the keyboard");
  });

  it("pins the refs of new and still-on-screen elements to the settled snapshot, as inspect prints them", () => {
    const r = actionResult(
      {
        settle: {
          refsGeneration: 4,
          diff: { lines: [{ kind: "removed", text: "@e4 [alert] \"Saved\"" }, { kind: "added", text: "@e7 [button] \"Next\"", ref: "e7" }] },
          tail: [{ ref: "e9", role: "button", label: "Done" }, { ref: "e10", role: "cell" }],
        },
      },
      "Tapped",
    );
    // The removed line names an element of the replaced screen: its ref stays as agent-device wrote it.
    expect(r.changes).toEqual(['+ @e7-s4 [button] "Next"', '- @e4 [alert] "Saved"']);
    expect(r.stillOnScreen).toEqual(['@e9-s4 [button] "Done"', "@e10-s4 [cell]"]);
  });

  it("flags a fill that could not be confirmed", () => {
    const r = actionResult({ text: "a@b.co", verification: "unconfirmed", requested: "a@b.co", before: "", after: "ab.co", target: {} }, "Filled");
    expect(r).toMatchObject({ typed: "unconfirmed", fieldNow: "ab.co", warning: expect.stringMatching(/ab\.co/) });
    expect(actionResult({ text: "x" }, "Filled").typed).toBeUndefined();
  });
});

describe("installed app ids", () => {
  it("reads the bundle id from a simulator app's XML Info.plist", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-plist-"));
    const app = join(dir, "Demo.app");
    await mkdir(app);
    await writeFile(
      join(app, "Info.plist"),
      '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>CFBundleName</key><string>Demo</string>\n<key>CFBundleIdentifier</key>\n\t<string>com.example.Demo</string>\n</dict></plist>\n',
    );
    expect(await bundleIdOf(app)).toBe("com.example.Demo");
    expect(await bundleIdOf(join(dir, "Missing.app"))).toBeUndefined();
  });

  it("reads the lowest iOS version a simulator app runs on from its XML Info.plist", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-plist-"));
    const app = join(dir, "Demo.app");
    await mkdir(app);
    const plist = (more: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>CFBundleIdentifier</key><string>com.example.Demo</string>\n${more}</dict></plist>\n`;
    await writeFile(join(app, "Info.plist"), plist("<key>MinimumOSVersion</key>\n\t<string>17.0</string>\n"));
    expect(await minimumOsVersionOf(app)).toBe("17.0");
    expect(await bundleIdOf(app)).toBe("com.example.Demo");
    // No such key, a value that is no version, no app: not known.
    await writeFile(join(app, "Info.plist"), plist(""));
    expect(await minimumOsVersionOf(app)).toBeUndefined();
    await writeFile(join(app, "Info.plist"), plist("<key>MinimumOSVersion</key><string>latest</string>"));
    expect(await minimumOsVersionOf(app)).toBeUndefined();
    expect(await minimumOsVersionOf(join(dir, "Missing.app"))).toBeUndefined();
  });

  it("falls back to the plist when the backend returns no id (MOCKED agent-device client)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-install-"));
    const app = join(dir, "Demo.app");
    await mkdir(app);
    await writeFile(join(app, "Info.plist"), "<plist><dict><key>CFBundleIdentifier</key><string>com.example.Demo</string></dict></plist>");
    const { SimlockProvider } = await import("./provider.js");
    const provider = new SimlockProvider({ kind: "local", baseUrl: "http://127.0.0.1:1", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    // MOCKED: the agent-device client is replaced by a stub whose install answers without any id.
    (provider as unknown as { clients: Map<string, unknown> }).clients.set("td-x", { apps: { install: async () => ({ app: app, appPath: app, platform: "ios", identifiers: {} }) } });
    const handle = {
      provider: "simlock",
      leaseId: "l1",
      sessionId: "s",
      platform: "ios" as const,
      model: "iPhone 16",
      osVersion: "18.5",
      physical: false,
      deviceId: "6F1D2A8C-3B4E-4F7A-9C2D-8E5B1A7F3C90",
      location: { kind: "local" as const, endpoint: "http://127.0.0.1:1" },
      ttlMs: 60_000,
      createdAt: new Date().toISOString(),
      expiresAt: new Date().toISOString(),
      providerData: { baseUrl: "http://127.0.0.1:1", agentDeviceSession: "td-x", deviceKey: "ios:local:x", tenant: "local", runId: "r", clientId: "c" },
    };
    expect(await provider.installApp(handle, app)).toMatchObject({ appId: "com.example.Demo", platform: "ios" });
    // MOCKED: a snapshot with a ref generation; refs come back pinned to it.
    (provider as unknown as { clients: Map<string, unknown> }).clients.set("td-x", {
      capture: { snapshot: async () => ({ nodes: [{ ref: "e7", type: "Button", label: "Next" }], refsGeneration: 4, warnings: ["sparse tree"] }) },
    });
    const screen = await provider.inspect(handle);
    expect(screen.elements[0]?.ref).toBe("@e7-s4");
    expect(screen.warnings).toEqual(["sparse tree"]);
    // The ref as inspect printed it, and the same ref with its suffix written the earlier way.
    expect(toAgentDeviceTarget(parseTarget({ ref: screen.elements[0]!.ref }))).toEqual({ ref: "@e7-s4" });
    expect(toAgentDeviceTarget(parseTarget({ ref: "@e7~s4" }))).toEqual({ ref: "@e7-s4" });
    // A target built by hand, not through parseTarget, with the earlier suffix.
    expect(toAgentDeviceTarget({ kind: "ref", ref: "@e7~s4" })).toEqual({ ref: "@e7-s4" });
  });
});

describe("app paths", () => {
  it("accepts an apk for android and refuses the wrong kind", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-app-"));
    await writeFile(join(dir, "app-debug.apk"), "x");
    await writeFile(join(dir, "app.aab"), "x");
    await writeFile(join(dir, "App.ipa"), "x");
    await mkdir(join(dir, "App.app"));
    expect(validateAppPath(join(dir, "app-debug.apk"), "android", false)).toBe(join(dir, "app-debug.apk"));
    expect(() => validateAppPath(join(dir, "app.aab"), "android", false)).toThrow(/bundles/);
    expect(() => validateAppPath(join(dir, "nope.apk"), "android", false)).toThrow(/No file/);
    expect(() => validateAppPath(join(dir, "App.ipa"), "ios", false)).toThrow(/simulator \.app/);
    expect(validateAppPath(join(dir, "App.app"), "ios", false)).toBe(join(dir, "App.app"));
    expect(() => validateAppPath(join(dir, "app-debug.apk"), "ios", false)).toThrow(/not an iOS/);
  });
});

describe("error mapping", () => {
  it("recognises lease loss, auth and reachability", () => {
    expect(fromAgentDeviceError({ code: "UNAUTHORIZED", message: "Lease is not active" }, "x").code).toBe("LEASE_LOST");
    expect(fromAgentDeviceError({ message: "lease ended by simlock; run disconnect, then open" }, "x").code).toBe("LEASE_LOST");
    expect(fromAgentDeviceError({ message: "fetch failed: ECONNREFUSED" }, "x").code).toBe("PROVIDER_UNREACHABLE");
    const stale = fromAgentDeviceError(
      {
        message: 'android device emulator-5588 is owned by session "tok_x:td-y" in workspace "/".',
        details: { hint: "The recorded owner can no longer release this device; settle its resources and release the claim with: agent-device device release --platform android --serial emulator-5588 --stale" },
      },
      "open device session",
    );
    expect(stale.code).toBe("DEVICE_UNAVAILABLE");
    expect(stale.retryable).toBe(true);
    expect(stale.hint).toContain("tapdance worker cleanup");
    expect(stale.hint).not.toContain("agent-device device release");
    expect(stale.details?.["reason"]).toBe("STALE_DEVICE_CLAIM");
    // A live owner is a real conflict, not a stale claim.
    expect(fromAgentDeviceError({ code: "DEVICE_IN_USE", message: 'android device emulator-5588 is owned by session "a" in workspace "/".' }, "x").details?.["reason"]).toBeUndefined();
    expect(fromAgentDeviceError({ code: "TEXT_INPUT_NOT_FOCUSED", message: "No focused text input" }, "x").code).toBe("ELEMENT_NOT_FOUND");
    expect(fromAgentDeviceError({ message: "refused: lease abc is not one of yours on this gateway" }, "x").code).toBe("FORBIDDEN");
  });

  it.each(Object.entries(CODE_MAP))("maps backend code %s to %s", (backendCode, expected) => {
    const mapped = fromAgentDeviceError({ code: backendCode, message: "something went wrong" }, "x");
    expect(mapped.code).toBe(expected);
    expect(mapped.details).toMatchObject({ backendCode });
  });

  it("treats a worker the gateway lost as offline, not as a missing capability", () => {
    const mapped = fromAgentDeviceError(
      {
        code: "COMMAND_FAILED",
        message: "agent-device is not available on this simlock: the worker holding this device is not connected to the gateway; try again",
        details: { reason: "WORKER_UNREACHABLE" },
      },
      "tap",
    );
    expect(mapped.code).toBe("WORKER_OFFLINE");
    expect(mapped.retryable).toBe(true);
    expect(mapped.hint).toMatch(/do not release the device/);
    expect(fromAgentDeviceError({ code: "COMMAND_FAILED", message: "x", details: { reason: "WORKER_UNREACHABLE" } }, "x").code).toBe("WORKER_OFFLINE");
    expect(fromAgentDeviceError({ code: "COMMAND_FAILED", message: "agent-device is not available on this simlock: disabled" }, "x").code).toBe("PROVIDER_UNAVAILABLE");
  });

  it("tells a bad token, a foreign lease and a lost lease apart", () => {
    expect(fromAgentDeviceError({ code: "UNAUTHORIZED", message: "Invalid proxy token" }, "x").code).toBe("AUTH_FAILED");
    expect(fromAgentDeviceError({ code: "UNAUTHORIZED", message: "lease ended by simlock; run disconnect, then open", details: { reason: "LEASE_ENDED_BY_HOST" } }, "x").code).toBe("LEASE_LOST");
    expect(fromAgentDeviceError({ code: "UNAUTHORIZED", message: "nope", details: { reason: "LEASE_ENDED_BY_HOST" } }, "x").code).toBe("LEASE_LOST");
    expect(fromAgentDeviceError({ code: "UNAUTHORIZED", message: "nope", details: { reason: "LEASE_NOT_FOUND" } }, "x").code).toBe("LEASE_LOST");
    expect(fromAgentDeviceError({ code: "UNAUTHORIZED", message: "nope", details: { reason: "LEASE_SCOPE_MISMATCH" } }, "x").code).toBe("FORBIDDEN");
    expect(fromAgentDeviceError({ code: "UNAUTHORIZED", message: "lease is outside this tenant" }, "x").code).toBe("FORBIDDEN");
    expect(fromAgentDeviceError({ code: "UNAUTHORIZED", message: "who are you" }, "x").code).toBe("AUTH_FAILED");
  });

  it("classifies Simlock's allocate refusals", () => {
    const busy = fromAgentDeviceError({ code: "INVALID_ARGS", message: "refused by simlock: no capacity for android" }, "lease");
    expect(busy.code).toBe("NO_CAPACITY");
    expect(busy.retryable).toBe(true);
    expect(busy.hint).toMatch(/list_devices/);
    expect(fromAgentDeviceError({ code: "INVALID_ARGS", message: "refused by simlock: No worker in the fleet can currently serve this request" }, "lease").code).toBe("NO_CAPACITY");
    const unknown = fromAgentDeviceError({ code: "INVALID_ARGS", message: "refused by simlock: unknown model \"Pixel 99\"" }, "lease");
    expect(unknown).toMatchObject({ code: "DEVICE_UNAVAILABLE", hint: expect.stringMatching(/list_devices/) });
    expect(fromAgentDeviceError({ code: "INVALID_ARGS", message: "refused by simlock: image tags are Android only" }, "lease").code).toBe("USAGE");
    // An emulator that exits before it boots says why in the lines after the first (seen on a runner with a small disk).
    const died = fromAgentDeviceError(
      {
        code: "INVALID_ARGS",
        message:
          "refused by simlock: The emulator for simlock exited (code 1) before it booted:\nINFO         | Checking system compatibility:\nUSER_WARNING | AVD 'simlock' will run more smoothly with 4 CPU cores (currently using 2).\nFATAL        | Not enough space to create userdata partition. Available: 4763.76 MB at /home/runner/.simlock/devices/android/sources/seed_1/simlock.avd, need 7372.80 MB.\n",
      },
      "lease",
    );
    expect(died.message).toBe(
      "lease failed: refused by simlock: The emulator for simlock exited (code 1) before it booted: Not enough space to create userdata partition. Available: 4763.76 MB at /home/runner/.simlock/devices/android/sources/seed_1/simlock.avd, need 7372.80 MB.",
    );
    expect(died.hint).toMatch(/free disk/i);
    // With no line that names an error, the last line is the best there is.
    expect(fromAgentDeviceError({ code: "INVALID_ARGS", message: "refused by simlock: The emulator for simlock exited (code 1) before it booted:\nINFO         | Checking system compatibility:\n" }, "lease").message).toBe(
      "lease failed: refused by simlock: The emulator for simlock exited (code 1) before it booted: Checking system compatibility:",
    );
    // agent-device's daemon timing out (a cold lease's first command on an 8 GB Mac) can be retried.
    const slow = fromAgentDeviceError({ code: "COMMAND_FAILED", message: "Daemon request timed out" }, "press home");
    expect(slow.code).toBe("PROVIDER_UNREACHABLE");
    expect(slow.retryable).toBe(true);
    // #137: the XCUITest runner still starting is retryable too; a read is retried by the SDK, an
    // action goes back to the agent with "read the screen first".
    const runner = fromAgentDeviceError({ code: "COMMAND_FAILED", message: "Runner command deadline exceeded" }, "press home");
    expect(runner).toMatchObject({ code: "PROVIDER_UNREACHABLE", retryable: true, hint: expect.stringContaining("read the screen") });
    expect(runner.details?.["reason"]).toBeUndefined();
    expect(fromAgentDeviceError({ code: "COMMAND_FAILED", message: "Runner command deadline exceeded" }, "inspect").details?.["reason"]).toBe("DAEMON_UNAVAILABLE");
    // Simlock's INTERNAL (simctl timed out on an overloaded 8 GB Mac) is the host's fault, not the request's.
    const internal = fromAgentDeviceError({ code: "INVALID_ARGS", message: "refused by simlock: Internal error" }, "lease");
    expect(internal.code).toBe("PROVIDER_UNAVAILABLE");
    expect(internal.retryable).toBe(true);
    expect(internal.hint).toContain("host warm ios=0");
  });

  it("keeps an app that is not installed apart from a missing element", () => {
    const mapped = fromAgentDeviceError({ code: "APP_NOT_INSTALLED", message: "Application com.x not found" }, "launch com.x");
    expect(mapped.code).not.toBe("ELEMENT_NOT_FOUND");
    expect(mapped.code).toBe("APP_NOT_INSTALLED");
    expect(mapped.hint).toMatch(/install_app/);
  });

  it("marks a busy device retryable and a stale ref as needing a fresh inspect", () => {
    expect(fromAgentDeviceError({ code: "DEVICE_IN_USE", message: "busy" }, "x")).toMatchObject({ code: "DEVICE_UNAVAILABLE", retryable: true });
    const stale = fromAgentDeviceError({ code: "COMMAND_FAILED", message: "Ref @e7 was minted from a superseded snapshot generation", details: { reason: "ref_generation_mismatch" } }, "tap @e7-s3");
    expect(stale).toMatchObject({ code: "ELEMENT_NOT_FOUND", hint: expect.stringMatching(/inspect again/) });
    expect(fromAgentDeviceError({ code: "ref_generation_mismatch", message: "stale" }, "x").code).toBe("ELEMENT_NOT_FOUND");
    // A ref without its suffix, after a tap that listed changes. agent-device's own fix names the element
    // that has that number now, which is another element: it is not passed on.
    const bare = fromAgentDeviceError(
      {
        code: "COMMAND_FAILED",
        message: "Ref @e5 needs a complete snapshot — the current frame only authorizes its emitted refs",
        details: { reason: "plain_ref_requires_complete_frame", hint: "Retry with the exact emitted ref @e5-s177691." },
      },
      "tap @e5",
    );
    expect(bare).toMatchObject({ code: "ELEMENT_NOT_FOUND", hint: stale.hint });
    expect(bare.hint).not.toContain("Retry with");
  });

  it("keeps the backend's hint next to Tapdance's own", () => {
    const mapped = fromAgentDeviceError({ code: "ELEMENT_NOT_FOUND", message: "no element", details: { hint: "Try scrolling first." } }, "tap");
    expect(mapped.hint).toContain("inspect_screen");
    expect(mapped.hint).toContain("Try scrolling first.");
    expect(fromAgentDeviceError({ code: "ELEMENT_NOT_FOUND", message: "no element", details: { hint: "run --help for usage" } }, "tap").hint).not.toMatch(/--help/);
  });

  it("lists a few candidates for an ambiguous selector", () => {
    const candidates = Array.from({ length: 8 }, (_, i) => `@e${i} [button] "Next ${i}"`);
    const mapped = fromAgentDeviceError({ code: "AMBIGUOUS_MATCH", message: "find matched 8 elements", details: { matches: 8, candidates } }, "tap");
    expect(mapped.details?.["candidates"]).toEqual(candidates.slice(0, 5));
    const fromObjects = fromAgentDeviceError({ code: "AMBIGUOUS_MATCH", message: "x", details: { matches: [{ ref: "e1", node: { label: "OK" } }, { label: "Cancel" }] } }, "tap");
    expect(fromObjects.details?.["candidates"]).toEqual(["OK", "Cancel"]);
  });
});

describe("Simlock HTTP client", () => {
  const fake = (routes: Record<string, () => Response>): typeof fetch =>
    (async (input: string | URL | Request) => {
      const path = new URL(String(input)).pathname;
      const route = routes[path];
      return route ? route() : new Response("{}", { status: 404 });
    }) as typeof fetch;

  it("returns undefined for an ended lease and maps error codes", async () => {
    const http = new SimlockHttp("http://x", "t", fake({
      "/v1/leases/gone": () => new Response(JSON.stringify({ error: { code: "UNKNOWN_LEASE", message: "gone" } }), { status: 404 }),
      "/v1/status": () => new Response(JSON.stringify({ error: { code: "UNAUTHENTICATED", message: "no" } }), { status: 401 }),
      "/v1/workers": () => new Response(JSON.stringify({ error: { code: "FORBIDDEN", message: "admin only" } }), { status: 403 }),
    }));
    expect(await http.lease("gone")).toBeUndefined();
    await expect(http.status()).rejects.toMatchObject({ code: "AUTH_FAILED" });
    await expect(http.workers("t")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("reads a JSON answer on the file route as an endpoint that carries no files (mocked transport)", async () => {
    const http = new SimlockHttp("http://x", "t", fake({
      "/v1/leases/l1/files": () => new Response(JSON.stringify({ files: [] }), { status: 200, headers: { "content-type": "application/json" } }),
      "/v1/leases/l2/files": () => new Response("abc", { status: 200, headers: { "content-type": "application/octet-stream" } }),
    }));
    await expect(http.getFile("l1", { app: "x" })).rejects.toMatchObject({ code: "NOT_SUPPORTED", message: "This endpoint cannot carry files to an iOS simulator" });
    expect((await http.getFile("l2", { app: "x" })).toString()).toBe("abc");
  });

  it("gives an offline worker and a refused pass-through actionable hints", async () => {
    const http = new SimlockHttp("http://x", "t", fake({
      "/v1/leases/l1": () => new Response(JSON.stringify({ error: { code: "WORKER_UNREACHABLE", message: "worker offline" } }), { status: 503 }),
      "/v1/status": () => new Response(JSON.stringify({ error: { code: "PASSTHROUGH_REFUSED", message: "no" } }), { status: 422 }),
      "/v1/catalog": () => new Response(JSON.stringify({ error: { code: "UNKNOWN_PASSTHROUGH_TOOL", message: "xcodebuild" } }), { status: 422 }),
    }));
    const offline = await http.lease("l1").catch((e: unknown) => e as TapdanceError);
    expect(offline).toMatchObject({ code: "WORKER_OFFLINE", retryable: true });
    expect((offline as TapdanceError).hint).toBe(fromAgentDeviceError({ code: "COMMAND_FAILED", message: "x", details: { reason: "WORKER_UNREACHABLE" } }, "x").hint);
    await expect(http.status()).rejects.toMatchObject({ code: "FORBIDDEN", hint: expect.stringMatching(/accept-gateway-exec/) });
    await expect(http.catalog()).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
  });

  it("reads Simlock 0.4's string runtimes and drops models no image can boot", async () => {
    const { SimlockProvider } = await import("./provider.js");
    const catalog = {
      platforms: [
        { platform: "android", models: ["Pixel 8", "Pixel 9"], runtimes: ["31", "34"], defaultRuntime: "34", modelRuntimes: { "Pixel 8": ["34"], "Pixel 9": [] } },
      ],
    };
    const provider = new SimlockProvider(
      { kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" },
      {},
      fake({
        "/v1/catalog": () => new Response(JSON.stringify(catalog)),
        "/v1/status": () => new Response(JSON.stringify({ leases: [], devices: [], queue: [] })),
      }),
    );
    const inventory = await provider.inventory();
    expect(inventory.catalog[0]).toMatchObject({ platform: "android", models: ["Pixel 8"], osVersions: ["31", "34"], defaultOsVersion: "34" });
    // The OS versions each kept model can boot, as the host said them.
    expect(inventory.catalog[0]!.modelOsVersions).toEqual({ "Pixel 8": ["34"] });
  });

  it("reports an unreachable endpoint with a fix", async () => {
    const http = new SimlockHttp("http://127.0.0.1:1", "t", (async () => {
      throw new TypeError("fetch failed", { cause: new Error("connect ECONNREFUSED") });
    }) as typeof fetch);
    await expect(http.identity()).rejects.toMatchObject({ code: "PROVIDER_UNREACHABLE" });
  });

  it("treats Simlock's transport 503s as a brief outage to retry (mocked transport)", async () => {
    for (const code of ["DAEMON_STOPPING", "DAEMON_CONNECTION_LOST", "RELAY_TARGET_MISSING"]) {
      const http = new SimlockHttp("http://x", "t", fake({ "/v1/status": () => new Response(JSON.stringify({ error: { code, message: "down" } }), { status: 503 }) }));
      const error = await http.status().catch((e: unknown) => e as TapdanceError);
      expect(error, code).toMatchObject({ code: "PROVIDER_UNREACHABLE", retryable: true, hint: expect.stringMatching(/Retry in a few seconds/) });
    }
  });

  it("makes an error with Retry-After retryable whatever its code (mocked transport)", async () => {
    const http = new SimlockHttp("http://x", "t", fake({
      "/v1/status": () => new Response(JSON.stringify({ error: { code: "CAPABILITY_MISSING", message: "later" } }), { status: 503, headers: { "retry-after": "5" } }),
    }));
    await expect(http.status()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE", retryable: true, retryAfterMs: 5000 });
  });

  /** A body that sends `first`, then fails with `error` (a time limit hit while the body streams in). */
  const breaking = (first: string, error: unknown, init: ResponseInit = {}): Response =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(first));
        },
        pull(controller) {
          controller.error(error);
        },
      }),
      init,
    );

  it("reports a time limit hit while reading a body as TIMEOUT (mocked transport)", async () => {
    const timeout = () => new DOMException("x", "TimeoutError");
    const http = new SimlockHttp("http://x", "t", fake({
      "/v1/leases/l1/exec": () => breaking("event: output\ndata: {}\n\n", timeout()),
      "/v1/leases/l1/build": () => breaking('{"log":"cloning"}\n', timeout()),
      "/v1/leases/l1/files": () => breaking("abc", timeout()),
      "/v1/leases/l1/crashes/latest": () => breaking("Incident", timeout()),
    }));
    await expect(http.exec("l1", "adb", ["shell", "true"], 5_000)).rejects.toMatchObject({ code: "TIMEOUT", retryable: true, message: "The command did not finish within 5 s" });
    const lines: string[] = [];
    await expect(http.build("l1", {}, (l) => lines.push(l), 60_000)).rejects.toMatchObject({ code: "TIMEOUT", message: "The build did not finish within 60 s" });
    expect(lines).toEqual(["cloning"]);
    await expect(http.getFile("l1", { app: "x" })).rejects.toMatchObject({ code: "TIMEOUT" });
    await expect(http.crash("l1", "latest")).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("reports a dropped connection while reading a body as PROVIDER_UNREACHABLE (mocked transport)", async () => {
    const http = new SimlockHttp("http://x", "t", fake({ "/v1/leases/l1/exec": () => breaking("event: output\ndata: {}\n\n", new TypeError("terminated")) }));
    await expect(http.exec("l1", "adb", ["shell", "true"])).rejects.toMatchObject({ code: "PROVIDER_UNREACHABLE", retryable: true });
  });

  it("refuses a result stream line that is not JSON (mocked transport)", async () => {
    const http = new SimlockHttp("http://x", "t", fake({ "/v1/leases/l1/build": () => new Response('{"log":"a"}\n<html>Bad Gateway</html>\n') }));
    await expect(http.build("l1", {}, () => undefined)).rejects.toMatchObject({ code: "PROVIDER_UNREACHABLE", message: expect.stringMatching(/not JSON: <html>Bad Gateway/) });
  });
});

describe("AXe backend", () => {
  it("flattens AXe's tree into refs with centers", async () => {
    const { flattenAxe } = await import("./axe.js");
    const flat = flattenAxe([
      { type: "Application", AXLabel: "Demo", frame: { x: 0, y: 0, width: 390, height: 844 }, children: [{ type: "Button", AXLabel: "Sign in", AXUniqueId: "login", frame: { x: 20, y: 700, width: 350, height: 50 } }] },
    ]);
    expect(flat).toHaveLength(2);
    expect(flat[1]).toMatchObject({ ref: "@a2", role: "button", label: "Sign in", identifier: "login", center: { x: 195, y: 725 }, depth: 1 });
  });

  it("finds a SwiftUI text field by its placeholder and prefers interactive elements", async () => {
    const { flattenAxe, matchText } = await import("./axe.js");
    const flat = flattenAxe([
      {
        type: "Application",
        AXLabel: "Demo",
        frame: { x: 0, y: 0, width: 390, height: 844 },
        children: [
          { type: "StaticText", AXLabel: "Email", frame: { x: 20, y: 100, width: 100, height: 20 } },
          { type: "TextField", AXLabel: null, AXPlaceholderValue: "Email", AXUniqueId: "email", frame: { x: 20, y: 130, width: 350, height: 40 } },
          { type: "Button", AXLabel: "Sign in", frame: { x: 20, y: 700, width: 350, height: 50 } },
        ],
      },
    ]);
    expect(matchText(flat, "Email")).toMatchObject({ role: "textfield", identifier: "email", center: { x: 195, y: 150 } });
    expect(matchText(flat, "sign in")).toMatchObject({ role: "button" });
    expect(matchText(flat, "Nope")).toBeUndefined();
  });

  it("retries describe-ui while a just-launched app's tree is not ready", async () => {
    const { mkdtemp, writeFile, chmod } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { AxeBackend } = await import("./axe.js");
    const dir = await mkdtemp(join(tmpdir(), "td-axe-"));
    const bin = join(dir, "axe");
    // Fails twice with AXe's not-ready error, then prints a tree.
    await writeFile(bin, `#!/bin/sh\nn=$(cat "${dir}/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${dir}/n"\nif [ $n -lt 3 ]; then echo "Error: No translation object returned for simulator" >&2; exit 1; fi\necho '[{"type":"Application","AXLabel":"Demo"}]'\n`);
    await chmod(bin, 0o755);
    const flat = await new AxeBackend(bin).describe("6F1D2A8C-3B4E-4F7A-9C2D-8E5B1A7F3C90", 5_000);
    expect(flat[0]).toMatchObject({ label: "Demo" });
  });

  it("refuses anything but a simulator UDID", async () => {
    const { AxeBackend } = await import("./axe.js");
    await expect(new AxeBackend("axe").describe("emulator-5554")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(new AxeBackend("axe").describe("--udid")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("explains a missing AXe install", async () => {
    const { AxeBackend } = await import("./axe.js");
    await expect(new AxeBackend("/nonexistent/axe").describe("6F1D2A8C-3B4E-4F7A-9C2D-8E5B1A7F3C90")).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
  });

  it("refuses to record with a missing AXe without crashing the process", async () => {
    const { AxeBackend } = await import("./axe.js");
    const uncaught = vi.fn();
    process.on("uncaughtException", uncaught);
    try {
      expect(() => new AxeBackend("/nonexistent/axe").startRecording("6F1D2A8C-3B4E-4F7A-9C2D-8E5B1A7F3C90", "/tmp/td-never.mp4")).toThrow(TapdanceError);
      // The spawn failure arrives as an "error" event after spawn returns.
      await new Promise((r) => setTimeout(r, 100));
      expect(uncaught).not.toHaveBeenCalled();
    } finally {
      process.off("uncaughtException", uncaught);
    }
  });
});

describe("Android notifications", () => {
  it("reads posted notifications from dumpsys", async () => {
    const { parseNotifications } = await import("./device-operations.js");
    const dump = [
      "Current Notification Manager state:",
      "  NotificationRecord(0x0a1: pkg=com.android.shell user=UserHandle{0} id=2020 tag=tapdance importance=3 key=0|com.android.shell|2020|tapdance|2000: Notification(channel=tapdance))",
      "    uid=2000 userId=0",
      "    when=1793580000000",
      "      android.title=String (Order shipped)",
      "      android.text=String (Your parcel is on its way)",
      "  NotificationRecord(0x0b2: pkg=dev.tapdance.demo user=UserHandle{0} id=1 tag=null importance=4 key=0|dev.tapdance.demo|1|null|10190: Notification(channel=reminders))",
      "      android.title=SpannableString (Practice time)",
    ].join("\n");
    const list = parseNotifications(dump);
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ package: "com.android.shell", title: "Order shipped", text: "Your parcel is on its way", key: "0|com.android.shell|2020|tapdance|2000" });
    expect(list[0]!.postedAt).toBe(new Date(1793580000000).toISOString());
    expect(list[1]).toMatchObject({ package: "dev.tapdance.demo", title: "Practice time" });
  });
});

describe("ui wait --stable and element states (#26, #28)", () => {
  const handle = { provider: "simlock", leaseId: "l1", sessionId: "s", platform: "android", model: "Pixel 7", osVersion: "34", physical: false, deviceId: "emulator-5554", location: { kind: "local", endpoint: "x" }, ttlMs: 60_000, createdAt: "", expiresAt: "", providerData: {} } as const;

  async function providerWithScreens(screens: Array<Array<{ role: string; label?: string; rect?: { x: number; y: number; width: number; height: number } }>>) {
    const { SimlockProvider } = await import("./provider.js");
    const p = new SimlockProvider({ kind: "local", baseUrl: "http://127.0.0.1:1", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    let i = 0;
    // MOCKED: inspect returns a scripted sequence of screens.
    (p as unknown as { inspect: () => Promise<unknown> }).inspect = async () => ({ elements: screens[Math.min(i++, screens.length - 1)]!.map((e, n) => ({ ref: `@e${n}`, ...e })), truncated: false, warnings: [] });
    return p;
  }

  it("is stable once the content stops changing, even while things move", async () => {
    const moving = (x: number) => [{ role: "image", rect: { x, y: 0, width: 10, height: 10 } }, { role: "text", label: "Question 2" }];
    const p = await providerWithScreens([[{ role: "text", label: "Question 1" }], moving(0), moving(5), moving(10), moving(15), moving(20), moving(25)]);
    const r = await p.waitFor(handle as never, { kind: "stable" }, 5000);
    expect(r.found).toBe(true);
    expect(r.waitedMs).toBeGreaterThanOrEqual(1000);
  });

  it("says the UI is still changing on timeout, instead of 'not found'", async () => {
    const screens = Array.from({ length: 40 }, (_, n) => [{ role: "text", label: `Tick ${n}` }]);
    const p = await providerWithScreens(screens);
    const r = await p.waitFor(handle as never, { kind: "stable" }, 1200);
    expect(r.found).toBe(false);
    expect(r.hint).toMatch(/still changing/);
  });

  it("keeps checked, selected and focused states from the backend", async () => {
    expect(toUiElement({ ref: "e5", kind: "radiobutton", label: "Yes", checked: true }).states).toEqual(["checked"]);
    expect(toUiElement({ ref: "e6", kind: "radiobutton", label: "No", checked: false, focused: true }).states).toEqual(["unchecked", "focused"]);
    expect(toUiElement({ ref: "e7", kind: "tab", label: "Home", selected: true }).states).toEqual(["selected"]);
    expect(toUiElement({ ref: "e8", kind: "text", label: "Hi" }).states).toBeUndefined();
  });

  it("folds unlabelled containers in the compact view", async () => {
    const { compactElements } = await import("@tapdance/core");
    const els = [
      { ref: "@e1", role: "group" },
      { ref: "@e2", role: "group", label: "Answers" },
      { ref: "@e3", role: "radiobutton", states: ["checked"] },
      { ref: "@e4", role: "text", label: "It was too much at once" },
    ];
    expect(compactElements(els).map((e) => e.ref)).toEqual(["@e2", "@e3", "@e4"]);
  });
});

describe("doctor reachability", () => {
  it("names the https address when the guard answers an http request with its TLS error", () => {
    const r = describeBadHealth("http://mac.tail.ts.net:4720", { status: 400, body: "Client sent an HTTP request to an HTTPS server.", ms: 20 }, "x");
    expect(r.detail).toContain("serves HTTPS now");
    expect(r.fix).toContain("tapdance connect https://mac.tail.ts.net:4720");
  });
  it("retries a slow first healthz before calling the endpoint unreachable", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls++;
      if (calls === 1) throw new Error("The operation was aborted due to timeout");
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const provider = new SimlockProvider({ kind: "remote", baseUrl: "https://mac.tail.ts.net:4720", token: "t", tenant: "x", runId: "r", clientId: "c" } as never, {}, fetchImpl);
    const checks = await provider.doctor();
    expect(checks.find((c) => c.id === "simlock.reachable")?.status).toBe("pass");
    expect(calls).toBeGreaterThanOrEqual(2);
  });
});

describe("raw taps (#34)", () => {
  it("reads the focused app from dumpsys window", () => {
    const dump = "  mCurrentFocus=Window{a1b2c3 u0 com.google.android.documentsui/com.android.documentsui.picker.PickActivity}\n  mFocusedApp=…";
    expect(focusedPackage(dump)).toBe("com.google.android.documentsui");
    expect(RAW_INPUT_APPS.has(focusedPackage(dump)!)).toBe(true);
    expect(focusedPackage("mCurrentFocus=null")).toBeUndefined();
  });
  it("matches elements by ref, id, exact text and simple selectors", () => {
    const el = { ref: "@e7", role: "button", label: "tones.mp3", identifier: "item_title" };
    expect(matchesTarget(el, { kind: "ref", ref: "e7" })).toBe(true);
    expect(matchesTarget(el, { kind: "id", id: "item_title" })).toBe(true);
    expect(matchesTarget(el, { kind: "text", text: "tones.mp3" })).toBe(true);
    expect(matchesTarget(el, { kind: "selector", selector: 'label="tones.mp3"' })).toBe(true);
    expect(matchesTarget(el, { kind: "text", text: "tones" })).toBe(false);
  });
});

describe("platform on offer (#39)", () => {
  it("fails the Android check when the worker has room for it but offers no Android device", async () => {
    const fetchImpl = (async (url: string) => {
      const path = new URL(url).pathname;
      const body =
        path === "/v1/healthz"
          ? { ok: true }
          : path === "/v1/identity"
            ? { principal: "p", role: "agent" }
            : path === "/v1/status"
              ? { leases: [], devices: [], capacity: { android: { limit: 2, running: 0 }, ios: { limit: 5, running: 0 } } }
              : path === "/v1/catalog"
                ? { platforms: [{ platform: "ios", models: ["iPhone 17"], runtimes: ["26.5"] }] }
                : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    const provider = new SimlockProvider({ kind: "remote", baseUrl: "https://mac.tail.ts.net:4720", token: "t", tenant: "x", runId: "r", clientId: "c" } as never, {}, fetchImpl);
    const checks = await provider.doctor();
    const android = checks.find((c) => c.id === "simlock.capacity.android");
    expect(android?.status).toBe("fail");
    expect(android?.fix).toContain("tapdance worker restart");
    expect(checks.find((c) => c.id === "simlock.capacity.ios")?.status).toBe("pass");
    const inventory = await provider.inventory();
    expect(inventory.notes.some((n) => n.startsWith("android is not available"))).toBe(true);
  });

  // Mocked transport: an iOS-only Mac (no Android SDK reported in host.tools) is not a fault.
  it("only warns about Android on a host with no Android SDK that serves iOS (an iOS-only Mac)", async () => {
    const fetchImpl = (async (url: string) => {
      const path = new URL(url).pathname;
      const body =
        path === "/v1/healthz"
          ? { ok: true }
          : path === "/v1/identity"
            ? { principal: "p", role: "agent" }
            : path === "/v1/status"
              ? { leases: [], devices: [], capacity: { android: { limit: 1, running: 0 }, ios: { limit: 4, running: 0 } }, host: { os: "darwin", tools: [{ platform: "ios", name: "xcode", version: "27.0" }] } }
              : path === "/v1/catalog"
                ? { platforms: [{ platform: "ios", models: ["iPhone 17"], runtimes: ["27.0"] }] }
                : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    const provider = new SimlockProvider({ kind: "remote", baseUrl: "https://mac.tail.ts.net:4720", token: "t", tenant: "x", runId: "r", clientId: "c" } as never, {}, fetchImpl);
    const checks = await provider.doctor();
    const android = checks.find((c) => c.id === "simlock.capacity.android");
    expect(android?.status).toBe("warn");
    expect(android?.detail).toContain("no Android SDK");
    expect(android?.fix).toContain("--ios-only");
    const inventory = await provider.inventory();
    expect(inventory.notes).toContain("No android on this host: it has no Android SDK.");
    expect(inventory.notes.some((n) => n.startsWith("android is not available"))).toBe(false);
    // #138: the Android limit is not room on this host.
    expect(inventory.capacity).toEqual([expect.objectContaining({ platform: "android", served: false }), expect.objectContaining({ platform: "ios", served: true })]);
  });
});

describe("kill-app (#43)", () => {
  const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554" } as never;
  it("goes Home, uses am stop-app, and confirms the pid is gone", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const calls: string[] = [];
    let alive = true;
    const exec = async (cmd: { args: string[] }) => {
      calls.push(cmd.args.slice(1).join(" "));
      if (cmd.args[1] === "pidof") return { exitCode: alive ? 0 : 1, stdout: alive ? "4242\n" : "", stderr: "" };
      if (cmd.args[2] === "stop-app") alive = false;
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const r = await runDeviceOperation({ client: {} as never, scope: {}, exec: exec as never, local: true }, handle, { kind: "kill-app", appId: "com.example.app" });
    expect(r).toMatchObject({ ok: true, data: { method: "am stop-app", pidBefore: "4242" } });
    expect(calls).toEqual(["pidof com.example.app", "input keyevent 3", "am stop-app com.example.app", "pidof com.example.app"]);
  });
  it("falls back to trim + kill on older Android and reports a process that survives", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const exec = async (cmd: { args: string[] }) => {
      if (cmd.args[1] === "pidof") return { exitCode: 0, stdout: "4242\n", stderr: "" };
      if (cmd.args[2] === "stop-app") return { exitCode: 255, stdout: "Unknown command: stop-app", stderr: "" };
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const r = await runDeviceOperation({ client: {} as never, scope: {}, exec: exec as never, local: true }, handle, { kind: "kill-app", appId: "com.example.app" });
    expect(r).toMatchObject({ ok: false, data: { method: "am send-trim-memory + am kill", pidAfter: "4242" } });
  }, 10_000);
});

describe("system inspect (#44)", () => {
  it("reads every window from uiautomator, with bounds, states and a Custom Tab's URL", async () => {
    const { parseUiautomator } = await import("./provider.js");
    const xml = `<?xml version='1.0' encoding='UTF-8' standalone='yes' ?><hierarchy rotation="0">
<node index="0" text="" resource-id="com.android.chrome:id/url_bar" class="android.widget.TextView" package="com.android.chrome" content-desc="pianolune.com/terms" checkable="false" checked="false" clickable="true" enabled="true" focusable="true" focused="false" selected="false" bounds="[160,120][900,200]" />
<node index="1" text="Accept &amp; continue" resource-id="" class="android.widget.Button" package="com.android.chrome" content-desc="" checkable="false" checked="false" clickable="true" enabled="true" bounds="[100,2000][980,2120]" />
<node index="2" text="" resource-id="" class="android.widget.FrameLayout" package="com.measify.pianolune" content-desc="" clickable="false" bounds="[0,0][1080,2400]" />
<node index="3" text="Reminders" resource-id="com.measify.pianolune:id/toggle" class="android.widget.Switch" package="com.measify.pianolune" checkable="true" checked="true" clickable="true" bounds="[0,300][1080,400]" /></hierarchy>
UI hierchary dumped to: /dev/tty`;
    const s = parseUiautomator(xml, true);
    expect(s.elements.map((e) => e.label)).toEqual(["pianolune.com/terms", "Accept & continue", "Reminders"]);
    expect(s.elements[1]!.rect).toEqual({ x: 100, y: 2000, width: 880, height: 120 });
    expect(s.elements[2]!.states).toEqual(["checked"]);
    expect(s.warnings).toContain("browser: pianolune.com/terms");
    expect(s.app).toBe("com.android.chrome, com.measify.pianolune");
    expect(parseUiautomator(xml, false).elements).toHaveLength(4);
  });
});

describe("tap sequence (#42)", () => {
  it("builds one device script from whole numbers only, in time order", async () => {
    const { android } = await import("./device-commands.js");
    const cmd = android.tapSequence([{ t: 0, x: 120, y: 900 }, { t: 480, x: 240, y: 900, hold: 200 }]);
    expect(cmd.args[0]).toBe("shell");
    expect(cmd.args[1]).toContain("input tap 120 900 &");
    expect(cmd.args[1]).toContain("input swipe 240 900 240 900 200 &");
    // Microseconds since the start, never nanosecond epochs: Android's shell arithmetic is 32-bit (#42).
    expect(cmd.args[1]).toContain("(480000 - n) / 1000");
    expect(cmd.args[1]).not.toMatch(/%s%N/);
    expect(() => android.tapSequence([{ t: 100, x: 1, y: 1 }, { t: 50, x: 1, y: 1 }])).toThrow(/time order/);
    expect(() => android.tapSequence([{ t: 0, x: "1; reboot" as never, y: 1 }])).toThrow(/whole number/);
    expect(() => android.tapSequence([])).toThrow(/1 to 500/);
  });
  it("reports when each tap started and the drift", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const exec = async () => ({ exitCode: 0, stdout: "0 1200\n1 481500\n", stderr: "" });
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "e" } as never;
    const r = await runDeviceOperation({ client: {} as never, scope: {}, exec: exec as never, local: true }, handle, { kind: "tap-sequence", steps: [{ t: 0, x: 1, y: 1 }, { t: 480, x: 2, y: 2 }] });
    expect(r.ok).toBe(true);
    expect((r.data as { steps: Array<{ actualMs: number; driftMs: number }> }).steps.map((s) => s.driftMs)).toEqual([1.2, 1.5]);
  });
});

describe("device file paths", () => {
  it("accepts one subfolder under an allowed folder and nothing that could leave it or reach the shell", async () => {
    const { android } = await import("./device-commands.js");
    expect(android.pullShared("/sdcard/Download/reports/a.json").args).toEqual(["shell", "base64", "'/sdcard/Download/reports/a.json'"]);
    expect(android.pullSandbox("com.example", "files/exports/a.json").args).toEqual(["shell", "run-as", "com.example", "base64", "files/exports/a.json"]);
    const refused = ["a/b/c.json", "../a.json", "./a.json", ".../a.json", "/a.json", "reports/", "reports/..", "-x/a.json", "a;b/c.json", "a b/c.json", "$(id)/c.json", "`id`/c.json", "a\nb/c.json", "a\0b/c.json", "reports/a.json\n"];
    for (const rest of refused) {
      expect(() => android.pullShared(`/sdcard/Download/${rest}`), JSON.stringify(rest)).toThrow();
      expect(() => android.pullSandbox("com.example", `files/${rest}`), JSON.stringify(rest)).toThrow();
    }
  });
  it("refuses an app-sandbox name the unquoted device shell would split, and says which characters are allowed", async () => {
    const { android } = await import("./device-commands.js");
    for (const relative of ["files/a b", "files/a(b)", "files/sub/a b"]) {
      expect(() => android.pullSandbox("com.example", relative), relative).toThrow(/letters, digits and _ \. \+ -/);
      expect(() => android.pushSandbox("com.example", relative, "YQ=="), relative).toThrow(/letters, digits and _ \. \+ -/);
    }
    expect(android.pullSandbox("com.example", "files/a-b_c.1+2.json").args).toEqual(["shell", "run-as", "com.example", "base64", "files/a-b_c.1+2.json"]);
    expect(android.pushSandbox("com.example", "files/exports/a.json", "YQ==").args).toEqual(["shell", "run-as", "com.example", "sh", "-c", "'base64 -d > files/exports/a.json'"]);
    // Shared storage is single-quoted, so a space and parentheses stay allowed there.
    expect(android.pullShared("/sdcard/Download/a b (1).png").args).toEqual(["shell", "base64", "'/sdcard/Download/a b (1).png'"]);
    expect(android.pushShared("/sdcard/Download/a b (1).png", "YQ==").args).toEqual(["shell", "base64 -d > '/sdcard/Download/a b (1).png'"]);
  });

  // MOCKED device exec answering with the device shell's own words for a folder or file that is not there.
  it("says in plain words that a push's folder, or a pulled file, does not exist", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const dir = await mkdtemp(join(tmpdir(), "td-files-"));
    const local = join(dir, "note.txt");
    await writeFile(local, "x");
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "e" } as never;
    const failing = (stderr: string) => ({ client: {} as never, scope: {}, exec: (async () => ({ exitCode: 1, stdout: "", stderr })) as never, local: true });
    const error = async (stderr: string, op: Record<string, unknown>) => (await runDeviceOperation(failing(stderr), handle, op as never).catch((e: unknown) => e)) as TapdanceError;

    const pushed = await error("sh: can't create files/fieldtest/note.txt: No such file or directory\n", { kind: "push-file", localPath: local, destination: "app_sandbox", appId: "com.example", name: "files/fieldtest/note.txt" });
    expect(pushed).toMatchObject({ code: "USAGE", message: "push file failed: the folder files/fieldtest does not exist in com.example's sandbox; push does not create folders" });
    expect(pushed.hint).toContain("tapdance device shell -- run-as com.example mkdir -p files/fieldtest");
    const shared = await error("/system/bin/sh: can't create /sdcard/Download/reports/note.txt: No such file or directory\n", { kind: "push-file", localPath: local, destination: "downloads", name: "reports/note.txt" });
    expect(shared).toMatchObject({ code: "USAGE", message: "push file failed: the folder /sdcard/Download/reports does not exist on the device; push does not create folders" });

    const pulled = await error("base64: files/datastore/x: No such file or directory\n", { kind: "pull-file", appId: "com.example", relativePath: "files/datastore/x", outPath: join(dir, "out") });
    expect(pulled).toMatchObject({ code: "USAGE", message: "pull file failed: files/datastore/x does not exist in com.example's sandbox" });
    const pulledShared = await error("base64: /sdcard/Download/x.json: No such file or directory\n", { kind: "pull-file", devicePath: "/sdcard/Download/x.json", outPath: join(dir, "out") });
    expect(pulledShared).toMatchObject({ code: "USAGE", message: "pull file failed: /sdcard/Download/x.json does not exist on the device" });
    for (const e of [pushed, shared, pulled, pulledShared]) expect(`${e.message} ${e.hint ?? ""}`).not.toMatch(/sh:|base64:|No such file/);

    // "No such file" about anything but the path that was sent (run-as cannot find the app's data folder)
    // keeps the device's own words, as before: the folder or file may well exist.
    const stat = "run-as: couldn't stat /data/user/0/com.example: No such file or directory";
    expect(await error(`${stat}\n`, { kind: "push-file", localPath: local, destination: "app_sandbox", appId: "com.example", name: "files/fieldtest/note.txt" })).toMatchObject({ code: "USAGE", message: `push file failed: ${stat}` });
    expect(await error(`${stat}\n`, { kind: "pull-file", appId: "com.example", relativePath: "files/datastore/x", outPath: join(dir, "out") })).toMatchObject({ code: "USAGE", message: `pull file failed: ${stat}` });
    // Another failure keeps the device's own words.
    expect(await error("base64: files/x: Permission denied\n", { kind: "pull-file", appId: "com.example", relativePath: "files/x", outPath: join(dir, "out") })).toMatchObject({ code: "DEVICE_ERROR", message: "pull file failed: base64: files/x: Permission denied" });
  });

  // MOCKED simctl answering with a folder this test made as the app's data container.
  it("a file that is not in an iOS app's container is a plain usage error that names the path asked for, not the host's", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const dir = await mkdtemp(join(tmpdir(), "td-container-"));
    await mkdir(join(dir, "Library", "Preferences"), { recursive: true });
    await writeFile(join(dir, "Library", "Preferences", "there.plist"), "x");
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U" } as never;
    const ctx = { client: {} as never, scope: {}, exec: (async () => ({ exitCode: 0, stdout: `${dir}\n`, stderr: "" })) as never, local: true };
    const out = join(await mkdtemp(join(tmpdir(), "td-pulled-")), "out.plist");
    const missing = (await runDeviceOperation(ctx, handle, { kind: "pull-file", appId: "com.example", relativePath: "Library/Preferences/com.example.plist", outPath: out } as never).catch((e: unknown) => e)) as TapdanceError;
    expect(missing).toMatchObject({ code: "USAGE", message: "pull file failed: Library/Preferences/com.example.plist does not exist in com.example's container" });
    expect(`${missing.message} ${missing.hint ?? ""}`).not.toMatch(/ENOENT|copyfile/);
    expect(`${missing.message} ${missing.hint ?? ""}`).not.toContain(dir);
    // Another failure (here: the path names a folder) keeps its code and stays the kind of error it was, and its message names the path asked for, not the host's.
    const folder = (await runDeviceOperation(ctx, handle, { kind: "pull-file", appId: "com.example", relativePath: "Library/Preferences", outPath: out } as never).catch((e: unknown) => e)) as NodeJS.ErrnoException;
    expect(folder).toBeInstanceOf(Error);
    expect(folder).not.toBeInstanceOf(TapdanceError);
    expect(folder.code).toMatch(/^E[A-Z]+$/);
    expect(folder.code).not.toBe("ENOENT");
    expect(folder.message).toBe(`pull file failed: Library/Preferences could not be read from com.example's container (${folder.code})`);
    expect(folder.message).not.toContain(dir);
    // Node's own path and dest of the copy are host paths: they are gone from the error too.
    expect(folder).not.toHaveProperty("path");
    expect(folder).not.toHaveProperty("dest");
    // A file that is there is still pulled.
    expect(await runDeviceOperation(ctx, handle, { kind: "pull-file", appId: "com.example", relativePath: "Library/Preferences/there.plist", outPath: out } as never)).toMatchObject({ ok: true, path: out });
  });

  // MOCKED simctl answering with folders this test made as the Files app's storage and the app's data container.
  it("a failed iOS push, or pull from the Files app, names the file and the place, not a path of the host", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const host = await mkdtemp(join(tmpdir(), "td-simulator-"));
    // A folder where the pushed file would go, and a file where the app's Documents folder would be.
    await mkdir(join(host, "group", "File Provider Storage", "taken.txt"), { recursive: true });
    await mkdir(join(host, "container"));
    await writeFile(join(host, "container", "Documents"), "x");
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U" } as never;
    const exec = async (c: { args: string[] }) => ({ exitCode: 0, stdout: c.args.includes("groups") ? `group.com.apple.FileProvider.LocalStorage\t${join(host, "group")}\n` : `${join(host, "container")}\n`, stderr: "" });
    const ctx = { client: {} as never, scope: {}, exec: exec as never, local: true };
    const mine = await mkdtemp(join(tmpdir(), "td-mine-"));
    await writeFile(join(mine, "note.txt"), "x");
    const failure = async (op: Record<string, unknown>) => (await runDeviceOperation(ctx, handle, op as never).catch((e: unknown) => e)) as NodeJS.ErrnoException;

    const toFiles = await failure({ kind: "push-file", localPath: join(mine, "note.txt"), destination: "files", name: "taken.txt" });
    expect(toFiles.code).toMatch(/^E[A-Z]+$/);
    expect(toFiles.message).toBe(`push file failed: taken.txt could not be written to Files › On My iPhone (${toFiles.code})`);
    const toApp = await failure({ kind: "push-file", localPath: join(mine, "note.txt"), destination: "documents", appId: "com.example" });
    expect(toApp.code).toMatch(/^E[A-Z]+$/);
    expect(toApp.message).toBe(`push file failed: note.txt could not be written to com.example's container (${toApp.code})`);
    const missing = await failure({ kind: "pull-file", filesName: "missing.txt", outPath: join(mine, "out.txt") });
    expect(missing).toMatchObject({ code: "USAGE", message: "pull file failed: missing.txt does not exist in Files › On My iPhone" });
    const folder = await failure({ kind: "pull-file", filesName: "taken.txt", outPath: join(mine, "out.txt") });
    expect(folder).not.toBeInstanceOf(TapdanceError);
    expect(folder.code).not.toBe("ENOENT");
    expect(folder.message).toBe(`pull file failed: taken.txt could not be read from Files › On My iPhone (${folder.code})`);
    for (const e of [toFiles, toApp, missing, folder]) expect(`${e.message} ${(e as { hint?: string }).hint ?? ""}`).not.toContain(host);
    // Node's own path and dest of the failed call are host paths: no property of the error holds one.
    for (const e of [toFiles, toApp, folder]) {
      expect(e).not.toHaveProperty("path");
      expect(e).not.toHaveProperty("dest");
      expect(JSON.stringify({ ...e })).not.toContain(host);
    }
  });
});

describe("iOS gaps (#48-#50)", () => {
  it("parses simctl listapps", async () => {
    const { parseSimctlApps } = await import("./provider.js");
    const plist = `{
    "com.apple.Maps" =     {
        ApplicationType = System;
        CFBundleDisplayName = Maps;
        CFBundleIdentifier = "com.apple.Maps";
    };
    "com.measify.pianolune" =     {
        ApplicationType = User;
        CFBundleDisplayName = Pianolune;
        CFBundleIdentifier = "com.measify.pianolune";
    };
}`;
    expect(parseSimctlApps(plist)).toEqual([
      { bundleId: "com.apple.Maps", name: "Maps", user: false },
      { bundleId: "com.measify.pianolune", name: "Pianolune", user: true },
    ]);
  });
  it("refuses iOS wifi/airplane changes instead of faking them, and reads the status bar time", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U" } as never;
    const exec = async () => ({ exitCode: 0, stdout: "Current Status Bar Overrides:\n  Time: 09:41\n", stderr: "" });
    const ctx = { client: {} as never, scope: {}, exec: exec as never, local: true };
    await expect(runDeviceOperation(ctx, handle, { kind: "setting", change: { name: "airplane", value: "on" } })).rejects.toThrow(/cannot go offline/);
    expect(await runDeviceOperation(ctx, handle, { kind: "setting", change: { name: "status-bar-time" } })).toMatchObject({ data: { time: "09:41" } });
    await expect(runDeviceOperation(ctx, handle, { kind: "uninstall", appId: "com.apple.Maps" })).rejects.toThrow(/system app/);
  });
  // MOCKED agent-device client whose clipboard holds a text. No device.
  it("a clipboard read that asks for the length answers the length and nothing of the content", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U" } as never;
    const holds = (text: string | undefined) => ({ client: { command: { clipboard: async () => ({ text }) } } as never, scope: {}, exec: (async () => ({ exitCode: 0, stdout: "", stderr: "" })) as never, local: true });
    const secret = "s3cret-token-1234";
    const length = await runDeviceOperation(holds(secret), handle, { kind: "clipboard", action: "get", lengthOnly: true });
    expect(length).toEqual({ ok: true, message: "The clipboard holds 17 character(s)", data: { length: 17 } });
    expect(JSON.stringify(length)).not.toContain("s3cret");
    expect(await runDeviceOperation(holds(undefined), handle, { kind: "clipboard", action: "get", lengthOnly: true })).toEqual({ ok: true, message: "The clipboard is empty", data: { length: 0 } });
    // A plain read answers the content, as before.
    expect(await runDeviceOperation(holds(secret), handle, { kind: "clipboard", action: "get" })).toEqual({ ok: true, message: `Clipboard: ${secret}`, data: { text: secret } });
  });
  // MOCKED agent-device client that refuses the write as agent-device 0.22.15 does on an Android build with no
  // shell command for the clipboard (its words, read in its code), and answers the read. No device.
  it("a refused clipboard write on Android speaks of writing only: agent-device reads the clipboard another way", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554" } as never;
    const refusal = (hint: string) => Object.assign(new Error("clipboard is not supported on this device"), { code: "UNSUPPORTED_OPERATION", details: { reason: "owner-capability-missing", hint } });
    const refuses = (hint: string) => ({
      client: { command: { clipboard: async (o: { action: string }) => (o.action === "write" ? Promise.reject(refusal(hint)) : { text: "copied in the app" }) } } as never,
      scope: {},
      exec: (async () => ({ exitCode: 0, stdout: "", stderr: "" })) as never,
      local: true,
    });
    const failure = (hint: string) =>
      runDeviceOperation(refuses(hint), handle, { kind: "clipboard", action: "set", text: "tapdance-check-123" }).then(
        () => undefined,
        (e: TapdanceError) => e,
      );
    const noShell = "This Android build ships no shell implementation for the clipboard service, so adb cannot read or write the clipboard on it. Verify a copy flow by pasting into a focused field and reading that field back.";
    expect(await failure(noShell)).toMatchObject({
      code: "NOT_SUPPORTED",
      message: "write the clipboard failed: clipboard is not supported on this device",
      hint: "This Android build ships no shell implementation for the clipboard service, so adb cannot write the clipboard on it. Verify a copy flow by pasting into a focused field and reading that field back.",
      details: { reason: "owner-capability-missing" },
    });
    // The read of the same device answers.
    expect(await runDeviceOperation(refuses(noShell), handle, { kind: "clipboard", action: "get" })).toMatchObject({ ok: true, data: { text: "copied in the app" } });
    // Another refusal of the write keeps its words.
    const noProbe = "Could not determine whether this Android build supports a shell clipboard: the adb probe did not complete. Retry once the device is reachable.";
    expect((await failure(noProbe))?.hint).toBe(noProbe);
  });
  // MOCKED: a fake lease exec and a fake agent-device client. No device.
  it("reads the animations on Android from the animator duration scale", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const android = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554" } as never;
    const sent: unknown[] = [];
    const read = (stdout: string) =>
      runDeviceOperation({ client: {} as never, scope: {}, exec: (async (c: unknown) => (sent.push(c), { exitCode: 0, stdout, stderr: "" })) as never, local: true }, android, { kind: "setting", change: { name: "animations" } });
    expect(await read("0\n")).toMatchObject({ ok: true, message: "Animations are off (animator duration scale 0)", data: { animations: "off", scale: "0" } });
    expect(await read("0.0\n")).toMatchObject({ data: { animations: "off", scale: "0.0" } });
    expect(await read("1.0\n")).toMatchObject({ ok: true, message: "Animations are on (animator duration scale 1.0)", data: { animations: "on", scale: "1.0" } });
    for (const none of ["null\n", ""]) {
      expect(await read(none)).toMatchObject({ ok: true, message: "Animations are on (the device gave no animator duration scale, so it uses its default)", data: { animations: "on", scale: null } });
    }
    expect(sent[0]).toEqual({ tool: "adb", args: ["shell", "settings", "get", "global", "animator_duration_scale"] });
  });
  // MOCKED: a fake lease exec, and an agent-device client that fails the test when it is called. No device.
  it("animations on an iOS simulator sets and reads Reduce Motion: off is Reduce Motion on", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U" } as never;
    const client = { settings: { update: async () => { throw new Error("agent-device has no animations setting on iOS and must not be asked"); } } };
    const on = (answer: { exitCode?: number; stdout?: string; stderr?: string }, value?: string) => {
      const sent: unknown[] = [];
      const exec = async (c: unknown) => (sent.push(c), { exitCode: 0, stdout: "", stderr: "", ...answer });
      return { sent, result: runDeviceOperation({ client: client as never, scope: {}, exec: exec as never, local: true }, handle, { kind: "setting", change: { name: "animations", ...(value !== undefined ? { value } : {}) } }) };
    };
    const off = on({}, "off");
    expect(await off.result).toMatchObject({ ok: true, message: "animations → off (the simulator's Reduce Motion is on)" });
    expect(off.sent).toEqual([{ tool: "simctl", args: ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "true"] }]);
    const back = on({}, "on");
    expect(await back.result).toMatchObject({ ok: true, message: "animations → on (the simulator's Reduce Motion is off)" });
    expect(back.sent).toEqual([{ tool: "simctl", args: ["spawn", "defaults", "write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "false"] }]);
    const read = on({ stdout: "1\n" });
    expect(await read.result).toMatchObject({ ok: true, message: "Animations are off (the simulator's Reduce Motion is on)", data: { animations: "off" } });
    expect(read.sent).toEqual([{ tool: "simctl", args: ["spawn", "defaults", "read", "com.apple.Accessibility", "ReduceMotionEnabled"] }]);
    expect(await on({ stdout: "0\n" }).result).toMatchObject({ ok: true, message: "Animations are on (the simulator's Reduce Motion is off)", data: { animations: "on" } });
    // A simulator whose switch was never touched has no such default: `defaults` exits 1 and says so.
    const never = "\nThe domain/default pair of (com.apple.Accessibility, ReduceMotionEnabled) does not exist\n";
    expect(await on({ exitCode: 1, stderr: never }).result).toMatchObject({ ok: true, message: "Animations are on (the simulator's Reduce Motion was never set)", data: { animations: "on" } });
    // Another answer, or another failure, is no on or off.
    await expect(on({ stdout: "yes\n" }).result).rejects.toMatchObject({ code: "DEVICE_ERROR", message: 'The simulator did not say whether Reduce Motion is on (it answered "yes")' });
    await expect(on({ stdout: "" }).result).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    await expect(on({ exitCode: 1, stderr: "Invalid device: U\n" }).result).rejects.toMatchObject({ code: "DEVICE_ERROR", message: 'The simulator did not say whether Reduce Motion is on (it answered "Invalid device: U")' });
    await expect(on({ exitCode: 1, stderr: "boom\n" }, "off").result).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    // Only `defaults`' own words for that pair mean "never set": another thing that does not exist is a failure.
    for (const answer of [
      { exitCode: 72, stderr: 'The file "defaults" does not exist.\n' },
      { exitCode: 1, stderr: "The device AAAA does not exist\n" },
      { exitCode: 1, stderr: "The domain/default pair of (com.apple.Accessibility, VoiceOverTouchEnabled) does not exist\n" },
      { exitCode: 1, stderr: "Domain com.apple.Accessibility does not exist\n" },
      { exitCode: 0, stdout: "The domain/default pair of (com.apple.Accessibility, ReduceMotionEnabled) does not exist\n" },
    ]) await expect(on(answer).result, JSON.stringify(answer)).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    // Only on and off are values, and nothing is sent for another.
    const bad = on({}, "reduced");
    await expect(bad.result).rejects.toMatchObject({ code: "USAGE", message: "animations takes on or off" });
    expect(bad.sent).toEqual([]);
  });
  // MOCKED: a fake lease exec and a fake agent-device client that reads only what agent-device's own table calls readable. No device.
  it("DEVICE_SETTING_READS names the settings a call with no value reads, on each platform, and no other", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    // agent-device's table of settings, as the installed module declares it: a setting with `readable: true` is read when no state is given.
    const dist = new URL("../node_modules/agent-device/dist/src/", import.meta.url);
    const declared = readdirSync(dist)
      .filter((file) => file.endsWith(".d.ts"))
      .map((file) => readFileSync(new URL(file, dist), "utf8"))
      .map((text) => /declare const SETTINGS: \{\n([\s\S]*?)\n\};/.exec(text)?.[1])
      .find((table) => table !== undefined);
    expect(declared).toBeDefined();
    const readable = new Set(
      declared!
        .split(/^ {2}readonly /m)
        .filter((block) => block.includes("readonly readable: true;"))
        .map((block) => /^'?([a-z-]+)'?: \{/.exec(block)![1]!),
    );
    expect(readable.has("text-size")).toBe(true);
    expect(declared).toMatch(/^ {2}readonly airplane: \{/m);
    const reads: string[] = [];
    for (const platform of ["android", "ios"] as const) {
      for (const name of DEVICE_SETTINGS) {
        let changed = false;
        const client = {
          settings: {
            update: async (o: { setting: string; state?: string }) => {
              if (o.state !== undefined) changed = true;
              else if (!readable.has(o.setting)) throw { code: "INVALID_ARGS", message: `settings ${o.setting} requires a state.` };
              return { message: `${o.setting} is read` };
            },
          },
          capture: { snapshot: async () => ({ viewport: { width: 400, height: 800 } }) },
        };
        // What each read's own command answers: the simulator's Reduce Motion default a 1, like Android's settings, and the simulator's other reads `enabled`.
        const exec = async (c: { args: string[] }) => ({ exitCode: 0, stdout: platform === "android" || c.args.includes("ReduceMotionEnabled") ? "1" : "enabled", stderr: "" });
        const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform, deviceId: "D" } as never;
        const read = await runDeviceOperation({ client: client as never, scope: {}, exec: exec as never, local: true }, handle, { kind: "setting", change: { name } }).then((r) => r.ok && !changed, () => false);
        if (read) reads.push(`${name} ${platform}`);
      }
    }
    expect(reads.sort()).toEqual(DEVICE_SETTING_READS.flatMap((s) => ("platform" in s ? [s.platform] : (["android", "ios"] as const)).map((platform) => `${s.name} ${platform}`)).sort());
  });
  // MOCKED: a fake lease exec. No device.
  it("high-contrast sets and reads Android's high contrast text and the iOS simulator's Increase Contrast", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const on = (platform: "android" | "ios", stdout: string, value?: string) => {
      const sent: unknown[] = [];
      const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform, deviceId: "D" } as never;
      const ctx = { client: {} as never, scope: {}, exec: (async (c: unknown) => (sent.push(c), { exitCode: 0, stdout, stderr: "" })) as never, local: true };
      return { sent, result: runDeviceOperation(ctx, handle, { kind: "setting", change: { name: "high-contrast", ...(value !== undefined ? { value } : {}) } }) };
    };
    const androidOn = on("android", "", "on");
    expect(await androidOn.result).toMatchObject({ ok: true, message: "high-contrast → on (Android's high contrast text)" });
    expect(androidOn.sent).toEqual([{ tool: "adb", args: ["shell", "settings", "put", "secure", "high_text_contrast_enabled", "1"] }]);
    const androidOff = on("android", "", "off");
    await androidOff.result;
    expect(androidOff.sent).toEqual([{ tool: "adb", args: ["shell", "settings", "put", "secure", "high_text_contrast_enabled", "0"] }]);
    const androidRead = on("android", "1\n");
    expect(await androidRead.result).toMatchObject({ ok: true, message: "High contrast text is on", data: { highContrast: "on" } });
    expect(androidRead.sent).toEqual([{ tool: "adb", args: ["shell", "settings", "get", "secure", "high_text_contrast_enabled"] }]);
    // A device that never had the switch touched answers `null`.
    for (const off of ["0\n", "null\n", ""]) expect(await on("android", off).result).toMatchObject({ message: "High contrast text is off", data: { highContrast: "off" } });
    const iosOn = on("ios", "", "on");
    expect(await iosOn.result).toMatchObject({ ok: true, message: "high-contrast → on (the simulator's Increase Contrast)" });
    expect(iosOn.sent).toEqual([{ tool: "simctl", args: ["ui", "increase_contrast", "enabled"] }]);
    const iosOff = on("ios", "", "off");
    await iosOff.result;
    expect(iosOff.sent).toEqual([{ tool: "simctl", args: ["ui", "increase_contrast", "disabled"] }]);
    const iosRead = on("ios", "enabled\n");
    expect(await iosRead.result).toMatchObject({ ok: true, message: "Increase Contrast is on", data: { highContrast: "on" } });
    expect(iosRead.sent).toEqual([{ tool: "simctl", args: ["ui", "increase_contrast"] }]);
    expect(await on("ios", "disabled\n").result).toMatchObject({ message: "Increase Contrast is off", data: { highContrast: "off" } });
    // simctl's other two answers are no on or off.
    await expect(on("ios", "unsupported\n").result).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    await expect(on("ios", "unknown\n").result).rejects.toMatchObject({ code: "DEVICE_ERROR" });
    // Only on and off are values, and nothing is sent for another.
    for (const platform of ["android", "ios"] as const) {
      const bad = on(platform, "", "toggle");
      await expect(bad.result).rejects.toMatchObject({ code: "USAGE", message: "high-contrast takes on or off" });
      expect(bad.sent).toEqual([]);
    }
  });
  // MOCKED: a fake lease exec. No device.
  it("sets one app's language on Android, and clears it when no locale is given", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const android = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554" } as never;
    const sent: unknown[] = [];
    const ctx = (stdout = "") => ({ client: {} as never, scope: {}, exec: (async (c: unknown) => (sent.push(c), { exitCode: 0, stdout, stderr: "" })) as never, local: true });
    expect(await runDeviceOperation(ctx(), android, { kind: "app-locale", appId: "com.example.app", locale: "de" })).toMatchObject({ ok: true, message: "com.example.app now runs in de (relaunch it)" });
    expect(await runDeviceOperation(ctx(), android, { kind: "app-locale", appId: "com.example.app" })).toMatchObject({ ok: true, message: "com.example.app follows the device's language again (relaunch it)" });
    expect(sent).toEqual([
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales", "com.example.app", "--locales", "de"] },
      { tool: "adb", args: ["shell", "cmd", "locale", "set-app-locales", "com.example.app"] },
    ]);
    // An Android before 13 has no such command, for a clear as for a set; an app id that is none is refused before anything is sent.
    await expect(runDeviceOperation(ctx("Unknown command: set-app-locales\n"), android, { kind: "app-locale", appId: "com.example.app" })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
    await expect(runDeviceOperation(ctx(), android, { kind: "app-locale", appId: "com.example.app; reboot" })).rejects.toMatchObject({ code: "USAGE" });
    expect(sent).toHaveLength(3);
    const ios = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U" } as never;
    await expect(runDeviceOperation(ctx(), ios, { kind: "app-locale", appId: "com.example.app" })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
  });
  // MOCKED: a fake lease exec. No device.
  it("device shell says when it cut a long output and how much it kept", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const android = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554" } as never;
    const shell = (stdout: string) => runDeviceOperation({ client: {} as never, scope: {}, exec: (async () => ({ exitCode: 0, stdout, stderr: "" })) as never, local: true }, android, { kind: "shell", command: "logcat -d" });
    const long = await shell(`${"x".repeat(40_000)}END`);
    expect(long.data).toMatchObject({ truncated: true, note: "The output was cut: stdout keeps its last 32,000 characters and stderr its last 8,000. For all of it, send the output to a file under /sdcard/Download in the same command and pull that file." });
    expect(String(long.data?.["stdout"])).toMatch(/^…x+END$/);
    const short = await shell("ok\n");
    expect(short.data).toMatchObject({ truncated: false, stdout: "ok\n" });
    expect(short.data).not.toHaveProperty("note");
  });
  it("maps the Home Screen snapshot refusal to a launch hint", () => {
    const e = fromAgentDeviceError({ message: "iOS snapshot requires an active app session for this device. Run open first.", details: { hint: "agent-device open <app>" } }, "inspect");
    expect(e.hint).toMatch(/Home Screen/);
    expect(e.hint).not.toMatch(/agent-device open/);
    // The same hint when the session's app was killed (#50).
    expect(fromAgentDeviceError({ message: "app 'com.measify.pianolune' is not running" }, "inspect").hint).toMatch(/launch it again/);
  });
  it("keeps a lease whose release nobody answered, and accepts an already-ended one", async () => {
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "ios:mobile:U", tenant: "local", runId: "r", clientId: "c" } } as never;
    const withClient = (fail: Error) =>
      new (class extends SimlockProvider {
        protected override agentClient() {
          const reject = async () => {
            throw fail;
          };
          return { sessions: { close: reject }, leases: { release: reject } } as never;
        }
      })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    // A guard restarting mid-release: agent-device's transport error, not "unreachable" by name.
    expect(await withClient(new Error("Retry command. If this persists, verify the remote daemon URL")).release(handle)).toEqual({ released: false, unreachable: true });
    expect(await withClient(new Error("session not active")).release(handle)).toEqual({ released: false });
  });
  it("passes a guard's refusal of an upload through as its own code and text", () => {
    const e = fromAgentDeviceError({ code: "COMMAND_FAILED", message: 'Upload failed: {"error":{"code":"FORBIDDEN","message":"Refused: this token is limited to interaction, screenshots, and install is not one of them."}}' }, "install");
    expect(e.code).toBe("FORBIDDEN");
    expect(e.message).toBe("install failed: Refused: this token is limited to interaction, screenshots, and install is not one of them.");
  });
  it("reports a lease whose device the worker forgot (restart mid-lease) as lost, with the fix", () => {
    const e = fromAgentDeviceError({ code: "INVALID_ARGS", message: "refused: simlock picks the device" }, "inspect");
    expect(e.code).toBe("LEASE_LOST");
    expect(e.hint).toMatch(/lease again/);
  });
  // MOCKED agent-device client answering a stop the way 0.21.36 does for an Android recording of four chunks.
  it("passes on the video length and the warning of a recording that came back in several parts", async () => {
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "local", runId: "r", clientId: "c" } } as never;
    const warning = "Android screenrecord encodes a frame only when the screen changes, so this video ends at the last frame it encoded: it covers 520 s of the 553 s recording window.";
    const stop = {
      outPath: "/tmp/rec.mp4",
      durationMs: 553_000,
      capturedDurationMs: 519_900,
      chunks: [1, 2, 3, 4].map((index) => ({ index, path: index === 1 ? "/tmp/rec.mp4" : `/tmp/rec.part-00${index}.mp4` })),
      warning,
    };
    const answers: unknown[] = [stop, { outPath: "/tmp/short.mp4", durationMs: 9_000 }];
    const p = new (class extends SimlockProvider {
      protected override agentClient() {
        return { recording: { record: async () => answers.shift() } } as never;
      }
    })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    expect(await p.stopRecording(handle)).toEqual({ path: "/tmp/rec.mp4", durationMs: 553_000, capturedDurationMs: 519_900, warning, extraPaths: ["/tmp/rec.part-002.mp4", "/tmp/rec.part-003.mp4", "/tmp/rec.part-004.mp4"] });
    expect(await p.stopRecording(handle)).toEqual({ path: "/tmp/short.mp4", durationMs: 9_000, extraPaths: [] });
  });
  // MOCKED agent-device client that saves a stopped recording the way 0.22.15 does over http: the first
  // file where the stop names it, else in the working directory under its base name; every further part
  // in the working directory under its base name.
  it("leaves a recording, and each part of a long one, at the path it was started with", async () => {
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "local", runId: "r", clientId: "c" } } as never;
    const workdir = await mkdtemp(join(tmpdir(), "td-rec-workdir-"));
    const out = await mkdtemp(join(tmpdir(), "td-rec-out-"));
    let parts = 1;
    let name = "";
    const p = new (class extends SimlockProvider {
      protected override agentClient() {
        return {
          recording: {
            record: async (o: { action: string; path?: string }) => {
              if (o.action === "start") return ((name = basename(o.path!)), { outPath: o.path });
              const files = Array.from({ length: parts }, (_, i) => join(workdir, i === 0 ? name : name.replace(/\.mp4$/, `.part-00${i + 1}.mp4`)));
              if (o.path) files[0] = o.path;
              for (const file of files) await writeFile(file, "video", { mode: 0o600 });
              return { outPath: files[0], durationMs: 9_000, ...(parts > 1 ? { chunks: files.map((path, i) => ({ index: i + 1, path })) } : {}) };
            },
          },
        } as never;
      }
    })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });

    const short = await p.startRecording(handle, join(out, "short.mp4"));
    expect(await p.stopRecording(handle, short.token)).toEqual({ path: join(out, "short.mp4"), durationMs: 9_000, extraPaths: [] });

    parts = 3;
    const long = await p.startRecording(handle, join(out, "long.mp4"));
    expect(await p.stopRecording(handle, long.token)).toEqual({ path: join(out, "long.mp4"), durationMs: 9_000, extraPaths: [join(out, "long.part-002.mp4"), join(out, "long.part-003.mp4")] });

    expect((await readdir(out)).sort()).toEqual(["long.mp4", "long.part-002.mp4", "long.part-003.mp4", "short.mp4"]);
    expect(await readdir(workdir)).toEqual([]);
  });

  it("reads a filled field back and fills it slower when characters were dropped (#58)", async () => {
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "ios:mobile:U", tenant: "local", runId: "r", clientId: "c" } } as never;
    const make = (shown: string[]) => {
      const delays: Array<number | undefined> = [];
      const p = new (class extends SimlockProvider {
        protected override agentClient() {
          return { interactions: { fill: async (o: { delayMs?: number }) => (delays.push(o.delayMs), { message: "filled" }) } } as never;
        }
        override async inspect() {
          return { elements: [{ ref: "@e8", role: "text-view", label: "Code", identifier: "settings_code_field", value: shown.shift() ?? "" }], truncated: false, warnings: [] };
        }
      })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
      return { p, delays };
    };
    const text = "WRONGCODE1 Für Elise 2026";
    const fixed = make(["WRONGCOE1 FDr Elise 026", text]);
    const r = await fixed.p.typeText(handle, text, { kind: "id", id: "settings_code_field" });
    expect(fixed.delays).toEqual([undefined, 80]);
    expect(r.message).toMatch(/with 80 ms between keystrokes/);
    const never = make(["WRONGCOE1", "WRONGCOE1", "WRONGCOE1"]);
    await expect(never.p.typeText(handle, text, { kind: "id", id: "settings_code_field" })).rejects.toThrow(/The field reads "WRONGCOE1"/);
    expect(never.delays).toEqual([undefined, 80, 150]);
    const asked = make(["WRONGCOE1"]);
    await expect(asked.p.typeText(handle, text, { kind: "id", id: "settings_code_field" }, { delayMs: 40 })).rejects.toThrow(/even at 40 ms/);
  });

  // MOCKED agent-device client: a snapshot with or without a focused field, a keyboard status, and a
  // type call that is recorded.
  const androidWith = (nodes: Array<Record<string, unknown>> | Error, appBundleId = "com.measify.pianolune", keyboard: Record<string, unknown> | Error = { visible: false }) => {
    const typed: string[] = [];
    const keyboardCalls: unknown[] = [];
    const p = new (class extends SimlockProvider {
      protected override agentClient() {
        return {
          capture: { snapshot: async () => (nodes instanceof Error ? Promise.reject(nodes) : { nodes, appBundleId }) },
          command: { keyboard: async (o: unknown) => (keyboardCalls.push(o), keyboard instanceof Error ? Promise.reject(keyboard) : { platform: "android", action: "status", ...keyboard }) },
          interactions: { type: async (o: { text: string }) => (typed.push(o.text), {}) },
        } as never;
      }
    })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    return { p, typed, keyboardCalls };
  };
  const androidHandle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "local", runId: "r", clientId: "c" } } as never;

  it("a swipe's reply names the finger's direction first, then what agent-device said of the scroll it sent (MOCKED client)", async () => {
    const scrolled: Array<Record<string, unknown>> = [];
    const swipes = (reply: Record<string, unknown>) =>
      new (class extends SimlockProvider {
        protected override agentClient() {
          return { interactions: { scroll: async (o: Record<string, unknown>) => (scrolled.push(o), reply) } } as never;
        }
      })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    // agent-device names the scroll, the way the content goes: the other word than the one the caller gave.
    const up = await swipes({ message: "Sent a scroll down. Movement was not verified." }).swipe(androidHandle, { kind: "direction", direction: "up" });
    expect(up.message).toBe("Swiped up: Sent a scroll down. Movement was not verified.");
    expect((await swipes({ message: "Scrolled right by 0.5" }).swipe(androidHandle, { kind: "direction", direction: "left", amount: 0.5 })).message).toBe("Swiped left: Scrolled right by 0.5");
    expect((await swipes({}).swipe(androidHandle, { kind: "direction", direction: "down" })).message).toBe("Swiped down");
    // What a swipe does is as it was: a finger going up is a scroll down.
    expect(scrolled.map((o) => [o["direction"], o["amount"]])).toEqual([["down", undefined], ["right", 0.5], ["up", undefined]]);
  });

  it("refuses to type with no target when no field has focus, with a hint to pass one (#72, MOCKED client)", async () => {
    const unfocused = androidWith([
      { ref: "e1", type: "android.widget.EditText", placeholder: "Your code", focused: false, editable: true },
      { ref: "e2", type: "android.widget.Button", label: "Apply", focused: false },
    ]);
    await expect(unfocused.p.typeText(androidHandle, "N2 field")).rejects.toMatchObject({ code: "ELEMENT_NOT_FOUND", hint: expect.stringMatching(/--text.*into_text/) });
    expect(unfocused.typed).toEqual([]);
  });

  it("refuses when the snapshot carries no focus flags at all, as agent-device's Android snapshot does for an unfocused field (#72 reopen, MOCKED client)", async () => {
    // The field run's "Have a code?" sheet: agent-device sets `focused` only when true, so no node has the key.
    const sheet = [
      { ref: "e1", type: "android.widget.TextView", label: "Have a code?" },
      { ref: "e3", type: "android.widget.EditText", editable: true },
      { ref: "e4", type: "android.widget.Button", label: "Apply" },
    ];
    const noFlags = androidWith(sheet);
    await expect(noFlags.p.typeText(androidHandle, "N2 field 2026 Für Elise")).rejects.toMatchObject({ code: "ELEMENT_NOT_FOUND", message: "No text field has focus, so nothing was typed" });
    expect(noFlags.typed).toEqual([]);
    expect(noFlags.keyboardCalls).toEqual([expect.objectContaining({ action: "status" })]);
    // The keyboard status cannot be read: the snapshot's answer stands.
    const noStatus = androidWith(sheet, undefined, new Error("dumpsys timed out"));
    await expect(noStatus.p.typeText(androidHandle, "abc")).rejects.toMatchObject({ code: "ELEMENT_NOT_FOUND" });
    // The keyboard is up: some view takes text that the snapshot did not mark, so typing goes ahead.
    const keyboardUp = androidWith(sheet, undefined, { visible: true, inputOwner: "app" });
    await keyboardUp.p.typeText(androidHandle, "abc");
    expect(keyboardUp.typed).toEqual(["abc"]);
  });

  it("types with no target into the focused field, and when the snapshot cannot tell (#72, MOCKED client)", async () => {
    // After a targeted fill the field shows [focused]: only that node carries the flag.
    const focused = androidWith([{ ref: "e1", type: "android.widget.EditText", focused: true }, { ref: "e2", type: "android.widget.Button" }]);
    expect((await focused.p.typeText(androidHandle, "abc")).message).toMatch(/Typed 3 characters/);
    expect(focused.typed).toEqual(["abc"]);
    expect(focused.keyboardCalls).toEqual([]);
    // No text field on screen (a game canvas, a custom view): it cannot tell, so it types.
    const noField = androidWith([{ ref: "e1", type: "android.view.View", label: "Play" }]);
    await noField.p.typeText(androidHandle, "abc");
    expect(noField.typed).toEqual(["abc"]);
    const failed = androidWith(new Error("snapshot helper busy"));
    await failed.p.typeText(androidHandle, "abc");
    expect(failed.typed).toEqual(["abc"]);
  });

  it("reads focus from snapshot nodes (#72)", () => {
    expect(editableFocus([{ type: "android.widget.EditText", focused: true }])).toBe(true);
    expect(editableFocus([{ type: "android.view.View", focused: true, editable: true }])).toBe(true);
    expect(editableFocus([{ type: "android.widget.EditText", focused: false }])).toBe(false);
    expect(editableFocus([{ type: "android.widget.Button", focused: true, editable: false }])).toBe(false);
    expect(editableFocus([{ type: "android.view.View", focused: true }])).toBeUndefined();
    // The real Android snapshot: no `focused` key unless true (#72 reopen).
    expect(editableFocus([{ type: "android.widget.EditText" }])).toBe(false);
    expect(editableFocus([{ type: "android.view.View", editable: true }, { type: "android.widget.Button" }])).toBe(false);
    expect(editableFocus([{ type: "android.widget.EditText", editable: false }])).toBeUndefined();
    expect(editableFocus([{ type: "android.widget.Button" }])).toBeUndefined();
    expect(editableFocus([])).toBeUndefined();
  });

  it("drops agent-device's TextView doubt once the field reads back the text (#82)", () => {
    const doubt = 'fill target label="Your code" resolved to "android.widget.TextView", attempting fill anyway.';
    expect(withoutFillTargetDoubt({ ok: true, message: "Filled 18 chars", warning: doubt })).toEqual({ ok: true, message: "Filled 18 chars" });
    expect(withoutFillTargetDoubt({ ok: true, message: "m", warning: `${doubt} New screen opened.` }).warning).toBe("New screen opened.");
    expect(withoutFillTargetDoubt({ ok: true, message: "m", warning: "Other" }).warning).toBe("Other");
  });

  it("keeps the TextView doubt when the field cannot be read back, and drops it when it can (#82, MOCKED client)", async () => {
    const doubt = 'fill target label="Your code" resolved to "android.widget.TextView", attempting fill anyway.';
    const make = (value: string | undefined) =>
      new (class extends SimlockProvider {
        protected override agentClient() {
          return { interactions: { fill: async () => ({ message: "Filled 18 chars", warning: doubt }) } } as never;
        }
        override async inspect() {
          const field = value === undefined ? { ref: "@e3", role: "secure-text-field", label: "Your code" } : { ref: "@e3", role: "text-field", label: "Your code", value };
          return { elements: [field], truncated: false, warnings: [] };
        }
      })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    const read = await make("MCP into Für Elise").typeText(androidHandle, "MCP into Für Elise", { kind: "text", text: "Your code" });
    expect(read.warning).toBeUndefined();
    const unread = await make(undefined).typeText(androidHandle, "MCP into Für Elise", { kind: "text", text: "Your code" });
    expect(unread.warning).toBe(doubt);
  });

  // MOCKED client: a fill that is recorded and a screen with one field.
  const typedInto = (field: Record<string, unknown>) => {
    let fills = 0;
    const p = new (class extends SimlockProvider {
      protected override agentClient() {
        return { interactions: { fill: async () => (fills++, { message: "filled" }) } } as never;
      }
      override async inspect() {
        return { elements: [{ ref: "@e4", ...field }], truncated: false, warnings: [] } as never;
      }
    })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    return { p, fills: () => fills };
  };

  it("does not read a password field whose label is its bullets as empty; an empty one, and a plain field labelled with a marker, are still read (MOCKED client)", async () => {
    // A filled Android password field: its label is its bullets and it gives no value.
    const bullets = typedInto({ role: "text-field", label: "••••••••", secure: true });
    expect((await bullets.p.typeText(androidHandle, "hunter2!", { kind: "text", text: "••••••••" })).message).toBe("filled");
    expect(bullets.fills()).toBe(1);
    const failure = (made: ReturnType<typeof typedInto>, text: string) =>
      made.p.typeText(androidHandle, "hunter2!", { kind: "text", text }).then(
        () => undefined,
        (e: TapdanceError) => e,
      );
    // An empty Android password field that shows its hint: no value either, so the fill did not land.
    const empty = typedInto({ role: "text-field", label: "Password", secure: true });
    const notLanded = await failure(empty, "Password");
    expect(notLanded).toMatchObject({ code: "DEVICE_ERROR", message: expect.stringMatching(/^The field reads "", not the 8 characters typed/), details: { fieldNow: "" } });
    expect(empty.fills()).toBe(3);
    expect(JSON.stringify({ ...notLanded, message: notLanded!.message })).not.toContain("hunter2!");
    // A field that is not a password field and is labelled with a required marker alone.
    for (const field of [{ role: "text-field", label: "*", secure: false }, { role: "text-field", label: "•" }]) {
      const marker = typedInto(field);
      expect((await failure(marker, field.label))?.message, field.label).toMatch(/^The field reads ""/);
      expect(marker.fills()).toBe(3);
    }
  });

  it("keeps the typed text out of the error when the field is secure, and in it otherwise (MOCKED client)", async () => {
    const failure = (field: Record<string, unknown>) =>
      typedInto(field).p.typeText(androidHandle, "hunter2!", { kind: "id", id: "field" }).then(
        () => undefined,
        (e: TapdanceError) => e,
      );
    const secure = await failure({ role: "text-field", identifier: "field", label: "Password", value: "Enter password", secure: true });
    expect(secure).toMatchObject({ code: "DEVICE_ERROR", message: expect.stringMatching(/^The field reads "Enter password", not the 8 characters typed/), details: { fieldNow: "Enter password" } });
    expect(JSON.stringify({ ...secure, message: secure!.message })).not.toContain("hunter2!");
    const plain = await failure({ role: "text-field", identifier: "field", label: "Name", value: "Enter name" });
    expect(plain!.details).toEqual({ typed: "hunter2!", fieldNow: "Enter name" });
  });

  // MOCKED client: a fill that is recorded, and a snapshot of one node as agent-device gives it, before `toUiElement`,
  // with a generation for its refs as real snapshots have.
  const typedIntoNode = (node: Record<string, unknown>) => {
    let fills = 0;
    const p = new (class extends SimlockProvider {
      protected override agentClient() {
        return {
          capture: { snapshot: async () => ({ nodes: [{ ref: "e4", ...node }], appBundleId: "dev.tapdance.demo", refsGeneration: 4 }) },
          interactions: { fill: async () => (fills++, { message: "filled" }) },
        } as never;
      }
    })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    const type = (handle: never, text: string, target: ElementTarget) =>
      p.typeText(handle, text, target).then(
        (r) => r.message,
        (e: TapdanceError) => e,
      );
    return { p, type, fills: () => fills };
  };
  // agent-device's Android snapshot: a field's label is its text and its value repeats it; an empty field
  // that shows its hint has the hint as its label and "" as its value (read in its code, 0.22.15).
  const androidField = { type: "android.widget.EditText", kind: "text-field", identifier: "dev.tapdance.demo:id/email", editable: true, password: false, placeholder: "Email" };

  it("reads back a plain Android field whose text is its label: the text, not \"\"; an empty field showing its hint still reads \"\" (MOCKED client)", async () => {
    // The field holds what was typed: the first fill is enough.
    const same = typedIntoNode({ ...androidField, label: "ab cd", value: "ab cd", hintShowing: false });
    expect(await same.type(androidHandle, "ab cd", { kind: "text", text: "ab cd" })).toBe("filled");
    expect(same.fills()).toBe(1);
    // The same when the field is found again by its id.
    expect(await same.type(androidHandle, "ab cd", { kind: "id", id: "dev.tapdance.demo:id/email" })).toBe("filled");
    expect(same.fills()).toBe(2);
    // What `inspect` answers is as it was: the value that repeats the label is left out.
    expect((await same.p.inspect(androidHandle, { interactiveOnly: false })).elements).toEqual([
      { ref: "@e4-s4", role: "text-field", label: "ab cd", identifier: "dev.tapdance.demo:id/email", placeholder: "Email", editable: true, secure: false },
    ]);
    // The field holds other text than was typed: the error says what it holds.
    const other = typedIntoNode({ ...androidField, label: "old text", value: "old text", hintShowing: false });
    const wrong = await other.type(androidHandle, "ab cd", { kind: "id", id: "dev.tapdance.demo:id/email" });
    expect(wrong).toMatchObject({ code: "DEVICE_ERROR", message: expect.stringMatching(/^The field reads "old text", not the 5 characters typed/), details: { typed: "ab cd", fieldNow: "old text" } });
    expect(other.fills()).toBe(3);
    // The fill did not land: the field is empty and shows its hint.
    const empty = typedIntoNode({ ...androidField, label: "Email", value: "", hintShowing: true });
    for (const target of [{ kind: "text", text: "Email" }, { kind: "id", id: "dev.tapdance.demo:id/email" }] as ElementTarget[]) {
      expect(await empty.type(androidHandle, "ab cd", target), target.kind).toMatchObject({ code: "DEVICE_ERROR", message: expect.stringMatching(/^The field reads "", not the 5 characters typed/), details: { fieldNow: "" } });
    }
    expect(empty.fills()).toBe(6);
  });

  it("the password fields read back as before from agent-device's nodes, and iOS reads a value that repeats the label as before (MOCKED client)", async () => {
    const password = { ...androidField, identifier: "dev.tapdance.demo:id/password", password: true, placeholder: "Password" };
    // Filled: its bullets are its label and its value. Hidden text, so the fill is not read back.
    const bullets = typedIntoNode({ ...password, label: "••••••••", value: "••••••••", hintShowing: false });
    expect(await bullets.type(androidHandle, "hunter2!", { kind: "text", text: "••••••••" })).toBe("filled");
    expect(bullets.fills()).toBe(1);
    // Empty, showing its hint: the fill did not land, and the typed text stays out of the error.
    const empty = typedIntoNode({ ...password, label: "Password", value: "", hintShowing: true });
    const notLanded = await empty.type(androidHandle, "hunter2!", { kind: "text", text: "Password" });
    expect(notLanded).toMatchObject({ code: "DEVICE_ERROR", message: expect.stringMatching(/^The field reads "", not the 8 characters typed/), details: { fieldNow: "" } });
    expect(JSON.stringify({ ...(notLanded as TapdanceError), message: (notLanded as TapdanceError).message })).not.toContain("hunter2!");
    // iOS: an empty search field gives its placeholder as its label and as its value. It still reads "".
    const iosHandle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "ios:mobile:U", tenant: "local", runId: "r", clientId: "c" } } as never;
    const search = typedIntoNode({ type: "SearchField", kind: "search", label: "Search", value: "Search", placeholder: "Search", editable: true });
    expect(await search.type(iosHandle, "tapdance", { kind: "text", text: "Search" })).toMatchObject({ code: "DEVICE_ERROR", message: expect.stringMatching(/^The field reads "", not the 8 characters typed/) });
    expect(search.fills()).toBe(3);
  });

  it("refuses the app_switcher key on iOS and names what works; Android sends it as before (MOCKED client)", async () => {
    const sent: unknown[] = [];
    const p = new (class extends SimlockProvider {
      protected override agentClient() {
        return { command: { appSwitcher: async (o: unknown) => (sent.push(o), { message: "Opened app switcher" }) } } as never;
      }
    })({ kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" });
    const iosHandle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "ios", deviceId: "U", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "ios:mobile:U", tenant: "local", runId: "r", clientId: "c" } } as never;
    await expect(p.pressKey(iosHandle, "app_switcher")).rejects.toMatchObject({ code: "NOT_SUPPORTED", message: expect.stringMatching(/app switcher/i), hint: expect.stringMatching(/home.*launch_app/) });
    expect(sent).toEqual([]);
    expect(await p.pressKey(androidHandle, "app_switcher")).toMatchObject({ ok: true, message: "Opened app switcher" });
    expect(sent).toHaveLength(1);
  });

  it("names the timeout that fired when doctor cannot reach Simlock (#82)", () => {
    expect(triesNote("Cannot reach Simlock at https://h:4720: Connect Timeout Error (attempted address: h:4720, timeout: 10000ms)")).toBe("two tries, each gave up connecting after 10 s");
    expect(triesNote("Cannot reach Simlock at https://h:4720: The operation was aborted due to timeout")).toBe("two tries, each given 15 s");
    expect(triesNote("Cannot reach Simlock at http://h:1: connect ECONNREFUSED")).toBe("two tries");
  });

  it("searches a log dump with a filter and says how much matched (#82)", () => {
    const dump = ["--------- beginning of main", "11-03 22:04:01.100  100  100 I ActivityManager: Start proc", "11-03 22:04:02.200  100  100 E ActivityManager: ANR in com.android.systemui", "11-03 22:06:49.643  200  200 D App: tick"].join("\n");
    const anr = toLogResult("logcat", dump, 50, { contains: "anr IN" });
    expect(anr.lines).toEqual(["11-03 22:04:02.200  100  100 E ActivityManager: ANR in com.android.systemui"]);
    expect(anr.source).toBe("logcat, 1 of 4 lines matched (log kept since 22:04:01)");
    expect(anr.filtered).toBe(true);
    expect(toLogResult("logcat", dump, 50, { contains: "ActivityManager", level: "error" }).lines).toHaveLength(1);
    expect(toLogResult("logcat", dump, 1, { contains: "ActivityManager" })).toMatchObject({ truncated: true, lines: [expect.stringContaining("ANR")] });
    expect(toLogResult("logcat", dump, 2)).toMatchObject({ source: "logcat", lines: [expect.stringContaining("ANR"), expect.stringContaining("tick")], truncated: true });
  });

  it("matches log levels by the line's own level, not by \"default\" or an I-level exception frame (#106)", () => {
    const lines = [
      "11-04 21:04:39.730 10549 10549 W NearbyMediums: Failed to retrieve default NfcAdapter, NFC is unsupported.",
      "11-04 21:04:39.814 10549 10601 I NearbyMediums: WifiNetwork defaultNetworkCallback onAvailable netId:100",
      "11-04 21:04:41.164 10549 10652 W herk    : Primes not initialized, returning default (no-op) Primes instance",
      "11-04 21:04:42.000 10549 10549 I NearbyMediums: \tat android.os.Parcel.createExceptionOrNull(Parcel.java:3011)",
      "11-04 21:04:43.000 10549 10549 E App     : request failed",
      "11-04 21:04:44.000 10549 10549 E AndroidRuntime: FATAL EXCEPTION: main",
      "11-04 21:04:45.000   900   900 F libc    : Fatal signal 11 (SIGSEGV)",
      "F/DEBUG   (  900): backtrace:",
      "E/Brief   (  901): brief error",
      "2026-11-04 21:04:46.123 Df MyApp[123:456] using default settings",
      "2026-11-04 21:04:46.124 Df MyApp[123:456] network error: offline",
      "2026-11-04 21:04:46.125 F  MyApp[123:456] assertion",
      "2026-11-04 21:04:46.126 E  MyApp[123:456] something went wrong",
    ];
    const keep = (level: "error" | "fault") => toLogResult("log", lines.join("\n"), 100, { level }).lines;
    expect(keep("fault")).toEqual([lines[5], lines[6], lines[7], lines[11]]);
    expect(keep("error")).toEqual([lines[4], lines[5], lines[6], lines[7], lines[8], lines[10], lines[11], lines[12]]);
  });

  it("does not read \"faulted in\" or \"faulting\" (an element loaded on demand) as a fault", () => {
    // What XCTest writes in the app's own process each time the driver reads the screen.
    const lines = [
      "2026-12-14 17:13:53.500 Df TapdanceDemo[85493:f50545] [com.apple.dt.xctest:Default] Returning faulting root node. Data source will be attached when needed on MT.",
      "2026-12-14 17:13:53.501 Df TapdanceDemo[85493:f50520] [com.apple.dt.xctest:Default] App element pid: 85493 (App element pid: 85493) faulted in {",
      "2026-12-14 17:13:53.600 Df TapdanceDemo[85493:f50520] Segmentation fault: 11",
    ];
    const keep = (level: "error" | "fault") => toLogResult("log", lines.join("\n"), 100, { level }).lines;
    expect(keep("fault")).toEqual([lines[2]]);
    expect(keep("error")).toEqual([lines[2]]);
  });

  it("names the launcher, not the session's app, when the launcher's elements fill the screen (#73, MOCKED client)", async () => {
    const launcher = androidWith([
      { ref: "e1", type: "android.view.View", identifier: "com.google.android.apps.nexuslauncher:id/workspace" },
      { ref: "e2", type: "android.widget.TextView", label: "Play Store", identifier: "com.google.android.apps.nexuslauncher:id/icon" },
      { ref: "e3", type: "android.widget.TextView", label: "Gmail", bundleId: "com.google.android.apps.nexuslauncher" },
      { ref: "e4", type: "android.view.View", identifier: "com.android.systemui:id/clock" },
    ]);
    const screen = await launcher.p.inspect(androidHandle);
    expect(screen.app).toBe("com.google.android.apps.nexuslauncher");
    expect(screen.warnings[0]).toMatch(/not the session's app com\.measify\.pianolune/);
    const inApp = androidWith([
      { ref: "e1", type: "android.widget.EditText", identifier: "com.measify.pianolune:id/code" },
      { ref: "e2", type: "android.view.View", identifier: "com.android.systemui:id/clock" },
      { ref: "e3", type: "android.view.View", identifier: "com.android.systemui:id/battery" },
    ]);
    const own = await inApp.p.inspect(androidHandle);
    expect(own.app).toBe("com.measify.pianolune");
    expect(own.warnings).toEqual([]);
    // A Compose screen with no ids at all keeps the session's app.
    expect((await androidWith([{ ref: "e1", type: "android.view.View", label: "Play" }]).p.inspect(androidHandle)).app).toBe("com.measify.pianolune");
  });

  it("picks the front app from element packages (#73)", () => {
    expect(frontApp([{ identifier: "com.a.launcher:id/x" }, { identifier: "com.a.launcher:id/y" }, { identifier: "com.b.app:id/z" }], "com.c.session")).toBe("com.a.launcher");
    expect(frontApp([{ identifier: "com.a.launcher:id/x" }, { identifier: "com.c.session:id/z" }], "com.c.session")).toBe("com.c.session");
    expect(frontApp([{ identifier: "android:id/content" }, { bundleId: "com.google.android.inputmethod.latin" }, { identifier: "com.android.systemui:id/clock" }], "com.c.session")).toBe("com.c.session");
    expect(frontApp([], undefined)).toBeUndefined();
  });

  it("retries a rotation the device was slow to confirm, then trusts the screen's shape (#65)", async () => {
    const { runDeviceOperation } = await import("./device-operations.js");
    const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554" } as never;
    const slow = { code: "COMMAND_FAILED", message: "orientation landscape-left could not confirm the display rotation: adb timed out after 1ms" };
    let calls = 0;
    const flaky = { command: { orientation: async () => { if (++calls < 3) throw slow; return {}; } }, capture: { snapshot: async () => ({}) } };
    const r = await runDeviceOperation({ client: flaky as never, scope: {}, exec: (async () => ({ exitCode: 0, stdout: "", stderr: "" })) as never, local: true }, handle, { kind: "setting", change: { name: "orientation", value: "landscape" } });
    expect(r.message).toBe("Rotated to landscape-left");
    expect(calls).toBe(3);
    const neverConfirms = { command: { orientation: async () => { throw slow; } }, capture: { snapshot: async () => ({ viewport: { width: 2400, height: 1080 } }) } };
    const turned = await runDeviceOperation({ client: neverConfirms as never, scope: {}, exec: (async () => ({ exitCode: 0, stdout: "", stderr: "" })) as never, local: true }, handle, { kind: "setting", change: { name: "orientation", value: "landscape" } });
    expect(turned.message).toMatch(/slow to confirm; the screen is landscape/);
    // The Pixel launcher never rotates: say so instead of a timeout; a locked app gets the reason.
    const portraitScreen = { command: { orientation: async () => { throw slow; } }, capture: { snapshot: async () => ({ viewport: { width: 1080, height: 2400 } }) } };
    const focused = (pkg: string) => (async () => ({ exitCode: 0, stdout: `  mCurrentFocus=Window{abc u0 ${pkg}/${pkg}.Main}\n`, stderr: "" })) as never;
    const home = await runDeviceOperation({ client: portraitScreen as never, scope: {}, exec: focused("com.google.android.apps.nexuslauncher"), local: true }, handle, { kind: "setting", change: { name: "orientation", value: "landscape" } });
    expect(home.message).toMatch(/Home Screen \(com.google.android.apps.nexuslauncher\) does not rotate, and Android may drop the turn/);
    await expect(runDeviceOperation({ client: portraitScreen as never, scope: {}, exec: focused("com.example.portraitonly"), local: true }, handle, { kind: "setting", change: { name: "orientation", value: "landscape" } })).rejects.toMatchObject({ message: expect.stringMatching(/com.example.portraitonly stays portrait/), details: { reason: "app-keeps-orientation" } });
    // agent-device 0.22.15 waits for the turn itself and says so in other words: one try, then the same two answers.
    let tries = 0;
    const unturned = { command: { orientation: async () => { tries += 1; throw { code: "COMMAND_FAILED", message: "orientation landscape-left did not take effect: the display still reports rotation 0 after 15000ms" }; } }, capture: { snapshot: async () => ({ viewport: { width: 1080, height: 2400 } }) } };
    const homeNow = await runDeviceOperation({ client: unturned as never, scope: {}, exec: focused("com.google.android.apps.nexuslauncher"), local: true }, handle, { kind: "setting", change: { name: "orientation", value: "landscape" } });
    expect(homeNow.message).toMatch(/Home Screen \(com.google.android.apps.nexuslauncher\) does not rotate/);
    tries = 0;
    await expect(runDeviceOperation({ client: unturned as never, scope: {}, exec: focused("com.example.portraitonly"), local: true }, handle, { kind: "setting", change: { name: "orientation", value: "landscape" } })).rejects.toMatchObject({ code: "DEVICE_ERROR", message: expect.stringMatching(/com.example.portraitonly stays portrait/), details: { reason: "app-keeps-orientation" } });
    expect(tries).toBe(1);
  }, 40_000);
  it("filters iOS logs by the app's executable, without case (#59)", () => {
    const plist = `{\n    "com.measify.pianolune" =     {\n        ApplicationType = User;\n        CFBundleDisplayName = Pianolune;\n        CFBundleExecutable = Pianolune;\n    };\n}`;
    expect(parseSimctlApps(plist)).toEqual([{ bundleId: "com.measify.pianolune", name: "Pianolune", executable: "Pianolune", user: true }]);
    expect(iosAppPredicate("com.measify.pianolune", "Pianolune")).toBe('subsystem BEGINSWITH "com.measify.pianolune" OR process ==[c] "Pianolune"');
    expect(iosAppPredicate("com.measify.pianolune")).toContain('process ==[c] "pianolune"');
    expect(iosAppPredicate("com.x", 'bad"name')).toContain('process ==[c] "x"');
  });
  it("taps an iOS switch row at its toggle, not its label (#58)", () => {
    expect(switchKnobPoint({ x: 0, y: 136, width: 402, height: 48 })).toEqual({ x: 360, y: 160 });
  });
});

describe("iOS on a host that is not a Mac", () => {
  it("is never expected from a Linux worker, and still expected from a Mac or an unknown host", async () => {
    const { iosNeedsMac } = await import("./provider.js");
    expect(iosNeedsMac("ios", "linux")).toBe(true);
    expect(iosNeedsMac("ios", "darwin")).toBe(false);
    expect(iosNeedsMac("ios", "macOS")).toBe(false);
    expect(iosNeedsMac("ios", undefined)).toBe(false);
    expect(iosNeedsMac("android", "linux")).toBe(false);
  });
});

describe("Android install refusals", () => {
  it("says to uninstall when a build is signed with another key (CI debug keys differ per run)", async () => {
    const { fromAgentDeviceError } = await import("./agent-device-errors.js");
    const adb = "Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package com.measify.pianolune signatures do not match newer version; ignoring!]";
    expect(fromAgentDeviceError({ code: "COMMAND_FAILED", message: adb }, "install").hint).toMatch(/app uninstall/);
    expect(fromAgentDeviceError({ code: "COMMAND_FAILED", message: adb }, "install").details).toMatchObject({ reason: "INSTALL_SIGNATURE" });
  });

  it("names the real package, and only its reader's syntax, in a downgrade hint (#89)", async () => {
    const { installRefusal, installRefusalHint, withInstallHintFor } = await import("./agent-device-errors.js");
    const { TapdanceError } = await import("@tapdance/core");
    const adb = "adb: failed to install app.apk: Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected: Update version code 2 is older than current 3]";
    expect(installRefusal(adb)).toBe("INSTALL_DOWNGRADE");
    const both = installRefusalHint("INSTALL_DOWNGRADE", "com.measify.pianolune");
    expect(both).toContain('MCP uninstall_app {app_id: "com.measify.pianolune"}');
    expect(both).toContain("`tapdance app uninstall com.measify.pianolune`");
    expect(both).not.toContain("<appId>");
    const fromGuard = new TapdanceError("DEVICE_ERROR", "Installing the APK failed", { hint: both, details: { reason: "INSTALL_DOWNGRADE", appId: "com.measify.pianolune" } });
    const mcp = withInstallHintFor(fromGuard, "mcp") as InstanceType<typeof TapdanceError>;
    expect(mcp.hint).toContain('uninstall_app {app_id: "com.measify.pianolune"}');
    expect(mcp.hint).not.toContain("tapdance");
    expect(mcp).toMatchObject({ code: "DEVICE_ERROR", message: "Installing the APK failed", details: { appId: "com.measify.pianolune" } });
    const cli = withInstallHintFor(fromGuard, "cli") as InstanceType<typeof TapdanceError>;
    expect(cli.hint).toContain("`tapdance app uninstall com.measify.pianolune`");
    expect(cli.hint).not.toContain("uninstall_app");
    // Without a package name the MCP hint points at list_apps instead of a placeholder.
    expect((withInstallHintFor(new TapdanceError("DEVICE_ERROR", "x", { details: { reason: "INSTALL_DOWNGRADE" } }), "mcp") as InstanceType<typeof TapdanceError>).hint).toContain("list_apps");
    // Other errors pass through untouched.
    const other = new TapdanceError("AUTH_FAILED", "git clone failed", { hint: "h", details: { reason: "GIT_AUTH" } });
    expect(withInstallHintFor(other, "mcp")).toBe(other);
  });
});

describe("leases on a slow or just-started host (#79, #92, #94, #101, #102; MOCKED agent-device client and Simlock HTTP)", () => {
  const SETTLED = "1\ncpu  100 0 0 900 0 0 0 0 0 0\n  mCurrentFocus=Window{1 u0 com.google.android.apps.nexuslauncher/.Launcher}\n";
  const CALMER = "1\ncpu  110 0 0 990 0 0 0 0 0 0\n  mCurrentFocus=Window{1 u0 com.google.android.apps.nexuslauncher/.Launcher}\n";
  /** A provider whose agent-device client, Simlock HTTP and device exec are fakes. */
  function fakeHost(o: {
    allocate: (p: { leaseId: string }) => Promise<unknown>;
    status?: (leaseId: string | undefined) => unknown;
    probes?: string[];
    dumpsys?: string;
    press?: (p: Record<string, unknown>) => Promise<unknown>;
    snapshot?: () => Promise<unknown>;
    warmUpTimeoutMs?: number;
    catalog?: unknown;
    options?: SimlockProviderOptions;
    /** Called for each lease.release the provider sends. */
    release?: () => void;
  }) {
    let leaseId: string | undefined;
    const pressed: Array<Record<string, unknown>> = [];
    const calls: string[] = [];
    const probes = [...(o.probes ?? [SETTLED, CALMER])];
    // Once the scripted answers run out, the guest stays calm: 10 % busy per read.
    let calmReads = 0;
    const nextProbe = () => {
      if (probes.length > 0) return probes.shift()!;
      calmReads++;
      return `1\ncpu  ${1000 + calmReads * 10} 0 0 ${10_000 + calmReads * 90} 0 0 0 0 0 0\n  mCurrentFocus=Window{1 u0 com.google.android.apps.nexuslauncher/.Launcher}\n`;
    };
    const client = {
      leases: {
        allocate: async (p: { leaseId: string }) => {
          leaseId = p.leaseId;
          return o.allocate(p);
        },
        release: async () => (o.release?.(), { released: true }),
      },
      sessions: { close: async () => ({}) },
      apps: { open: async () => ({}) },
      interactions: { press: async (p: Record<string, unknown>) => (pressed.push(p), o.press ? o.press(p) : {}) },
      capture: { snapshot: async () => (calls.push("snapshot"), (o.snapshot ?? (async () => ({ nodes: [] })))()) },
    };
    const fetchImpl = (async (url: string) => {
      const path = new URL(url).pathname;
      if (path === "/v1/status") return new Response(JSON.stringify(o.status?.(leaseId) ?? { devices: [], leases: [] }), { status: 200 });
      if (path === "/v1/catalog" && o.catalog !== undefined) return new Response(JSON.stringify(o.catalog), { status: 200 });
      return new Response(JSON.stringify({ lease: { id: leaseId } }), { status: 200 });
    }) as typeof fetch;
    const p = new (class extends SimlockProvider {
      protected override staleRecordRetryMs = 5;
      protected override queuePollMs = 10;
      protected override sessionLimitRetryMs = 5;
      protected override settleIntervalMs = 5;
      protected override warmUpTimeoutMs = o.warmUpTimeoutMs ?? 20_000;
      protected override leaseClient() {
        return client as never;
      }
      protected override agentClient() {
        return client as never;
      }
      protected override async execOn(_h: unknown, _tool: string, args: string[]) {
        if (args[1]?.startsWith("getprop")) return (calls.push("probe"), { exitCode: 0, stdout: nextProbe(), stderr: "" });
        return { exitCode: 0, stdout: o.dumpsys ?? "", stderr: "" };
      }
    })({ kind: "remote", baseUrl: "https://host.example:4720", token: "t", tenant: "t", runId: "r", clientId: "c", source: "test" }, o.options ?? {}, fetchImpl);
    return { p, pressed, calls };
  }
  const granted = { leaseId: "x", deviceKey: "android:mobile:emulator-5554", device: { model: "Pixel 8", osVersion: "34" } };
  const request = { platform: "android" as const, ttlMs: 60_000 };
  const androidHandle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554", physical: false, providerData: { baseUrl: "https://host.example:4720", agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "t", runId: "r", clientId: "c" } } as never;

  it("asks again while the host offers a device that is not running, then leases (#94)", async () => {
    let calls = 0;
    const { p } = fakeHost({
      allocate: async (a) => {
        if (++calls < 3) throw { code: "DEVICE_NOT_FOUND", message: "No Android device with serial emulator-5586" };
        return { ...granted, leaseId: a.leaseId };
      },
    });
    const progress: string[] = [];
    const handle = await p.lease("s", request, { onProgress: (m) => progress.push(m) });
    expect(calls).toBe(3);
    expect(handle.deviceId).toBe("emulator-5554");
    expect(progress.filter((m) => /not running \(its records are stale/.test(m))).toHaveLength(2);
  });

  it("gives up with a hint that says the host just started, not to check selectors (#94)", async () => {
    const { p } = fakeHost({ allocate: async () => Promise.reject({ code: "DEVICE_NOT_FOUND", message: "No Android device with serial emulator-5586" }) });
    await expect(p.lease("s", { ...request, waitTimeoutMs: 1 })).rejects.toMatchObject({
      code: "DEVICE_UNAVAILABLE",
      retryable: true,
      hint: expect.stringMatching(/about a minute after the host \(re\)starts/),
      details: expect.objectContaining({ reason: "STALE_DEVICE_RECORD" }),
    });
    // Any other refusal is not retried.
    let calls = 0;
    const other = fakeHost({ allocate: async () => (calls++, Promise.reject({ code: "INVALID_ARGS", message: "refused by simlock: unknown model Pixel 99" })) });
    await expect(other.p.lease("s", request)).rejects.toMatchObject({ code: "DEVICE_UNAVAILABLE" });
    expect(calls).toBe(1);
  });

  // What a worker guard at its session limit answers, as the device client hands it on: the guard's
  // sentence, and the mark from the answer's `error.data.details`.
  const FULL = "This worker allows 1 session(s) at a time; another lease is running (release it first, or the host owner raises limits.maxSessions in ~/.tapdance/worker/policy.json and restarts the guard)";
  const full = () => Promise.reject({ code: "COMMAND_FAILED", message: FULL, details: { reason: "SESSION_LIMIT" } });

  it("waits for a free session while a worker guard is at its session limit, asking again with the same lease id, then leases", async () => {
    const asked: string[] = [];
    const { p } = fakeHost({ allocate: async (a) => (asked.push(a.leaseId), asked.length < 3 ? full() : { ...granted, leaseId: a.leaseId }) });
    const progress: string[] = [];
    const handle = await p.lease("s", { ...request, waitTimeoutMs: 5_000 }, { onProgress: (m) => progress.push(m) });
    expect(handle.deviceId).toBe("emulator-5554");
    expect(asked).toHaveLength(3);
    expect(new Set(asked).size).toBe(1);
    expect(progress.filter((m) => /^Waiting for a free session on the host \(its session limit is reached\); asking again every \d+ s \(\d+ s\)$/.test(m))).toHaveLength(1);
    // One request line, not one per ask.
    expect(progress.filter((m) => m.startsWith("Requesting "))).toHaveLength(1);
  });

  it("when the wait runs out a full guard's refusal is the error it was; no wait, no mark or the option off asks once", async () => {
    const was = { code: "DEVICE_ERROR", message: `lease failed: ${FULL}`, retryable: false };
    let calls = 0;
    const waited = fakeHost({ allocate: async () => (calls++, full()) });
    await expect(waited.p.lease("s", { ...request, waitTimeoutMs: 60 })).rejects.toMatchObject(was);
    expect(calls).toBeGreaterThan(1);
    // `--wait 0` (no waitTimeoutMs): refused at once.
    calls = 0;
    await expect(waited.p.lease("s", request)).rejects.toMatchObject(was);
    expect(calls).toBe(1);
    // A guard that sends no mark: the same sentence is not waited for.
    calls = 0;
    const unmarked = fakeHost({ allocate: async () => (calls++, Promise.reject({ code: "COMMAND_FAILED", message: FULL })) });
    await expect(unmarked.p.lease("s", { ...request, waitTimeoutMs: 5_000 })).rejects.toMatchObject(was);
    expect(calls).toBe(1);
    // The guard's other refusals of a lease are not waited for either.
    for (const message of ["This host is powering off (its owner's cost guard) and takes no new leases", "Lease id already in use"]) {
      calls = 0;
      const other = fakeHost({ allocate: async () => (calls++, Promise.reject({ code: "COMMAND_FAILED", message })) });
      await expect(other.p.lease("s", { ...request, waitTimeoutMs: 5_000 })).rejects.toMatchObject({ message: `lease failed: ${message}` });
      expect(calls).toBe(1);
    }
    // Tapdance Cloud's provider turns the wait off: one ask, the same error.
    calls = 0;
    const off = fakeHost({ allocate: async () => (calls++, full()), options: { waitForSession: false } });
    await expect(off.p.lease("s", { ...request, waitTimeoutMs: 5_000 })).rejects.toMatchObject(was);
    expect(calls).toBe(1);
  });

  it("when the wait ends at a full guard: between two asks the next ask is not sent and the lease ends as the guard's refusal, a refusal that comes late is that refusal too, and an ask cut off while it was open is the timeout it was", async () => {
    const was = { code: "DEVICE_ERROR", message: `lease failed: ${FULL}`, retryable: false };
    const timeout = { code: "TIMEOUT", retryable: true, message: "No device was granted within 0 s; the request was withdrawn" };
    const cutOff = () => Promise.reject(new DOMException("This operation was aborted", "AbortError"));
    const signalOf = (a: unknown) => (a as { signal?: AbortSignal }).signal!;
    // Resolves once the wait's signal has fired (at once when it already has).
    const waitEnded = (signal: AbortSignal) => (signal.aborted ? Promise.resolve() : new Promise<void>((r) => signal.addEventListener("abort", () => r(), { once: true })));

    // The wait ends while the lease sleeps between two asks. To make that certain, the sleep that
    // follows the first refusal is made longer than the whole wait: the progress line is printed
    // after the lease has decided to sleep and before it sleeps.
    let calls = 0;
    let released = 0;
    const between = fakeHost({ allocate: async (a) => (calls++, signalOf(a).aborted ? cutOff() : full()), release: () => released++ });
    const sleepPastTheWait = (m: string) => {
      if (m.startsWith("Waiting for a free session")) (between.p as unknown as { sessionLimitRetryMs: number }).sessionLimitRetryMs = 150;
    };
    await expect(between.p.lease("s", { ...request, waitTimeoutMs: 100 }, { onProgress: sleepPastTheWait })).rejects.toMatchObject(was);
    // The ask after the sleep was not sent.
    expect(calls).toBe(1);
    // The lease id it asked with is withdrawn, as after any wait that ended.
    expect(released).toBe(1);

    // The second ask is still open when the wait ends. A refusal that then arrives is the guard's
    // refusal. An ask that is cut off, as the device client does with a request whose signal fired,
    // may have been let through by the guard and be waiting for a device: the timeout.
    for (const [second, outcome] of [[full, was], [cutOff, timeout]] as const) {
      calls = 0;
      released = 0;
      const host = fakeHost({
        allocate: async (a) => {
          if (++calls === 1) return full();
          await waitEnded(signalOf(a));
          return second();
        },
        release: () => released++,
      });
      await expect(host.p.lease("s", { ...request, waitTimeoutMs: 100 })).rejects.toMatchObject(outcome);
      expect(calls).toBe(2);
      expect(released).toBe(1);
    }

    // A wait that ends with no answer from a full guard is the timeout it was.
    released = 0;
    const silent = fakeHost({ allocate: async (a) => (await waitEnded(signalOf(a)), cutOff()), release: () => released++ });
    await expect(silent.p.lease("s", { ...request, waitTimeoutMs: 100 })).rejects.toMatchObject(timeout);
    expect(released).toBe(1);
  });

  it("says whether a spare is ready and where a waiting request stands (#92)", async () => {
    const { p } = fakeHost({
      allocate: async (a) => (await new Promise((r) => setTimeout(r, 80)), { ...granted, leaseId: a.leaseId }),
      status: (id) => ({ devices: [], leases: [], capacity: { android: { warm: 0 } }, warmPool: { enabled: true, targets: [] }, waiting: id ? [{ id: "w1", requesterId: id, stage: "starting" }] : [] }),
    });
    const progress: string[] = [];
    await p.lease("s", request, { onProgress: (m) => progress.push(m) });
    expect(progress[0]).toMatch(/no device of this kind exists yet, so one is copied from the host.s saved one \(seconds\) or, the first time, made and booted: a first boot can take a few minutes/);
    expect(progress.some((m) => /^Starting a device for this lease .*\(\d+ s\)$/.test(m))).toBe(true);
    // Said once per stage, not on every poll.
    expect(progress.filter((m) => m.startsWith("Starting a device")).length).toBe(1);
  });

  it("names a ready spare instead of warning that a device may take minutes (#92)", async () => {
    const { spareNote, describeWaiting } = await import("./provider.js");
    const status = { devices: [], leases: [], capacity: { android: { warm: 1 } }, warmPool: { targets: [{ platform: "android", model: "Pixel 8", osVersion: "34", ready: 1 }] } };
    expect(spareNote(status, { platform: "android" })).toBe("a warm spare is ready");
    expect(spareNote(status, { platform: "android", device: "pixel 8" })).toBe("a warm spare is ready");
    expect(spareNote(status, { platform: "android", device: "Pixel 9" })).toMatch(/no device of this kind exists yet/);
    expect(spareNote({ ...status, warmPool: { targets: [{ platform: "android", model: "Pixel 8", ready: 0, booting: 1 }] }, capacity: {} }, { platform: "android" })).toMatch(/a spare is booting/);
    expect(spareNote(undefined, { platform: "android" })).toBe("queues if busy; starting a device usually takes under a minute, longer on a first boot");
    // The ready spare must be of the requested image tag (#112).
    const play = { devices: [], leases: [], capacity: { android: { warm: 1 } }, warmPool: { targets: [{ platform: "android", model: "Pixel 8", osVersion: "34", ready: 1 }] } };
    expect(spareNote(play, { platform: "android", imageTag: "google_apis" })).toMatch(/no device of this kind exists yet/);
    const tagged = { ...play, warmPool: { targets: [{ platform: "android", model: "Pixel 8", osVersion: "34", imageTag: "google_apis", ready: 1 }] } };
    expect(spareNote(tagged, { platform: "android", imageTag: "google_apis", osVersion: "34" })).toBe("a warm spare is ready");
    expect(spareNote(tagged, { platform: "android" })).toMatch(/no device of this kind exists yet/);
    // Simlock's bare warm count is not a ready spare of another kind.
    expect(spareNote({ devices: [], leases: [], capacity: { android: { warm: 1 } }, warmPool: { targets: [] } }, { platform: "android" })).toMatch(/no device of this kind exists yet/);
    expect(spareNote({ devices: [], leases: [], capacity: { android: { warm: 1 } } }, { platform: "android" })).toBe("a warm spare is ready");
    expect(spareNote({ devices: [], leases: [], capacity: { android: { warm: 1 } } }, { platform: "android", imageTag: "google_apis" })).toMatch(/no device of this kind exists yet/);
    expect(describeWaiting({ stage: "queued", queuePosition: 2, reason: "full" })).toBe("Queued for a device (position 2, every slot is busy)");
    expect(describeWaiting(undefined)).toBeUndefined();
    expect(describeWaiting({ stage: "reclaiming" })).toMatch(/released device of this kind to be removed, then a fresh copy starts/);
    expect(describeWaiting({ stage: "installing" })).toBe("Installing a missing runtime on a worker for this lease");
  });

  it("says a released device is replaced by a fresh copy instead of warning about minutes (#117, Simlock 0.6; fake status)", async () => {
    const { spareNote } = await import("./provider.js");
    const empty = { leases: [], capacity: { android: { warm: 0 } }, warmPool: { enabled: true, targets: [{ platform: "android", model: "Pixel 8", osVersion: "34", imageTag: "google_apis", ready: 0 }] } };
    const device = (state: string, spec: Record<string, unknown> = {}) => ({ id: "d1", state, spec: { platform: "android", model: "Pixel 8", osVersion: "34", imageTag: "google_apis", physical: false, ...spec } });
    const req = { platform: "android" as const, osVersion: "34", imageTag: "google_apis" };
    // Right after a release Simlock 0.6 removes the emulator; the next lease gets a fresh copy of the
    // kind's seed, booted from its snapshot.
    expect(spareNote({ ...empty, devices: [device("reclaiming")] }, req)).toBe("a released device is being removed and a fresh copy of this kind starts from its snapshot: usually under a minute");
    expect(spareNote({ ...empty, devices: [device("reclaiming")] }, req)).not.toMatch(/few minutes/);
    // A free device of that kind is a ready spare even when the warm pool counts none.
    expect(spareNote({ ...empty, devices: [device("ready")] }, req)).toBe("a warm spare is ready");
    expect(spareNote({ ...empty, devices: [device("provisioning")] }, req)).toMatch(/a spare is booting/);
    expect(spareNote({ ...empty, devices: [device("shutdown")] }, req)).toBe("a stopped device of this kind will start: usually under a minute, longer on a first boot");
    // Only a host with no device of this kind needs a first boot: the long-wait text.
    expect(spareNote({ ...empty, devices: [] }, req)).toMatch(/no device of this kind exists yet.*a first boot can take a few minutes/);
    expect(spareNote({ ...empty, devices: [device("reclaiming", { imageTag: undefined })] }, req)).toMatch(/no device of this kind exists yet/);
    expect(spareNote({ ...empty, devices: [device("reclaiming", { model: "Pixel 9" })] }, { ...req, device: "Pixel 8" })).toMatch(/no device of this kind exists yet/);
    expect(spareNote({ ...empty, devices: [device("leased")] }, req)).toMatch(/^every device of this kind is busy/);
    // iOS is the same in Simlock 0.6: a released simulator is deleted and a fresh copy is cloned.
    const ios = { id: "s1", state: "reclaiming", spec: { platform: "ios", model: "iPhone 16", osVersion: "18.5", physical: false } };
    expect(spareNote({ devices: [ios], leases: [] }, { platform: "ios" })).toBe("a released device is being removed and a fresh copy of this kind starts from its snapshot: usually under a minute");
    // With no device listed, the kind may still have a seed (Simlock deletes devices at release).
    expect(spareNote({ ...empty, devices: [] }, req)).toMatch(/copied from the host's saved one \(seconds\)/);
    // Through a worker guard the list holds only the client's own devices: no claim about the host.
    expect(spareNote({ ...empty, devices: [], devicesScope: "held" }, req)).toBe("no spare is ready, so a device has to start: usually under a minute, longer on a first boot");
  });

  it("on a host with both images, a lease without a tag asks for google_apis at the default API level, and says so (#112; fake catalog)", async () => {
    const catalog = {
      platforms: [
        {
          platform: "android",
          models: ["Pixel 8", "Pixel 9"],
          runtimes: ["34", "35"],
          defaultRuntime: "34",
          images: [
            { runtime: "34", tag: "google_apis", abi: "x86_64" },
            { runtime: "34", tag: "google_apis_playstore", abi: "x86_64" },
            { runtime: "35", tag: "google_apis", abi: "x86_64" },
          ],
        },
      ],
    };
    const sent: Array<Record<string, unknown>> = [];
    const { p } = fakeHost({
      catalog,
      allocate: async (a) => (sent.push(a as Record<string, unknown>), { ...granted, leaseId: a.leaseId }),
      // The ready spare is the old untagged (Play) kind: not claimed as ready for this request.
      status: () => ({ devices: [], leases: [], capacity: { android: { warm: 1 } }, warmPool: { targets: [{ platform: "android", model: "Pixel 8", osVersion: "34", ready: 1 }] } }),
    });
    const progress: string[] = [];
    await p.lease("s", request, { onProgress: (m) => progress.push(m) });
    expect(sent[0]).toMatchObject({ imageTag: "google_apis", osVersion: "34" });
    expect(progress[0]).toMatch(/^Using the google_apis image \(this host also has google_apis_playstore.*\), API 34, the host's default$/);
    expect(progress[1]).toMatch(/no device of this kind exists yet/);

    // An explicit tag without --os keeps the default API level instead of the newest (35).
    sent.length = 0;
    await p.lease("s", { ...request, imageTag: "google_apis" });
    expect(sent[0]).toMatchObject({ imageTag: "google_apis", osVersion: "34" });
    // A request that names its OS, or asks for Play, is sent as given (only google_apis exists at 35).
    sent.length = 0;
    await p.lease("s", { ...request, osVersion: "35" });
    expect(sent[0]).toMatchObject({ osVersion: "35" });
    expect(sent[0]?.["imageTag"]).toBeUndefined();
    sent.length = 0;
    await p.lease("s", { ...request, imageTag: "google_apis_playstore", osVersion: "34" });
    expect(sent[0]).toMatchObject({ imageTag: "google_apis_playstore", osVersion: "34" });
  });

  it("leaves the request alone on a host with one kind of image, or when the catalog cannot be read (#112; fake catalog)", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const one = { platforms: [{ platform: "android", defaultRuntime: "34", images: [{ runtime: "34", tag: "google_apis_playstore", abi: "x86_64" }] }] };
    const { p } = fakeHost({ catalog: one, allocate: async (a) => (sent.push(a as Record<string, unknown>), { ...granted, leaseId: a.leaseId }) });
    await p.lease("s", request);
    expect(sent[0]?.["imageTag"]).toBeUndefined();
    expect(sent[0]?.["osVersion"]).toBeUndefined();
    // No catalog route (an older endpoint): the fake answers something else.
    const other = fakeHost({ allocate: async (a) => (sent.push(a as Record<string, unknown>), { ...granted, leaseId: a.leaseId }) });
    await other.p.lease("s", request);
    expect(sent[1]?.["imageTag"]).toBeUndefined();
  });

  it("waits for a busy guest, answers a System UI ANR with Wait, and hands it out (#79)", async () => {
    const ANR = "1\ncpu  0 0 0 0 0 0 0 0 0 0\n  mCurrentFocus=Window{4f u0 Application Not Responding: com.android.systemui}\n";
    const { p, pressed } = fakeHost({ allocate: async (a) => ({ ...granted, leaseId: a.leaseId }), probes: [ANR, SETTLED, CALMER] });
    const progress: string[] = [];
    const handle = await p.lease("s", request, { onProgress: (m) => progress.push(m) });
    expect(pressed).toEqual([expect.objectContaining({ selector: 'id="android:id/aerr_wait"' })]);
    expect(progress.some((m) => /System UI isn't responding" dialog with Wait/.test(m))).toBe(true);
    expect(handle.notices).toBeUndefined();
  }, 15_000);

  it("checks the CPU only as long as the request's settleMs, and not at all for 0 (session.settleSeconds)", async () => {
    // A guest that stays 99 % busy.
    const busy = Array.from({ length: 2000 }, (_, i) => `1\ncpu  ${i * 1000} 0 0 ${i * 10} 0 0 0 0 0 0\n  mCurrentFocus=Window{1 u0 com.google.android.apps.nexuslauncher/.Launcher}\n`);
    const short = fakeHost({ allocate: async (a) => ({ ...granted, leaseId: a.leaseId }), probes: [...busy] });
    const handle = await short.p.lease("s", { ...request, settleMs: 40 });
    expect(handle.notices?.[0]).toMatch(/still busy with its start-up work .*guest CPU 99 %.*raise session\.settleSeconds/);
    expect(short.calls.filter((c) => c === "probe").length).toBeLessThan(40);
    // 0: one read (booted, nothing in front), no notice, and the warm-up still runs.
    const off = fakeHost({ allocate: async (a) => ({ ...granted, leaseId: a.leaseId }), probes: [...busy] });
    const quick = await off.p.lease("s", { ...request, settleMs: 0 });
    expect(quick.notices).toBeUndefined();
    expect(off.calls.filter((c) => c === "probe")).toHaveLength(1);
    expect(off.calls).toContain("snapshot");
    // 0 still answers an "isn't responding" dialog with Wait.
    const ANR = "1\ncpu  0 0 0 0 0 0 0 0 0 0\n  mCurrentFocus=Window{4f u0 Application Not Responding: com.android.systemui}\n";
    const dialog = fakeHost({ allocate: async (a) => ({ ...granted, leaseId: a.leaseId }), probes: [ANR, ...busy] });
    await dialog.p.lease("s", { ...request, settleMs: 0 });
    expect(dialog.pressed).toEqual([expect.objectContaining({ selector: 'id="android:id/aerr_wait"' })]);
  });

  it("hands a guest busy from the start out early and says so before the warm-up ends (#101, field run 2d)", async () => {
    // A guest that stays 99 % busy, and a warm-up read that takes a while.
    const busy = Array.from({ length: 2000 }, (_, i) => `1\ncpu  ${i * 1000} 0 0 ${i * 10} 0 0 0 0 0 0\n  mCurrentFocus=Window{1 u0 com.google.android.apps.nexuslauncher/.Launcher}\n`);
    const events: string[] = [];
    const { p, calls } = fakeHost({
      allocate: async (a) => ({ ...granted, leaseId: a.leaseId }),
      probes: [...busy],
      snapshot: async () => {
        await new Promise((r) => setTimeout(r, 150));
        events.push("warm-up read done");
        return { nodes: [] };
      },
    });
    const handle = await p.lease("s", { ...request, settleMs: 15_000 }, { onNotice: (n) => events.push(`notice: ${n.slice(0, 41)}`), onProgress: () => undefined });
    // The early busy exit: four probes (three readings), not a 15 s check.
    expect(calls.filter((c) => c === "probe")).toHaveLength(4);
    expect(handle.notices?.[0]).toMatch(/still busy with its start-up work/);
    expect(events).toEqual(["notice: The device is still busy with its start-u", "warm-up read done"]);
  });

  it("warms agent-device's snapshot helper alongside the settle wait, so the agent's first inspect works (#102, field run 2d)", async () => {
    // The helper fails its first start on a restored spare, as on every warm lease of the N2 run.
    let snapshots = 0;
    const { p, calls } = fakeHost({
      allocate: async (a) => ({ ...granted, leaseId: a.leaseId }),
      snapshot: async () => {
        if (++snapshots === 1) throw new Error("Android snapshot helper failed: INSTRUMENTATION_FAILED");
        return { nodes: [{ ref: "e1", label: "Settings" }] };
      },
    });
    await p.lease("s", request);
    // The warm-up starts once the first probe reads the guest ready and runs during the CPU check:
    // a failed read and one more after the back-off.
    expect(calls.filter((c) => c === "snapshot")).toHaveLength(2);
    expect(calls.indexOf("snapshot")).toBeGreaterThan(calls.indexOf("probe"));
    expect(calls.indexOf("snapshot")).toBeLessThan(calls.lastIndexOf("probe"));
    // The agent's first inspect then reads the screen at once.
    const screen = await p.inspect(androidHandle);
    expect(snapshots).toBe(3);
    expect(screen.elements.map((e) => e.label)).toEqual(["Settings"]);
  });

  it("never fails or holds up a lease over the warm-up (#102)", async () => {
    // A helper that keeps failing, another error, and a read that never answers: the lease stands.
    const failing = fakeHost({ allocate: async (a) => ({ ...granted, leaseId: a.leaseId }), snapshot: async () => Promise.reject(new Error("INSTRUMENTATION_FAILED")) });
    const handle = await failing.p.lease("s", request);
    expect(handle.deviceId).toBe("emulator-5554");
    expect(failing.calls.filter((c) => c === "snapshot")).toHaveLength(2);
    const other = fakeHost({ allocate: async (a) => ({ ...granted, leaseId: a.leaseId }), snapshot: async () => Promise.reject(new Error("device offline")) });
    await expect(other.p.lease("s", request)).resolves.toMatchObject({ deviceId: "emulator-5554" });
    expect(other.calls.filter((c) => c === "snapshot")).toHaveLength(1);
    const hung = fakeHost({ allocate: async (a) => ({ ...granted, leaseId: a.leaseId }), snapshot: () => new Promise(() => undefined), warmUpTimeoutMs: 20 });
    await expect(hung.p.lease("s", request)).resolves.toMatchObject({ deviceId: "emulator-5554" });
    // A helper that keeps failing slowly: the whole warm-up (both reads and the pause) stays within
    // its bound, not one bound per read.
    const slow = fakeHost({
      allocate: async (a) => ({ ...granted, leaseId: a.leaseId }),
      snapshot: () => new Promise((_, reject) => setTimeout(() => reject(new Error("INSTRUMENTATION_FAILED")), 300)),
      warmUpTimeoutMs: 400,
    });
    const started = Date.now();
    await slow.p.lease("s", request);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(slow.calls.filter((c) => c === "snapshot")).toHaveLength(1);
  });

  it("reports an ANR dialog from inspect, launch and a missed tap instead of a plain miss (#80)", async () => {
    const nodes = [
      { ref: "e1", label: "System UI isn't responding", identifier: "android:id/alertTitle" },
      { ref: "e2", label: "Close app", identifier: "android:id/aerr_close" },
      { ref: "e3", label: "Wait", identifier: "android:id/aerr_wait" },
    ];
    const { p } = fakeHost({
      allocate: async () => granted,
      dumpsys: "  mCurrentFocus=Window{4f u0 Application Not Responding: com.android.systemui}\n",
      snapshot: async () => ({ nodes, appBundleId: "com.measify.pianolune", warnings: ["A system surface (notification shade, quick settings, or another system overlay) covers the app"] }),
      press: async () => Promise.reject({ code: "COMMAND_FAILED", message: 'Selector did not match: label="Let me try"' }),
    });
    const screen = await p.inspect(androidHandle);
    expect(screen.app).toBe("android");
    expect(screen.warnings).toHaveLength(1);
    expect(screen.warnings[0]).toMatch(/"System UI isn't responding" covers the screen.*aerr_wait/);
    const launched = await p.launchApp(androidHandle, "com.measify.pianolune");
    expect(launched).toMatchObject({ ok: true, message: expect.stringMatching(/system dialog is in front/), warning: expect.stringMatching(/Wait/) });
    await expect(p.tap(androidHandle, { kind: "text", text: "Let me try" })).rejects.toMatchObject({
      code: "ELEMENT_NOT_FOUND",
      message: expect.stringMatching(/a system dialog "System UI isn't responding" is in front/),
      hint: expect.stringMatching(/aerr_wait/),
    });
  });

  // MOCKED agent-device client: only which taps carry the notice is under test.
  it("a tap by a ref with no snapshot suffix says that it was matched on the current screen", async () => {
    const { p, pressed } = fakeHost({ allocate: async () => granted, press: async () => ({ message: "Tapped @e3" }) });
    const said = "@e3 has no snapshot suffix, so it was matched on the current screen. A ref without the suffix is accepted only right after an inspect, and is not checked against the screen it came from. Use the ref as inspect prints it (@e3-s…).";
    expect(await p.tap(androidHandle, { kind: "ref", ref: "e3" })).toMatchObject({ ok: true, message: "Tapped @e3", warning: said });
    expect((await p.tap(androidHandle, { kind: "ref", ref: "@e3" })).warning).toBe(said);
    expect((await p.tap(androidHandle, parseTarget({ ref: "@e3-s4" }))).warning).toBeUndefined();
    // The suffix written the earlier way reaches agent-device in the form it takes.
    expect((await p.tap(androidHandle, parseTarget({ ref: "@e3~s4" }))).warning).toBeUndefined();
    expect((await p.tap(androidHandle, { kind: "ref", ref: "@e3~s4" })).warning).toBeUndefined();
    expect((await p.tap(androidHandle, { kind: "text", text: "Next" })).warning).toBeUndefined();
    expect(pressed.map((c) => c["ref"])).toEqual(["@e3", "@e3", "@e3-s4", "@e3-s4", "@e3-s4", undefined]);
  });
});

describe("reading the screen when agent-device's helper fails, and what a miss shows (phone-harness ideas, MOCKED client and adb)", () => {
  const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "local", runId: "r", clientId: "c" } } as never;
  const conn = { kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" } as const;
  const dump = '<?xml version="1.0"?><hierarchy rotation="0"><node index="0" text="Let me try" resource-id="" class="android.widget.Button" package="com.measify.pianolune" clickable="true" enabled="true" bounds="[42,2169][1038,2295]" /></hierarchy>';
  const make = (snapshots: Array<Error | Record<string, unknown>>, adb: { stdout: string; exitCode?: number } | Error = { stdout: dump }) => {
    let reads = 0;
    const execs: string[][] = [];
    const p = new (class extends SimlockProvider {
      protected override agentClient() {
        return {
          capture: { snapshot: async () => { const s = snapshots[Math.min(reads++, snapshots.length - 1)]!; if (s instanceof Error) throw s; return s; } },
          interactions: { press: async () => { throw Object.assign(new Error("Selector did not match: id=\"buy\""), { code: "SELECTOR_NOT_FOUND" }); } },
        } as never;
      }
      protected override async execOn(_h: never, _tool: "adb" | "simctl", args: string[]) {
        execs.push(args);
        if (adb instanceof Error) throw adb;
        // The focused-window read for a system dialog answers with an ordinary app window.
        if (args.includes("window")) return { exitCode: 0, stdout: "mCurrentFocus=Window{1 u0 com.measify.pianolune/.MainActivity}", stderr: "" };
        return { exitCode: adb.exitCode ?? 0, stdout: adb.stdout, stderr: "" };
      }
    })(conn);
    return { p, execs, reads: () => reads };
  };
  const flake = new Error("Android snapshot helper failed: INSTRUMENTATION_FAILED");

  it("backs off and reads again while the helper is starting", async () => {
    vi.useFakeTimers();
    try {
      const t = make([flake, flake, { nodes: [{ ref: "e1", type: "android.widget.Button", label: "Let me try" }], appBundleId: "com.measify.pianolune" }]);
      const pending = t.p.inspect(handle);
      await vi.advanceTimersByTimeAsync(5000);
      const screen = await pending;
      expect(t.reads()).toBe(3);
      expect(screen.source).toBeUndefined();
      expect(screen.elements.map((e) => e.label)).toEqual(["Let me try"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("falls back to a uiautomator dump, marked as such, when the helper keeps failing; fails with the helper's error when the dump fails too", async () => {
    vi.useFakeTimers();
    try {
      const t = make([flake]);
      const pending = t.p.inspect(handle);
      await vi.advanceTimersByTimeAsync(5000);
      const screen = await pending;
      expect(t.reads()).toBe(4);
      expect(screen.source).toBe("uiautomator");
      expect(screen.warnings[0]).toMatch(/uiautomator dump.*refs cannot be tapped/);
      expect(screen.elements.some((e) => e.label === "Let me try")).toBe(true);
      const both = make([flake], { stdout: "ERROR: could not get idle state" });
      const failing = both.p.inspect(handle).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await failing).toMatchObject({ message: expect.stringMatching(/INSTRUMENTATION_FAILED/) });
      // Other failures are not retried.
      const other = make([new Error("device offline")]);
      await expect(other.p.inspect(handle)).rejects.toThrow(/device offline/);
      expect(other.reads()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a tap whose target is missing names what is on screen", async () => {
    const t = make([{ nodes: [{ ref: "e1", label: "Start free trial" }, { ref: "e2", label: "Restore purchases" }, { ref: "e3", label: "Start free trial" }, { ref: "e4", label: "" }], appBundleId: "com.measify.pianolune" }]);
    const error = await t.p.tap(handle, { kind: "id", id: "buy" }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "ELEMENT_NOT_FOUND", message: expect.stringMatching(/On screen: "Start free trial", "Restore purchases"$/), details: { visible: ["Start free trial", "Restore purchases"] } });
  });

  it("caps and shortens the list it shows", async () => {
    const { visibleLabels, describeVisible } = await import("./provider.js");
    const labels = visibleLabels(Array.from({ length: 40 }, (_, i) => ({ label: `Row ${i} ${"x".repeat(i === 0 ? 50 : 1)}` })));
    expect(labels).toHaveLength(30);
    expect(labels[0]).toHaveLength(40);
    expect(describeVisible(labels)).toMatch(/and 18 more \(details\.visible\)$/);
  });
});

describe("hints name only what a Tapdance reader can run (#108)", () => {
  // agent-device's own hints, as the field run saw them.
  const elementHint = 'Selector text/label values match exactly (quote multi-word values: text="Sign in"). Run snapshot -i to see current elements and refs, or use find <text> for contains matching.';
  const debugHint = "Retry with --debug and inspect diagnostics log for details.";
  const ambiguousHint = "Multiple candidates matched. Narrow the query or pass an exact identifier.";

  it("drops the sentences of a backend hint that name agent-device's CLI and keeps plain advice", () => {
    expect(readerHint(elementHint)).toBe('Selector text/label values match exactly (quote multi-word values: text="Sign in").');
    expect(readerHint(debugHint)).toBeUndefined();
    expect(readerHint(ambiguousHint)).toBe(ambiguousHint);
    expect(readerHint("Re-check the target with snapshot -i and fill the element it reports.")).toBeUndefined();
    expect(readerHint(undefined)).toBeUndefined();
  });

  it("maps a miss, a failed command and an ambiguous tap without agent-device syntax", () => {
    const miss = fromAgentDeviceError({ code: "SELECTOR_NOT_FOUND", message: 'Selector did not match: text="No such button"', details: { hint: elementHint } }, 'tap "No such button"');
    expect(miss.hint).toContain("inspect_screen");
    expect(miss.hint).not.toMatch(BACKEND_SYNTAX);
    const failed = fromAgentDeviceError({ code: "COMMAND_FAILED", message: "Android helper could not launch the application", details: { hint: debugHint } }, "launch com.x");
    expect(failed.hint ?? "").not.toMatch(BACKEND_SYNTAX);
    const ambiguous = fromAgentDeviceError({ code: "AMBIGUOUS_MATCH", message: "find matched 2 elements", details: { hint: ambiguousHint } }, "tap");
    expect(ambiguous.hint).toBe(ambiguousHint);
  });
});

describe("launch right after clear_app_data (#107, MOCKED agent-device client and adb)", () => {
  const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "local", runId: "r", clientId: "c" } } as never;
  const conn = { kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" } as const;
  const APP = "com.measify.pianolune";
  const inApp = `  mCurrentFocus=Window{1 u0 ${APP}/${APP}.MainActivity}\n  mFocusedApp=ActivityRecord{2 u0 ${APP}/.MainActivity t12}\n`;
  const starting = `  mCurrentFocus=null\n  mFocusedApp=ActivityRecord{2 u0 ${APP}/.MainActivity t12}\n`;
  const launcher = "  mCurrentFocus=Window{1 u0 com.google.android.apps.nexuslauncher/.Launcher}\n";
  const helperStall = { code: "COMMAND_FAILED", message: "Android helper could not launch the application", details: { hint: "Retry with --debug and inspect diagnostics log for details." } };
  const make = (opens: Array<unknown>, windows: string[]) => {
    let opened = 0;
    let looked = 0;
    const p = new (class extends SimlockProvider {
      protected override agentClient() {
        return {
          apps: {
            open: async () => {
              const r = opens[Math.min(opened++, opens.length - 1)];
              if (r) throw r;
              return {};
            },
          },
        } as never;
      }
      protected override async execOn(_h: never, _tool: "adb" | "simctl", args: string[]) {
        if (args.includes("window")) return { exitCode: 0, stdout: windows[Math.min(looked++, windows.length - 1)]!, stderr: "" };
        return { exitCode: 0, stdout: "", stderr: "" };
      }
    })(conn);
    return { p, opens: () => opened };
  };
  const run = async <T,>(work: () => Promise<T>): Promise<T> => {
    vi.useFakeTimers();
    try {
      const pending = work();
      pending.catch(() => undefined);
      await vi.advanceTimersByTimeAsync(20_000);
      return await pending;
    } finally {
      vi.useRealTimers();
    }
  };

  it("reads the focused app from either focus line", () => {
    expect(appInFront(inApp, APP)).toBe(true);
    expect(appInFront(starting, APP)).toBe(true);
    expect(appInFront(launcher, APP)).toBe(false);
  });

  it("reports success when the helper failed but the app is in front", async () => {
    const t = make([helperStall], [starting]);
    const r = await run(() => t.p.launchApp(handle, APP));
    expect(r).toMatchObject({ ok: true, message: `Launched ${APP}`, warning: expect.stringMatching(/is in front: it launched/) });
    expect(t.opens()).toBe(1);
  });

  it("opens once more when the app is not in front yet, and succeeds", async () => {
    const t = make([{ code: "COMMAND_FAILED", message: "Android snapshot helper session request timed out" }, undefined], [launcher]);
    const r = await run(() => t.p.launchApp(handle, APP));
    expect(r).toMatchObject({ ok: true, warning: expect.stringMatching(/second one worked/) });
    expect(t.opens()).toBe(2);
  });

  it("fails after the second try with a hint a Tapdance reader can follow", async () => {
    const t = make([helperStall, helperStall], [launcher]);
    const error = (await run(() => t.p.launchApp(handle, APP).catch((e: unknown) => e))) as TapdanceError;
    expect(error).toMatchObject({ code: "DEVICE_ERROR", message: expect.stringMatching(/could not launch/) });
    expect(error.hint).toMatch(/inspect_screen/);
    expect(error.hint).not.toMatch(BACKEND_SYNTAX);
    expect(t.opens()).toBe(2);
  });

  it("does not retry a failure that is not the helper's", async () => {
    const t = make([{ code: "APP_NOT_INSTALLED", message: "Application com.measify.pianolune not found" }], [inApp]);
    await expect(t.p.launchApp(handle, APP)).rejects.toMatchObject({ code: "APP_NOT_INSTALLED" });
    expect(t.opens()).toBe(1);
  });
});

// Mocked transport: a gateway answering an agent token (no operator token), like Simlock 0.5.0's
// agent-role /v1/status, which lists its workers with capabilities and capacity but without leases.
describe("doctor on a gateway with an agent token", () => {
  function gateway(workers: unknown[], agentDeviceHealth: unknown = {}) {
    const calls: string[] = [];
    const fetchImpl = (async (url: string) => {
      const path = new URL(url).pathname;
      calls.push(path);
      const body =
        path === "/v1/healthz"
          ? { ok: true }
          : path === "/v1/identity"
            ? { principal: "p", role: "agent" }
            : path === "/v1/status"
              ? { leases: [], devices: [], daemon: { mode: "gateway", version: "0.5.0" }, capacity: { android: { limit: 2, running: 0 }, ios: { limit: 1, running: 0 } }, workers }
              : path === "/v1/catalog"
                ? { platforms: [{ platform: "android", models: ["Pixel 8"], osVersions: ["35"] }, { platform: "ios", models: ["iPhone 17"], runtimes: ["26.1"] }] }
                : path === "/v1/agent-device/health"
                  ? agentDeviceHealth
                  : {};
      return new Response(JSON.stringify(body), { status: path === "/v1/workers" ? 403 : 200, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch;
    const provider = new SimlockProvider({ kind: "remote", baseUrl: "https://gw.tail.ts.net", token: "t", tenant: "x", runId: "r", clientId: "c" } as never, {}, fetchImpl);
    return { provider, calls };
  }

  it("reads per-worker capabilities from /v1/status and adds a row per worker", async () => {
    const { provider, calls } = gateway([
      { id: "w-n2", label: "n2", connection: "connected", capacity: { android: { limit: 2, running: 1 } }, capabilities: [{ name: "agent-device", state: "available" }, { name: "stream", state: "available" }], host: { os: "linux", arch: "x64" } },
      { id: "w-mac", label: "mac", connection: "connected", capacity: { ios: { limit: 1, running: 0 } }, capabilities: [{ name: "agent-device", state: "available" }, { name: "input", state: "available" }] },
    ]);
    const checks = await provider.doctor();
    expect(checks.find((c) => c.id === "simlock.agent-device")).toMatchObject({ status: "pass", detail: expect.stringContaining("on n2") });
    expect(checks.find((c) => c.id === "simlock.stream")?.status).toBe("pass");
    expect(checks.find((c) => c.id === "simlock.input")?.status).toBe("pass");
    expect(checks.find((c) => c.id === "simlock.worker.w-n2")).toMatchObject({ title: "Worker n2", status: "pass", detail: expect.stringContaining("android 1/2") });
    expect(checks.find((c) => c.id === "simlock.worker.w-mac")).toMatchObject({ status: "pass", detail: expect.stringContaining("ios 0/1") });
    expect(checks.find((c) => c.id === "simlock.workers")).toMatchObject({ status: "pass", detail: "n2: connected, mac: connected" });
    // The admin-only worker list is not asked for.
    expect(calls).not.toContain("/v1/workers");
  });

  it("warns about a gateway still on Simlock 0.5.0 and names 0.12.0, the release Tapdance pins (protocol 69 vs 130)", async () => {
    const { TESTED_SIMLOCK_VERSION } = await import("./provider.js");
    expect(TESTED_SIMLOCK_VERSION).toBe("0.12.0");
    const { provider } = gateway([]);
    const version = (await provider.doctor()).find((c) => c.id === "simlock.version");
    expect(version).toMatchObject({ status: "warn", detail: "0.5.0 (gateway mode); Tapdance is tested with 0.12.0" });
    expect(version?.fix).toMatch(/Run Simlock 0\.12\.0 on the gateway and every worker/);
  });

  it("says unknown, not failed, while the only worker is still starting; a disconnected one warns", async () => {
    const { provider } = gateway([
      { id: "w-mac", label: "mac", connection: "connected", health: "starting" },
      { id: "w-n2", label: "n2", connection: "disconnected", capabilities: [{ name: "agent-device", state: "available" }] },
    ]);
    const checks = await provider.doctor();
    expect(checks.find((c) => c.id === "simlock.agent-device")).toMatchObject({ status: "warn", detail: expect.stringContaining("mac still starting") });
    expect(checks.find((c) => c.id === "simlock.worker.w-mac")).toMatchObject({ status: "warn", detail: expect.stringContaining("still starting") });
    expect(checks.find((c) => c.id === "simlock.worker.w-n2")).toMatchObject({ status: "warn", fix: expect.stringContaining("tapdance worker status") });
  });

  it("still fails when no connected worker serves agent-device", async () => {
    const { provider } = gateway([{ id: "w1", label: "n2", connection: "connected", capabilities: [{ name: "agent-device", state: "disabled" }] }]);
    const checks = await provider.doctor();
    expect(checks.find((c) => c.id === "simlock.agent-device")?.status).toBe("fail");
  });

  it("warns, never fails, when the host's agent-device (its /health through Simlock) is not this computer's version", async () => {
    const health = (version: string) => ({ ok: true, service: "agent-device-daemon", version, rpcProtocolVersion: 2 });
    const row = async (answer: unknown) => (await gateway([], answer).provider.doctor()).find((c) => c.id === "simlock.agent-device.version");
    const other = await row(health("0.0.1"));
    expect(other).toMatchObject({ status: "warn", detail: expect.stringMatching(/^the host runs agent-device 0\.0\.1, this computer \d+\.\d+\.\d+$/), fix: expect.stringContaining("older") });
    // The same version, or a /health that names none (agent-device not running): no row.
    const mine = /this computer (.+)$/.exec(other?.detail ?? "")?.[1] ?? "";
    expect(await row(health(mine))).toBeUndefined();
    expect(await row({ ok: false, error: "agent-device is starting" })).toBeUndefined();
    // The host's answer is printed only when it reads as a version: no escape sequence, no megabyte of text.
    expect(await row(health("0.0.1\u001b[2J\u001b[31m"))).toBeUndefined();
    expect(await row(health("9".repeat(1_000_000)))).toBeUndefined();
    expect(await row(health(`0.0.1-${"a".repeat(40)}`))).toBeUndefined();
    expect(await row(health("0.0.1-beta.2+build"))).toMatchObject({ detail: expect.stringContaining("agent-device 0.0.1-beta.2+build,") });
  });
});
