import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BACKEND_SYNTAX, fromAgentDeviceError, installRefusalHint, repoKeyPath } from "@tapdance/provider-simlock";
import { parseScenario } from "@tapdance/sdk";
import { artifactsText, recordingNote, recordingText } from "./commands-device.js";

const cli = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const root = fileURLToPath(new URL("../../..", import.meta.url));

// A Simlock home in which no worker can start: Simlock opens <home>/daemon.log before it starts the
// daemon, and a folder of that name makes that fail. Every command these tests run gets it.
const noDaemonHome = mkdtempSync(join(tmpdir(), "td-simlock-"));
mkdirSync(join(noDaemonHome, "daemon.log"));

function tapdance(args: string[], env: Record<string, string> = {}, input?: string) {
  const home = env["TAPDANCE_HOME"] ?? mkdtempSync(join(tmpdir(), "td-cli-"));
  const r = spawnSync(process.execPath, [cli, ...args], {
    cwd: mkdtempSync(join(tmpdir(), "td-cwd-")),
    env: { PATH: process.env["PATH"] ?? "", TAPDANCE_HOME: home, TAPDANCE_SESSION_ID: "cli-test", SIMLOCK_HOME: noDaemonHome, ...env },
    encoding: "utf8",
    ...(input !== undefined ? { input } : {}),
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** Non-test TypeScript files under a directory. */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) return [];
    const full = join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(full);
    return e.name.endsWith(".ts") && !e.name.includes(".test.") ? [full] : [];
  });
}

/**
 * The string literals in every `hint:` and `fix:` value of a source file: the text after the colon
 * up to the comma, brace, parenthesis or semicolon that ends the value, with nested brackets and
 * strings skipped. (A semicolon ends a declaration such as `let hint: string;`, whose "value" would
 * otherwise run on through the code that follows.)
 */
function hintStrings(source: string): string[] {
  const found: string[] = [];
  for (const m of source.matchAll(/\b(?:hint|fix)\s*:/g)) {
    let i = m.index + m[0].length;
    let depth = 0;
    for (; i < source.length; i++) {
      const ch = source[i]!;
      if (ch === '"' || ch === "'" || ch === "`") {
        let j = i + 1;
        while (j < source.length && source[j] !== ch) j += source[j] === "\\" ? 2 : 1;
        found.push(source.slice(i + 1, j));
        i = j;
      } else if (ch === "(" || ch === "[" || ch === "{") depth++;
      else if (ch === ";" && depth === 0) break;
      else if (ch === ")" || ch === "]" || ch === "}" || ch === ",") {
        if (depth === 0) break;
        if (ch !== ",") depth--;
      }
    }
  }
  return found;
}

describe("tapdance CLI (built)", () => {
  it("prints its version", () => {
    expect(tapdance(["--version"]).stdout.trim()).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("answers NO_ACTIVE_LEASE with exit 3 and JSON on stdout", () => {
    const r = tapdance(["--json", "screenshot"], { TAPDANCE_PROVIDER: "self-hosted", TAPDANCE_ENDPOINT: "https://gw.example.com", TAPDANCE_TOKEN: "slk_testtesttest" });
    expect(r.code).toBe(3);
    expect(JSON.parse(r.stdout)).toMatchObject({ error: { code: "NO_ACTIVE_LEASE", retryable: false } });
  });

  it("refuses bad arguments with exit 2", () => {
    expect(tapdance(["--json", "device", "lease", "--platform", "windows"]).code).toBe(2);
    expect(tapdance(["ui", "tap"]).code).toBe(2);
    expect(tapdance(["nonsense-command"]).code).toBe(2);
  });

  // Seen on 2026-12-23: a red run of the test below reached Simlock with a temporary HOME, and Simlock
  // started a real worker there, on the default port, that outlived the test run by three days.
  it("a command run by these tests cannot start a Simlock worker, nor read the one on this computer", () => {
    const r = tapdance(["--json", "worker", "status"]);
    expect(r.code).not.toBe(0);
    const error = (JSON.parse(r.stdout) as { error: { code: string; message: string } }).error;
    expect(error.code).toBe("PROVIDER_UNAVAILABLE");
    // Simlock stopped where it opens the log, before it starts the daemon.
    expect(error.message).toContain("EISDIR");
    expect(readdirSync(noDaemonHome)).toEqual(["daemon.log"]);
  });

  // Seen on a GitHub-hosted runner: with no emulator package Simlock's installer answered NO_DRIVER
  // "No driver registered for platform: android", which names neither the package nor a fix.
  it("devices install android names the missing emulator package and its fix before it asks Simlock", () => {
    // An SDK folder with nothing in it: no emulator, and no sdkmanager, so nothing can be downloaded.
    const sdk = mkdtempSync(join(tmpdir(), "td-sdk-"));
    const r = tapdance(["--json", "devices", "install", "android", "34"], { ANDROID_HOME: sdk, HOME: mkdtempSync(join(tmpdir(), "td-home-")) });
    expect(r.stdout).not.toContain("NO_DRIVER");
    const error = (JSON.parse(r.stdout) as { error: { code: string; message: string; hint?: string } }).error;
    expect(error.code).toBe("PROVIDER_UNAVAILABLE");
    expect(error.message).toContain("emulator package");
    expect(error.hint).toContain(`${join(sdk, "cmdline-tools", "latest", "bin", "sdkmanager")} --install emulator`);
  });

  // Review: numbers were taken as given (NaN, negatives, out of range); refused like MCP refuses them.
  it("refuses bad numeric options with exit 2 USAGE before touching a device", () => {
    const env = { TAPDANCE_PROVIDER: "self-hosted", TAPDANCE_ENDPOINT: "https://gw.example.com", TAPDANCE_TOKEN: "slk_testtesttest" };
    const cases: Array<[string[], string]> = [
      [["device", "setting", "location", "--lat", "91", "--lon", "0"], "--lat"],
      [["device", "setting", "location", "--lat", "abc", "--lon", "0"], "--lat"],
      [["device", "setting", "location", "--lat", "10", "--lon", "-181"], "--lon"],
      [["device", "shell", "--timeout", "-5", "--", "id"], "--timeout"],
      [["device", "shell", "--timeout", "abc", "--", "id"], "--timeout"],
      [["ui", "tap", "--text", "OK", "--settle-ms", "5"], "--settle-ms"],
      [["ui", "tap", "--text", "OK", "--settle-ms", "abc"], "--settle-ms"],
      [["view", "--port", "abc"], "--port"],
      [["view", "--port", "70000"], "--port"],
      [["mcp", "--http", "--port", "abc"], "--port"],
      [["worker", "guard", "audit", "-n", "abc"], "--lines"],
      [["worker", "guard", "audit", "-n", "0"], "--lines"],
    ];
    for (const [args, flag] of cases) {
      const r = tapdance(["--json", ...args], env);
      expect({ args, code: r.code }).toEqual({ args, code: 2 });
      expect(JSON.parse(r.stdout).error).toMatchObject({ code: "USAGE", message: expect.stringContaining(flag) });
    }
  });

  // Review: revoke matches ids only, and `revoke <label>` used to revoke nothing and exit 0.
  it("worker guard revoke refuses an id that matches no active pairing", () => {
    const r = tapdance(["--json", "worker", "guard", "revoke", "my-laptop"]);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stdout).error).toMatchObject({ code: "USAGE", hint: expect.stringContaining("tapdance worker guard tokens") });
  });

  it("worker guard trust reads the hash from stdin, caps its lifetime, repeats safely and refuses a bad hash", () => {
    const env = { TAPDANCE_HOME: mkdtempSync(join(tmpdir(), "td-trust-")) };
    const hash = "ab".repeat(32);
    const trust = (input: string, extra: string[] = ["--hash-stdin"]) => tapdance(["--json", "worker", "guard", "trust", ...extra, "--label", "cloud", "--days", "30"], env, input);
    const first = trust(`${hash}\n`);
    expect(first.code).toBe(0);
    const r = JSON.parse(first.stdout) as { id: string; expiresAt: string; added: boolean };
    expect(r).toMatchObject({ label: "cloud", added: true });
    expect(Date.parse(r.expiresAt) - Date.now()).toBeLessThanOrEqual(7 * 86_400_000);
    expect(first.stdout + first.stderr).not.toContain(hash);
    expect(JSON.parse(trust(hash).stdout)).toMatchObject({ id: r.id, added: false });
    for (const [input, extra] of [["not-a-hash", undefined], [hash, []]] as const) {
      const bad = trust(input, extra as string[] | undefined);
      expect(bad.code).toBe(2);
      expect(JSON.parse(bad.stdout).error).toMatchObject({ code: "USAGE" });
    }
  });

  it("worker guard policy --max-sessions sets limits.maxSessions (1 to 16) in the policy file, prints the old and the new value and that a guard reads it at its start, and changes nothing else", () => {
    const env = { TAPDANCE_HOME: mkdtempSync(join(tmpdir(), "td-policy-")) };
    const policy = (...args: string[]) => tapdance(["--json", "worker", "guard", "policy", ...args], env);
    const shown = JSON.parse(policy().stdout) as { path: string; policy: { limits: Record<string, number> } };
    expect(shown.policy.limits["maxSessions"]).toBe(1);
    expect(Object.keys(shown)).toEqual(["path", "policy"]);
    const set = policy("--max-sessions", "3");
    expect(set.code).toBe(0);
    const three = { ...shown.policy, limits: { ...shown.policy.limits, maxSessions: 3 } };
    const sharedHost = "With more than one session, the devices of every session run on this one host under this one account, and the guard does not keep them apart there: read \"Several sessions at once\" in docs/security/device-only-mode.md.";
    expect(JSON.parse(set.stdout)).toEqual({ path: shown.path, policy: three, maxSessions: { from: 1, to: 3 }, appliesAt: "guard-start", sharedHost });
    expect(JSON.parse(readFileSync(shown.path, "utf8"))).toEqual(three);
    expect(statSync(shown.path).mode & 0o777).toBe(0o600);
    const text = tapdance(["worker", "guard", "policy", "--max-sessions", "2"], env);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain(shown.path);
    expect(text.stdout).toContain("limits.maxSessions: 3 → 2");
    expect(text.stdout).toMatch(/A guard reads its policy only when it starts: one that is running keeps the limit it started with until it is restarted/);
    expect(text.stdout).toContain(sharedHost);
    // The same value again: said, and the file is left as it is.
    const bytes = readFileSync(shown.path, "utf8");
    expect(tapdance(["worker", "guard", "policy", "--max-sessions", "2"], env).stdout).toContain("limits.maxSessions is already 2");
    expect(JSON.parse(policy("--max-sessions", "2").stdout)).toMatchObject({ maxSessions: { from: 2, to: 2 } });
    for (const bad of ["0", "17", "2.5", "1e1", "abc", "", " 2", "016", "01", "+2", "0x2"]) {
      const r = policy("--max-sessions", bad);
      expect({ bad, code: r.code }).toEqual({ bad, code: 2 });
      expect(JSON.parse(r.stdout).error).toMatchObject({ code: "USAGE", message: expect.stringContaining("--max-sessions must be a whole number from 1 to 16") });
    }
    expect(readFileSync(shown.path, "utf8")).toBe(bytes);
    for (const edge of ["1", "16"]) expect(JSON.parse(policy("--max-sessions", edge).stdout).policy.limits.maxSessions).toBe(Number(edge));
    // Back at 1 there is one session, and nothing to say about a shared host.
    const one = policy("--max-sessions", "1");
    expect(JSON.parse(one.stdout)).not.toHaveProperty("sharedHost");
    expect(tapdance(["worker", "guard", "policy", "--max-sessions", "1"], env).stdout).not.toContain("Several sessions at once");
    // No other limit has a flag.
    const help = tapdance(["worker", "guard", "policy", "--help"]).stdout;
    expect(help.match(/^\s+--[a-z-]+/gm)?.map((f) => f.trim())).toEqual(["--max-sessions"]);
  });

  // Review: under `curl | bash` a cut-off download must run nothing, so the body is one { … } block.
  it("host-setup.sh is one block that bash parses before it runs anything", () => {
    const script = readFileSync(join(root, "scripts/host-setup.sh"), "utf8");
    const lines = script.split("\n").filter((l) => l.trim() !== "");
    expect(lines.at(-1)).toBe("}");
    expect(lines.find((l) => !l.startsWith("#"))).toBe("{");
    // Parse only (`-n`): the whole script parses, and a download cut off half-way does not.
    expect(spawnSync("bash", ["-n"], { input: script }).status).toBe(0);
    expect(spawnSync("bash", ["-n"], { input: script.slice(0, Math.floor(script.length / 2)) }).status).not.toBe(0);
  });

  // Real run 2026-12-10: one download ended with curl 56 (connection reset), which `curl --retry` does
  // not retry, and the whole setup of a new Tapdance Cloud machine stopped. MOCKED: a fake curl.
  it("host-setup.sh: a download that fails is tried again before the setup gives up", () => {
    const script = readFileSync(join(root, "scripts/host-setup.sh"), "utf8");
    const fetchLine = script.split("\n").find((l) => l.startsWith("fetch() {"));
    expect(fetchLine).toBeDefined();
    const dir = mkdtempSync(join(tmpdir(), "td-fetch-"));
    // Fails with 56 until its call counter reaches $OK_AT, then writes the file named after -o.
    writeFileSync(
      join(dir, "curl"),
      '#!/bin/bash\nn=$(($(cat "$COUNT" 2>/dev/null || echo 0) + 1)); echo "$n" > "$COUNT"\n[ "$n" -ge "$OK_AT" ] || exit 56\nwhile [ $# -gt 0 ]; do [ "$1" = "-o" ] && echo ok > "$2"; shift; done\n',
    );
    chmodSync(join(dir, "curl"), 0o755);
    const run = (okAt: number) => {
      const count = join(dir, `count-${okAt}`);
      const out = join(dir, `out-${okAt}`);
      const r = spawnSync("bash", ["-c", `set -euo pipefail; sleep() { :; }; ${fetchLine}\nfetch https://example.invalid/file "${out}"`], {
        encoding: "utf8",
        env: { PATH: `${dir}:${process.env["PATH"] ?? ""}`, COUNT: count, OK_AT: String(okAt) },
      });
      return { status: r.status, calls: Number(readFileSync(count, "utf8")), wrote: existsSync(out) };
    };
    expect(run(3)).toEqual({ status: 0, calls: 3, wrote: true });
    // It does not try for ever: a download that keeps failing still stops the setup.
    const never = run(99);
    expect(never.status).not.toBe(0);
    expect(never.calls).toBeLessThanOrEqual(5);
  });

  // T2: the metadata value is data. Only the sync script's --apply mode runs, against a fake tapdance
  // (MOCKED: no metadata server, no root, nothing installed).
  it("host-setup.sh --public-https: the guard-hashes sync trusts only valid entries, the hash on stdin", () => {
    const setup = readFileSync(join(root, "scripts/host-setup.sh"), "utf8");
    const sync = /cat <<'TAPDANCE_SYNC'\n([\s\S]*?)\nTAPDANCE_SYNC\n/.exec(setup)![1]!;
    const dir = mkdtempSync(join(tmpdir(), "td-sync-"));
    writeFileSync(join(dir, "sync.sh"), sync);
    mkdirSync(join(dir, "bin"));
    // The fake refuses the f… hash, as the guard refuses a revoked one.
    writeFileSync(join(dir, "bin", "tapdance"), `#!/bin/sh\nh=$(cat)\nprintf '%s stdin=%s\\n' "$*" "$h" >> "${dir}/calls"\ncase $h in f*) exit 5 ;; esac\necho '{"added": true}'\n`);
    chmodSync(join(dir, "bin", "tapdance"), 0o755);
    const h = (c: string) => c.repeat(64);
    const value = JSON.stringify([
      { hash: h("a"), label: "laptop", days: 7 },
      { hash: h("A"), label: "upper", days: 7 },
      { hash: h("b"), label: "$(touch pwned)", days: 7 },
      { hash: `${h("d")}\n${h("e")}`, label: "two", days: 7 },
      { hash: h("f"), label: "ci-runner.2", days: 3 },
      { hash: h("1"), label: "sixth", days: 7 },
    ]);
    const run = (input: string) =>
      spawnSync("bash", [join(dir, "sync.sh"), "--apply"], { cwd: dir, input, encoding: "utf8", env: { PATH: `${join(dir, "bin")}:${process.env["PATH"] ?? ""}`, HOME: dir } });
    const first = run(value);
    expect(first.status).toBe(0);
    expect(first.stderr).toContain("trusted 1 new token hash(es), 1 refused");
    expect(readFileSync(join(dir, "calls"), "utf8").trim().split("\n")).toEqual([
      `--json worker guard trust --hash-stdin --label laptop --days 7 stdin=${h("a")}`,
      `--json worker guard trust --hash-stdin --label ci-runner.2 --days 3 stdin=${h("f")}`,
    ]);
    expect(existsSync(join(dir, "pwned"))).toBe(false);
    for (const junk of ["", "{}", '{"hash":"x"}', "not json", JSON.stringify([{ hash: h("9"), label: "ci", days: "7" }, { hash: h("9"), label: "x", days: 0 }])]) {
      expect(run(junk).status).toBe(0);
    }
    expect(readFileSync(join(dir, "calls"), "utf8").trim().split("\n")).toHaveLength(2);
    // A bad host name stops the script before it does anything.
    const bad = spawnSync("bash", [join(root, "scripts/host-setup.sh"), "--public-https", "Not_A_Host"], { cwd: dir, encoding: "utf8", env: { PATH: process.env["PATH"] ?? "", HOME: dir } });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("--public-https");
  });

  // MOCKED: only the script's policy step runs, against a scratch home (no Caddy, no guard, no root).
  it("host-setup.sh --public-https turns on allow.shareLinks in the guard's policy and keeps the rest", () => {
    const setup = readFileSync(join(root, "scripts/host-setup.sh"), "utf8");
    const fn = /\npublic_https_share_links\(\) \{\n[\s\S]*?\n\}\n/.exec(setup)![0];
    // It runs only in that mode, as the guard's account, before host up.
    expect(setup).toContain('[[ -z "$PUBLIC_HTTPS" ]] || public_https_share_links\n');
    expect(setup.indexOf("|| public_https_share_links\n")).toBeLessThan(setup.indexOf('RUN_HOST_UP=("${TAPDANCE[@]}" host up'));
    const firstPolicy = /\npublic_https_first_policy\(\) \{\n[\s\S]*?\n\}\n/.exec(setup)![0];
    const step = (home: string, call: string) =>
      spawnSync("bash", ["-c", `set -euo pipefail; say() { printf '%s\\n' "$*" >&2; }; die() { say "error: $*"; exit 1; }\n${fn}\n${firstPolicy}\n${call}`], {
        encoding: "utf8",
        env: { PATH: process.env["PATH"] ?? "", HOME: home },
      });
    const run = (home: string) => step(home, "public_https_share_links");
    const read = (home: string) => JSON.parse(readFileSync(join(home, ".tapdance", "worker", "policy.json"), "utf8")) as { allow: Record<string, boolean>; limits?: Record<string, number> };
    const brokenHome = () => {
      const home = mkdtempSync(join(tmpdir(), "td-share-policy-"));
      mkdirSync(join(home, ".tapdance", "worker"), { recursive: true });
      writeFileSync(join(home, ".tapdance", "worker", "policy.json"), "{ not json", { mode: 0o600 });
      return home;
    };
    // No policy yet: the file holds the one switch, owner-only, and the guard fills in its defaults.
    const fresh = mkdtempSync(join(tmpdir(), "td-share-policy-"));
    const first = run(fresh);
    expect(first.status).toBe(0);
    expect(first.stderr).toContain("allow.shareLinks");
    expect(read(fresh)).toEqual({ allow: { shareLinks: true } });
    expect(statSync(join(fresh, ".tapdance", "worker", "policy.json")).mode & 0o077).toBe(0);
    expect(statSync(join(fresh, ".tapdance", "worker")).mode & 0o077).toBe(0);
    const shown = tapdance(["--json", "worker", "guard", "policy"], { TAPDANCE_HOME: join(fresh, ".tapdance") });
    expect(JSON.parse(shown.stdout).policy.allow).toMatchObject({ shareLinks: true, streaming: true, artifacts: false, physicalDevices: false });
    // Already on: nothing is written and nothing is said.
    const again = run(fresh);
    expect(again.status).toBe(0);
    expect(again.stderr).toBe("");
    // An existing policy keeps every other setting.
    const kept = mkdtempSync(join(tmpdir(), "td-share-policy-"));
    mkdirSync(join(kept, ".tapdance", "worker"), { recursive: true });
    writeFileSync(join(kept, ".tapdance", "worker", "policy.json"), JSON.stringify({ allow: { streaming: true, files: false }, limits: { maxSessions: 2 } }), { mode: 0o600 });
    expect(run(kept).status).toBe(0);
    expect(read(kept)).toEqual({ allow: { streaming: true, files: false, shareLinks: true }, limits: { maxSessions: 2 } });
    // An owner who wrote the switch off keeps it off: the file is left exactly as it was.
    const off = mkdtempSync(join(tmpdir(), "td-share-policy-"));
    mkdirSync(join(off, ".tapdance", "worker"), { recursive: true });
    const written = JSON.stringify({ allow: { streaming: true, shareLinks: false } });
    writeFileSync(join(off, ".tapdance", "worker", "policy.json"), written, { mode: 0o600 });
    const untouched = run(off);
    expect(untouched.status).toBe(0);
    expect(readFileSync(join(off, ".tapdance", "worker", "policy.json"), "utf8")).toBe(written);
    // And the setup says so, with the way to turn them on, instead of nothing.
    const stays = /^share links stay off: .*$/m.exec(untouched.stderr)?.[0] ?? "";
    expect(untouched.stderr.trim()).toBe(stays);
    expect(stays).toContain("allow.shareLinks");
    expect(stays).toContain(join(off, ".tapdance", "worker", "policy.json"));
    expect(stays).toContain("set it to true");
    expect(stays).toContain("systemctl --user restart tapdance-guard.service");
    // The same for a policy file the CLI wrote itself, with every default, before this step ran.
    const defaults = mkdtempSync(join(tmpdir(), "td-share-policy-"));
    expect(tapdance(["--json", "worker", "guard", "policy"], { TAPDANCE_HOME: join(defaults, ".tapdance") }).code).toBe(0);
    expect(read(defaults).allow["shareLinks"]).toBe(false);
    const said = run(defaults);
    expect(said.status).toBe(0);
    expect(said.stderr).toContain("share links stay off: ");
    expect(read(defaults).allow["shareLinks"]).toBe(false);

    // That is why, on a new machine, the one-key file is written before the unit that runs the CLI
    // (tapdance-guard-hashes.service) starts: the CLI then finds a policy and writes no default.
    const system = /\npublic_https_system\(\) \{\n[\s\S]*?\n\}\n/.exec(setup)![0];
    expect(system).toContain('  public_https_first_policy "$user"\n');
    expect(system.indexOf('public_https_first_policy "$user"')).toBeLessThan(system.indexOf("systemctl enable tapdance-guard-hashes.service"));
    expect(system.indexOf('public_https_first_policy "$user"')).toBeLessThan(system.indexOf("systemctl restart tapdance-guard-hashes.service"));
    const early = mkdtempSync(join(tmpdir(), "td-share-policy-"));
    const made = step(early, 'public_https_first_policy "$(id -un)"');
    expect(made.status).toBe(0);
    expect(made.stderr).toContain("allow.shareLinks");
    expect(read(early)).toEqual({ allow: { shareLinks: true } });
    expect(statSync(join(early, ".tapdance", "worker", "policy.json")).mode & 0o077).toBe(0);
    expect(statSync(join(early, ".tapdance", "worker")).mode & 0o077).toBe(0);
    expect(statSync(join(early, ".tapdance")).mode & 0o077).toBe(0);
    // The CLI reads it, keeps the switch on, and the later step has nothing to do or say.
    expect(JSON.parse(tapdance(["--json", "worker", "guard", "policy"], { TAPDANCE_HOME: join(early, ".tapdance") }).stdout).policy.allow).toMatchObject({ shareLinks: true, streaming: true });
    const later = run(early);
    expect(later.status).toBe(0);
    expect(later.stderr).toBe("");
    // A policy that is already there, whatever it says, is not touched by the early step.
    for (const home of [off, brokenHome()]) {
      const before = readFileSync(join(home, ".tapdance", "worker", "policy.json"), "utf8");
      const skipped = step(home, 'public_https_first_policy "$(id -un)"');
      expect(skipped.status).toBe(0);
      expect(skipped.stderr).toBe("");
      expect(readFileSync(join(home, ".tapdance", "worker", "policy.json"), "utf8")).toBe(before);
    }
    // A policy that is not JSON stops the setup and is left as it was.
    const broken = brokenHome();
    const failed = run(broken);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("allow.shareLinks");
    expect(readFileSync(join(broken, ".tapdance", "worker", "policy.json"), "utf8")).toBe("{ not json");
  });

  it("view --share, --stop and --list: flags that do not go together are refused before anything else", () => {
    const env = { TAPDANCE_PROVIDER: "self-hosted", TAPDANCE_ENDPOINT: "https://gw.example.com", TAPDANCE_TOKEN: "slk_testtesttest" };
    for (const args of [["--share", "--stop"], ["--list", "--ttl", "5"], ["--share", "--viewers", "4"], ["--share", "--ttl", "0"], ["--stop", "--port", "8080"]]) {
      const r = tapdance(["--json", "view", ...args], env);
      expect(r.code, args.join(" ")).toBe(2);
      expect(JSON.parse(r.stdout).error, args.join(" ")).toMatchObject({ code: "USAGE" });
    }
    // With no device leased there is nothing to share, list or stop.
    for (const flag of ["--share", "--stop", "--list"]) {
      expect(JSON.parse(tapdance(["--json", "view", flag], env).stdout).error, flag).toMatchObject({ code: "NO_ACTIVE_LEASE" });
    }
  });

  it("view --help says how long a share link may last", () => {
    expect(tapdance(["view", "--help"]).stdout.replace(/\s+/g, " ")).toContain("with --share: how long the link works in minutes, 1 to 240 (default 30; it also ends with the lease)");
  });

  it("the help says that Simlock keeps no warm spare unless one is set, and names a line Simlock logs", () => {
    const help = (args: string[]) => tapdance([...args, "--help"]).stdout.replace(/\s+/g, " ");
    expect(help(["host", "warm"])).toContain("`default` for Simlock's own (no spare)");
    expect(help(["host", "up"])).toContain("default: Simlock keeps none");
    expect(help(["worker", "logs"])).toContain('e.g. "Discovered driver"');
  });

  // #131: `ui inspect` prints refs like @e3-s1, and agents pass one as the argument.
  it("ui tap takes a ref as its argument and points other text at --text", () => {
    const env = { TAPDANCE_PROVIDER: "self-hosted", TAPDANCE_ENDPOINT: "https://gw.example.com", TAPDANCE_TOKEN: "slk_testtesttest" };
    expect(JSON.parse(tapdance(["--json", "ui", "tap", "@e3-s152203"], env).stdout).error).toMatchObject({ code: "NO_ACTIVE_LEASE" });
    // The suffix as earlier versions printed it is still a ref.
    expect(JSON.parse(tapdance(["--json", "ui", "tap", "@e3~s152203"], env).stdout).error).toMatchObject({ code: "NO_ACTIVE_LEASE" });
    // The same ref as the argument and with --ref, one of them in the earlier form, is one ref.
    expect(JSON.parse(tapdance(["--json", "ui", "tap", "@e3~s4", "--ref", "@e3-s4"], env).stdout).error).toMatchObject({ code: "NO_ACTIVE_LEASE" });
    // One word of text that begins like a ref is text.
    expect(JSON.parse(tapdance(["--json", "ui", "tap", "e5-mail"], env).stdout).error).toMatchObject({ code: "USAGE", hint: expect.stringContaining('--text "e5-mail"') });
    const wrong = tapdance(["--json", "ui", "tap", "Sign in"], env);
    expect(wrong.code).toBe(2);
    expect(JSON.parse(wrong.stdout).error).toMatchObject({ code: "USAGE", hint: expect.stringContaining('--text "Sign in"') });
  });

  it("run: refuses a bad scenario with exit 2 and needs a device (exit 3) before any step", () => {
    const dir = mkdtempSync(join(tmpdir(), "td-scn-"));
    const bad = join(dir, "bad.yaml");
    writeFileSync(bad, "name: bad\nsteps:\n  - tapp: { text: Sign in }\n");
    const r = tapdance(["--json", "run", bad]);
    expect(r.code).toBe(2);
    expect(JSON.parse(r.stdout).error).toMatchObject({ code: "USAGE", message: expect.stringContaining('Unknown step type "tapp"') });
    expect(tapdance(["--json", "run", join(dir, "missing.yaml")]).code).toBe(2);
    const ok = join(dir, "ok.json");
    writeFileSync(ok, JSON.stringify({ name: "ok", steps: [{ press_key: { key: "home" } }] }));
    const none = tapdance(["--json", "run", ok]);
    expect(none.code).toBe(3);
    expect(JSON.parse(none.stdout).error.code).toBe("NO_ACTIVE_LEASE");
    // --baseline-changes says what a difference from the baseline is; it is refused without a baseline and with another word.
    const alone = tapdance(["--json", "run", ok, "--baseline-changes", "unsure"]);
    expect([alone.code, JSON.parse(alone.stdout).error.message]).toEqual([2, expect.stringContaining("--baseline")]);
    expect(tapdance(["--json", "run", ok, "--baseline", dir, "--baseline-changes", "maybe"]).code).toBe(2);
  });

  // No device and no run here: the run's folder is written by this test, in the shape `tapdance run` writes it.
  it("finding add: adds a claimed finding to a run folder and writes its page again; no run, no report and an unknown checkpoint are exit 2", () => {
    const home = mkdtempSync(join(tmpdir(), "td-finding-home-"));
    const none = tapdance(["--json", "finding", "add", "The total is wrong"], { TAPDANCE_HOME: home });
    expect(none.code).toBe(2);
    expect(JSON.parse(none.stdout).error).toMatchObject({ code: "USAGE", hint: expect.stringContaining("--run") });
    const dir = mkdtempSync(join(tmpdir(), "td-finding-"));
    const empty = tapdance(["--json", "finding", "add", "x", "--run", dir], { TAPDANCE_HOME: home });
    expect([empty.code, JSON.parse(empty.stdout).error.message]).toEqual([2, expect.stringContaining("report.json")]);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    writeFileSync(join(dir, "step-01-checkpoint.png"), png);
    writeFileSync(join(dir, "step-01-tree.json"), JSON.stringify({ elements: [{ ref: "@e1", role: "button", label: "Pay" }] }));
    const report = {
      scenario: "Shop",
      status: "pass",
      startedAt: "2026-12-27T10:00:00.000Z",
      durationMs: 1200,
      device: { platform: "android", model: "Pixel 8", osVersion: "34", leaseId: "lease-1", location: "local" },
      environment: { tapdance: "0.0.0", node: "v22", host: "test" },
      summary: { passed: 1, failed: 0, skipped: 0 },
      steps: [{ index: 1, name: 'checkpoint "cart"', action: "checkpoint", status: "pass", durationMs: 5, checkpoint: { name: "cart" }, evidence: { screenshot: join(dir, "step-01-checkpoint.png"), tree: join(dir, "step-01-tree.json") } }],
      checks: [],
      verdict: { status: "pass", criteria: [{ kind: "step", name: '1. checkpoint "cart"', status: "pass", reason: "Passed" }] },
      evidenceDir: dir,
    };
    writeFileSync(join(dir, "report.json"), JSON.stringify(report));
    const unknown = tapdance(["--json", "finding", "add", "x", "--run", dir, "--checkpoint", "checkout"], { TAPDANCE_HOME: home });
    expect([unknown.code, JSON.parse(unknown.stdout).error.message]).toEqual([2, expect.stringContaining("cart")]);
    const added = tapdance(["--json", "finding", "add", "The total is wrong", "--run", dir, "--detail", "12.00 where 21.00 is due", "--checkpoint", "cart"], { TAPDANCE_HOME: home });
    expect(added.code, added.stdout + added.stderr).toBe(0);
    expect(JSON.parse(added.stdout)).toMatchObject({ count: 1, finding: { source: "agent", evidence: "screenshot", checkpoint: { name: "cart", step: 1, screenshot: "step-01-checkpoint.png" } } });
    expect(JSON.parse(readFileSync(join(dir, "findings.json"), "utf8"))).toMatchObject({ version: 1, findings: [{ title: "The total is wrong", detail: "12.00 where 21.00 is due" }] });
    expect(readFileSync(join(dir, "proof.html"), "utf8")).toContain("Claimed by the agent");
    expect(readFileSync(join(dir, "proof-message.txt"), "utf8")).toContain("Claimed by the agent (screenshot): The total is wrong");
    const text = tapdance(["finding", "add", "Pay is too easy to hit", "--run", dir], { TAPDANCE_HOME: home });
    expect(text.code).toBe(0);
    expect(text.stdout).toContain('checkpoint "cart" (step 1)');
    expect(text.stdout).toContain(join(dir, "findings.json"));
    expect(text.stdout).not.toContain("note:");
    // A page that is written with less than it had says so: here the baseline's folder is not there.
    writeFileSync(join(dir, "report.json"), JSON.stringify({ ...report, baseline: join(dir, "gone") }));
    const less = tapdance(["finding", "add", "Third", "--run", dir], { TAPDANCE_HOME: home });
    expect(less.code).toBe(0);
    expect(less.stdout).toMatch(/note: The baseline's folder gone cannot be read: the page is written without the baseline's screenshots\./);
    expect(JSON.parse(tapdance(["--json", "finding", "add", "Fourth", "--run", dir], { TAPDANCE_HOME: home }).stdout).notes).toHaveLength(1);
    // A report the page cannot be made from is exit 2, and the finding is not kept.
    writeFileSync(join(dir, "report.json"), JSON.stringify({ ...report, device: undefined }));
    const broken = tapdance(["--json", "finding", "add", "Fifth", "--run", dir], { TAPDANCE_HOME: home });
    expect([broken.code, JSON.parse(broken.stdout).error.code]).toEqual([2, "USAGE"]);
    expect(JSON.parse(readFileSync(join(dir, "findings.json"), "utf8")).findings).toHaveLength(4);
  });

  it("finding replay: writes the scenario that proves a finding, records the outcome of a replay, and a replay that cannot start is not-replayed with the error's exit code (reports written by hand, no device)", () => {
    const home = mkdtempSync(join(tmpdir(), "td-replay-home-"));
    const dir = mkdtempSync(join(tmpdir(), "td-replay-"));
    // The scenario the run came from lives in the project, not in the run's folder.
    const project = mkdtempSync(join(tmpdir(), "td-replay-project-"));
    const source = join(project, "shop.scenario.yaml");
    writeFileSync(source, 'name: Shop\napp: { id: dev.tapdance.demo }\nsteps:\n  - type_text: { text: hunter22x, into_text: Password }\n  - tap: { text: Cart }\n  - checkpoint: { name: cart }\n');
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    writeFileSync(join(dir, "step-03-checkpoint.png"), png);
    writeFileSync(join(dir, "step-03-tree.json"), JSON.stringify({ elements: [{ ref: "@e1", role: "text", label: "Total 12.00" }] }));
    const step = (index: number, action: string, name: string, more: Record<string, unknown> = {}) => ({ index, name, action, status: "pass", durationMs: 5, ...more });
    const report = {
      scenario: "Shop",
      status: "pass",
      startedAt: "2026-12-27T10:00:00.000Z",
      finishedAt: "2026-12-27T10:00:02.000Z",
      durationMs: 1200,
      device: { platform: "android", model: "Pixel 8", osVersion: "34", leaseId: "lease-1", location: "local" },
      environment: { tapdance: "0.0.0", node: "v22", host: "test" },
      summary: { passed: 2, failed: 0, skipped: 0 },
      steps: [step(1, "type_text", 'type_text (9 chars) into text "Password"'), step(2, "tap", 'tap text "Cart"'), step(3, "checkpoint", 'checkpoint "cart"', { checkpoint: { name: "cart" }, evidence: { screenshot: join(dir, "step-03-checkpoint.png"), tree: join(dir, "step-03-tree.json") } })],
      checks: [],
      verdict: { status: "pass", criteria: [{ kind: "step", name: '1. tap "Cart"', status: "pass", reason: "Passed" }] },
      evidenceDir: dir,
    };
    writeFileSync(join(dir, "report.json"), JSON.stringify(report));
    const run = (...args: string[]) => tapdance(["--json", "finding", "replay", ...args], { TAPDANCE_HOME: home });
    const error = (r: { stdout: string }) => JSON.parse(r.stdout).error as { code: string; message: string; hint?: string };
    expect(tapdance(["--json", "finding", "add", "The total is wrong", "--run", dir], { TAPDANCE_HOME: home }).code).toBe(0);

    // The report names no scenario file: the file is named.
    const unnamed = run("1", "--run", dir, "--expect-visible", "Total 21.00");
    expect([unnamed.code, error(unnamed).message, error(unnamed).hint]).toEqual([2, expect.stringContaining("names no scenario file"), expect.stringContaining("--scenario")]);
    const from = ["--run", dir, "--scenario", source];
    // One expectation, no more and no fewer; a finding the run has.
    expect([run("1", ...from).code, run("1", ...from, "--expect-visible", "a", "--expect-app", "com.example.app").code]).toEqual([2, 2]);
    const unknown = run("2", ...from, "--expect-visible", "Total 21.00");
    expect([unknown.code, error(unknown).message]).toEqual([2, expect.stringContaining("1. The total is wrong")]);
    expect(run("1", "--expect-visible", "Total 21.00").code).toBe(2);
    // A scenario file whose steps are not the run's any more is refused with the step that differs.
    const changed = join(project, "changed.scenario.yaml");
    writeFileSync(changed, readFileSync(source, "utf8").replace("text: Cart", "text: Basket"));
    const unfit = run("1", "--run", dir, "--scenario", changed, "--expect-visible", "Total 21.00");
    expect([unfit.code, error(unfit).message]).toEqual([2, expect.stringMatching(/step 2 is "tap text \\?"Basket/)]);
    // Never into the run's folder, which is shared whole, and only as YAML.
    const inside = run("1", ...from, "--expect-visible", "Total 21.00", "--out", join(dir, "x.scenario.yaml"));
    expect([inside.code, error(inside).message]).toEqual([2, expect.stringContaining("inside the run's folder")]);
    const json = run("1", ...from, "--expect-visible", "Total 21.00", "--out", join(project, "x.json"));
    expect([json.code, error(json).message]).toEqual([2, expect.stringContaining(".yaml or .yml")]);

    const written = run("1", ...from, "--expect-visible", "Total 21.00");
    expect(written.code, written.stdout + written.stderr).toBe(0);
    // Beside the scenario it was made from, named after the run's folder and the finding.
    const name = `${basename(dir)}-finding-1-replay.scenario.yaml`;
    const file = join(project, name);
    expect(JSON.parse(written.stdout)).toMatchObject({ number: 1, scenarioPath: file, steps: 3, expectation: 'expect_visible text "Total 21.00"', notes: [expect.stringContaining("typed text of shop.scenario.yaml")] });
    // The answer names the file and does not repeat it: what the scenario types is not in the output.
    expect(JSON.parse(written.stdout)).not.toHaveProperty("scenario");
    expect(written.stdout + written.stderr).not.toContain("hunter22x");
    const scenario = parseScenario(readFileSync(file, "utf8"), { filename: file });
    expect(scenario).toMatchObject({ name: "Replay: The total is wrong", app: { id: "dev.tapdance.demo" } });
    expect(scenario.steps.map((s) => s.action)).toEqual(["type_text", "tap", "checkpoint", "expect_visible"]);
    expect(JSON.parse(readFileSync(join(dir, "findings.json"), "utf8")).findings[0]).not.toHaveProperty("replay");
    // Nothing new in the run's folder.
    expect(readdirSync(dir).sort()).toEqual(["findings.json", "proof-message.txt", "proof.html", "report.json", "step-03-checkpoint.png", "step-03-tree.json"]);
    const text = tapdance(["finding", "replay", "The total is wrong", ...from, "--expect-not-visible-id", "total_error", "--out", join(project, "other.scenario.yaml")], { TAPDANCE_HOME: home });
    expect(text.code).toBe(0);
    expect(text.stdout).toContain(`Wrote: ${join(project, "other.scenario.yaml")}`);
    expect(text.stdout).toContain("3 steps of the run, then expect_not_visible");
    expect(text.stdout).not.toContain("hunter22x");
    // Not onto the scenario it is made from.
    const onto = run("1", ...from, "--expect-visible", "Total 21.00", "--out", source);
    expect([onto.code, error(onto).message]).toEqual([2, expect.stringContaining("the scenario the run came from")]);
    expect(readFileSync(source, "utf8")).toContain("name: Shop");
    expect(text.stdout).toContain(`tapdance finding replay 1 --run ${dir} --record ${join(dir, "replay-1")}`);
    expect(text.stdout).toMatch(/note: This file has the typed text of shop\.scenario\.yaml/);
    // What a replay cannot say is in the command's own output.
    expect(text.stdout).toMatch(/not the cause[\s\S]*wrong expectation[\s\S]*not scenario steps[\s\S]*by type and name only/);

    // --run-now with no device and no device block: the replay cannot start, which is recorded, and is still exit 3.
    const noDevice = run("1", ...from, "--expect-visible", "Total 21.00", "--run-now");
    expect(noDevice.code, noDevice.stdout + noDevice.stderr).toBe(3);
    expect(JSON.parse(noDevice.stdout)).toMatchObject({ status: "not-replayed", error: { code: "NO_ACTIVE_LEASE" } });
    expect(noDevice.stdout + noDevice.stderr).not.toContain("hunter22x");
    expect(JSON.parse(readFileSync(join(dir, "findings.json"), "utf8")).findings[0]).toMatchObject({ evidence: "screenshot", replay: { status: "not-replayed", scenario: name } });
    expect(readFileSync(join(dir, "proof-message.txt"), "utf8")).toContain("Claimed by the agent (screenshot, not replayed): The total is wrong");

    // --record: the outcome of a replay that `tapdance run` wrote into a folder of the run's folder.
    const replayDir = join(dir, "replay-1");
    mkdirSync(replayDir);
    const failed = { code: "ASSERTION_FAILED", message: '"Total 21.00" is not on screen (waited 10000 ms)' };
    const replay = { ...report, scenario: "Replay: The total is wrong", status: "fail", evidenceDir: replayDir, steps: [...report.steps, { ...step(4, "expect_visible", 'expect_visible text "Total 21.00"'), status: "fail", error: failed }] };
    writeFileSync(join(replayDir, "report.json"), JSON.stringify(replay));
    expect(run("1", "--run", dir, "--record", replayDir, "--expect-visible", "x").code).toBe(2);
    const recorded = run("1", "--run", dir, "--record", replayDir);
    expect(recorded.code, recorded.stdout + recorded.stderr).toBe(0);
    expect(JSON.parse(recorded.stdout)).toMatchObject({ status: "reproduced", finding: { replay: { status: "reproduced", run: "replay-1", at: "2026-12-27T10:00:02.000Z" } }, replayProofPath: join(replayDir, "proof.html") });
    expect(readFileSync(join(dir, "proof.html"), "utf8")).toContain('reproduced by replay (<a href="replay-1/proof.html">');
    // Every step passed, the expectation too.
    writeFileSync(join(replayDir, "report.json"), JSON.stringify({ ...replay, status: "pass", steps: [...report.steps, step(4, "expect_visible", 'expect_visible text "Total 21.00"')] }));
    const fixed = tapdance(["finding", "replay", "1", "--run", dir, "--record", replayDir], { TAPDANCE_HOME: home });
    expect(fixed.stdout).toMatch(/^Finding 1: not reproduced/);
    expect(fixed.stdout).toContain(join(replayDir, "proof.html"));
    // A run that is not the replay of this finding, and a folder beside the run's folder.
    writeFileSync(join(replayDir, "report.json"), JSON.stringify({ ...report, evidenceDir: replayDir }));
    expect([run("1", "--run", dir, "--record", replayDir).code, run("1", "--run", dir, "--record", mkdtempSync(join(tmpdir(), "td-replay-beside-"))).code]).toEqual([2, 2]);
    // The run's own report was never written to.
    expect(readFileSync(join(dir, "report.json"), "utf8")).toBe(JSON.stringify(report));
  });

  it("proof comment: one comment from run folders, the same on stdout and in --out, and exit 2 for what is not a report", () => {
    const dir = mkdtempSync(join(tmpdir(), "td-proof-"));
    const folder = (name: string, verdict: string, reason: string) => {
      mkdirSync(join(dir, name));
      const report = {
        scenario: name,
        durationMs: 1500,
        device: { platform: "ios", model: "iPhone 16", osVersion: "18.2" },
        summary: { passed: 1, failed: 0, skipped: 0 },
        steps: [{ index: 1, name: "launch_app", status: "pass", durationMs: 1500 }],
        checks: [],
        verdict: { status: verdict, criteria: [{ kind: "step", name: "1 launch_app", status: verdict, reason }] },
      };
      writeFileSync(join(dir, name, "report.json"), JSON.stringify(report));
      return join(dir, name);
    };
    const a = folder("login", "pass", "The step passed");
    // Text a pull request's code could put in its own report: nothing of it may be live in the comment.
    // It ends in a value one character too short to be taken for a secret: with the code mark that closes it, it is long enough.
    const b = folder("checkout", "fail", "password=hunter2hunter2 @someone [x](https://evil.example) <!-- tapdance-proof --> token=abcde");
    const args = ["proof", "comment", a, b, "--files-url", "https://example.com/files", "--commit", "0123abc"];
    const printed = tapdance(args);
    expect(printed.code).toBe(0);
    expect(printed.stdout.startsWith("<!-- tapdance-proof -->\n## Tapdance proof: FAIL\n")).toBe(true);
    expect(printed.stdout.split("<!-- tapdance-proof -->")).toHaveLength(2);
    expect(printed.stdout).not.toContain("hunter2");
    expect(printed.stdout).toContain("[The runs' files](https://example.com/files)");
    const file = join(dir, "comment.md");
    const written = tapdance(["--json", ...args, "--out", file]);
    expect(written.code).toBe(0);
    expect(JSON.parse(written.stdout)).toEqual({ verdict: "fail", scenarios: 2, noResult: 0, cut: false, file });
    expect(readFileSync(file, "utf8").trimEnd()).toBe(printed.stdout.trimEnd());
    expect(printed.stdout).toContain("token=abcde`");
    expect(JSON.parse(tapdance(["--json", ...args]).stdout).body).toBe(readFileSync(file, "utf8"));

    expect(tapdance(["--json", "proof", "comment", join(dir, "nothing")]).code).toBe(2);
    mkdirSync(join(dir, "bad"));
    writeFileSync(join(dir, "bad", "report.json"), readFileSync(join(a, "report.json"), "utf8").replace('"verdict":{"status":"pass"', '"verdict":{"status":"approved"'));
    const bad = tapdance(["--json", "proof", "comment", join(dir, "bad")]);
    expect(bad.code).toBe(2);
    expect(JSON.parse(bad.stdout).error).toMatchObject({ code: "USAGE", message: expect.stringContaining("verdict.status") });
    expect(tapdance(["proof", "comment", a, "--run-url", "http://example.com"]).code).toBe(2);
    // --fail-on turns the worst verdict into the exit code, after the comment is written.
    const undecided = folder("settings", "unsure", "No app named");
    const exit = (failOn: string, ...folders: string[]) => tapdance(["proof", "comment", ...folders, "--fail-on", failOn, "--out", join(dir, `${failOn}.md`)]).code;
    expect([exit("fail", a, b), exit("unsure", a, b), exit("never", a, b)]).toEqual([12, 12, 0]);
    expect([exit("fail", a, undecided), exit("unsure", a, undecided), exit("unsure", a)]).toEqual([0, 12, 0]);
    expect(readFileSync(join(dir, "fail.md"), "utf8")).toContain("## Tapdance proof: UNSURE");
    expect(exit("sometimes", a)).toBe(2);
    // --allow-missing: a folder with no report is a run with no result. The comment is written, and it is never a pass.
    mkdirSync(join(dir, "empty"));
    const gone = join(dir, "gone.md");
    const missing = (...more: string[]) => tapdance(["--json", "proof", "comment", a, join(dir, "empty"), "--allow-missing", "--out", gone, ...more]);
    expect(JSON.parse(missing().stdout)).toEqual({ verdict: "unsure", scenarios: 2, noResult: 1, cut: false, file: gone });
    expect(readFileSync(gone, "utf8")).toContain("## Tapdance proof: NO RESULT");
    expect(readFileSync(gone, "utf8")).toContain("| `empty` | NO RESULT |");
    // Without --json: the line names the verdict as the comment's heading does.
    expect(tapdance(["proof", "comment", a, join(dir, "empty"), "--allow-missing", "--out", gone]).stdout.trim()).toBe(`Wrote ${gone}: NO RESULT, 2 scenarios, 1 with no result`);
    // A run that failed leads, as in the heading.
    expect(tapdance(["proof", "comment", b, join(dir, "empty"), "--allow-missing", "--out", gone]).stdout.trim()).toBe(`Wrote ${gone}: FAIL, 2 scenarios, 1 with no result`);
    expect([missing().code, missing("--fail-on", "fail").code, missing("--fail-on", "unsure").code]).toEqual([0, 12, 12]);
    expect(tapdance(["proof", "comment", join(dir, "bad"), "--allow-missing"]).code).toBe(2);
    writeFileSync(join(dir, "bad", "report.json"), `{"scenario":"${"x".repeat(2_000_001)}"}`);
    expect(JSON.parse(tapdance(["--json", "proof", "comment", join(dir, "bad")]).stdout).error.message).toContain("over 2 MB");
  });

  it("proof comment and proof summary: a screen matrix folder is a run, and the summary is one page, one JSON file and one message for the set", () => {
    const dir = mkdtempSync(join(tmpdir(), "td-summary-"));
    const device = { platform: "android", model: "Pixel 8", osVersion: "34" };
    // Saved run folders, written here in the shape `tapdance run` and `tapdance matrix` write.
    const run = (name: string, verdict: string, steps: unknown[]) => {
      mkdirSync(join(dir, name));
      const report = { scenario: name, durationMs: 1500, device, summary: { passed: 1, failed: 0, skipped: 0 }, steps, checks: [], verdict: { status: verdict, criteria: [{ kind: "step", name: "1 launch_app", status: verdict, reason: "As the step says" }] } };
      writeFileSync(join(dir, name, "report.json"), JSON.stringify(report));
      return join(dir, name);
    };
    const passed = run("login", "pass", [{ index: 1, name: "launch_app", status: "pass", durationMs: 1500 }]);
    const failed = run("checkout", "fail", [
      { index: 1, name: "tap Pay", status: "fail", durationMs: 900, error: { code: "LEASE_LOST", message: "The device is gone" } },
      { index: 2, name: "checkpoint paid", status: "skipped", durationMs: 0 },
    ]);
    const matrix = join(dir, "home-matrix");
    mkdirSync(matrix);
    writeFileSync(join(matrix, "matrix.json"), JSON.stringify({ scenario: "home", status: "unsure", durationMs: 40000, device, variants: [{ name: "light-default", verdictStatus: "pass" }, { name: "landscape", verdictStatus: "unsure" }] }));
    mkdirSync(join(dir, "died"));

    // The comment takes the matrix folder as a row and says how each run ended.
    const comment = tapdance(["proof", "comment", passed, matrix, failed]);
    expect(comment.code).toBe(0);
    expect(comment.stdout).toContain("| `home` | UNSURE | `Pixel 8 (Android API 34)` | 40.0 s | finished |");
    expect(comment.stdout).toContain("| `checkout` | FAIL | `Pixel 8 (Android API 34)` | 1.5 s | no device at step 1 |");
    expect(comment.stdout).toContain("| `landscape` | UNSURE |");
    // A folder that holds neither file is refused by the comment unless --allow-missing.
    expect(tapdance(["proof", "comment", passed, join(dir, "died")]).code).toBe(2);
    writeFileSync(join(dir, "died", "matrix.json"), "{}");
    const notMatrix = tapdance(["--json", "proof", "comment", join(dir, "died"), "--allow-missing"]);
    expect([notMatrix.code, JSON.parse(notMatrix.stdout).error.message]).toEqual([2, expect.stringContaining("matrix.json is not a report of `tapdance matrix`")]);

    // The summary: the folder with no report is a row, the worst verdict leads, and three files are written.
    mkdirSync(join(dir, "died-2"));
    const out = join(dir, "summary");
    const written = tapdance(["--json", "proof", "summary", passed, join(dir, "died-2"), matrix, failed, join(dir, "not-there"), "--out", out]);
    expect(written.code).toBe(0);
    const result = JSON.parse(written.stdout);
    expect(result).toMatchObject({ verdict: "fail", pagePath: join(out, "summary.html"), reportPath: join(out, "summary.json"), messagePath: join(out, "summary-message.txt") });
    expect(result.runs.map((r: { folder: string; ended: string }) => [r.folder, r.ended])).toEqual([
      ["checkout", "no-device"],
      ["died-2", "no-report"],
      ["not-there", "no-report"],
      ["home-matrix", "finished"],
      ["login", "finished"],
    ]);
    expect(readdirSync(out).sort()).toEqual(["summary-message.txt", "summary.html", "summary.json"]);
    // The JSON file holds the same data as the command printed, without the paths.
    expect(JSON.parse(readFileSync(join(out, "summary.json"), "utf8"))).toEqual({ verdict: "fail", runs: result.runs });
    const page = readFileSync(join(out, "summary.html"), "utf8");
    expect(page).toContain("<title>FAIL: 5 runs</title>");
    expect(page).toContain("no device at step 1");
    expect(page).toContain("<code>light-default</code>, <code>landscape</code>");
    expect(readFileSync(join(out, "summary-message.txt"), "utf8").split("\n").slice(0, 3)).toEqual(["FAIL", "5 runs: 1 failed, 2 no report, 1 unsure, 1 passed", "FAIL: checkout, Pixel 8 (Android API 34), no device at step 1"]);
    // Without --json: one line, and the exit code is 0 whatever the verdict.
    const line = tapdance(["proof", "summary", passed, join(dir, "died-2"), "--out", out]);
    expect([line.code, line.stdout.trim()]).toEqual([0, `Wrote ${join(out, "summary.html")}: NO RESULT, 2 runs, 1 with no report`]);
    // The JSON file carries the verdict that line, the page and the message show.
    expect(JSON.parse(readFileSync(join(out, "summary.json"), "utf8")).verdict).toBe("no-result");
    expect(readFileSync(join(out, "summary.html"), "utf8")).toContain("<title>NO RESULT: 2 runs</title>");
    // Folders of one name are told apart by as much of their paths as it takes; a folder named twice is one row; `.` is no name.
    for (const parent of ["a", "b"]) {
      mkdirSync(join(dir, parent, "run"), { recursive: true });
      writeFileSync(join(dir, parent, "run", "report.json"), readFileSync(join(passed, "report.json")));
    }
    const same = JSON.parse(tapdance(["--json", "proof", "summary", join(dir, "a", "run"), join(dir, "b", "run"), join(dir, "a", "run"), join(passed, "."), "--out", out]).stdout);
    expect(same.runs.map((r: { folder: string }) => r.folder)).toEqual(["a/run", "b/run", "login"]);
    // A folder that holds both files is a run: its report.json is read.
    writeFileSync(join(dir, "a", "run", "matrix.json"), readFileSync(join(matrix, "matrix.json")));
    const both = JSON.parse(tapdance(["--json", "proof", "summary", join(dir, "a", "run"), "--out", out]).stdout);
    expect(both.runs).toMatchObject([{ folder: "run", name: "login" }]);
    expect(both.runs[0].variants).toBeUndefined();
    // --out that names a file is a usage error with a fix, and nothing is written over it.
    const taken = tapdance(["--json", "proof", "summary", passed, "--out", join(passed, "report.json")]);
    expect([taken.code, JSON.parse(taken.stdout).error]).toEqual([2, expect.objectContaining({ code: "USAGE", hint: expect.stringContaining("--out") })]);
    // What is not a report is refused, and so is a missing --out.
    expect(tapdance(["proof", "summary", join(dir, "died"), "--out", out]).code).toBe(2);
    expect(tapdance(["proof", "summary", passed]).code).not.toBe(0);
  });

  it("proof summary counts each run folder's findings.json: who says so, with evidence and without, and what a replay in the folder reproduced; a refused file is said in the row and no verdict changes", () => {
    const dir = mkdtempSync(join(tmpdir(), "td-summary-findings-"));
    const device = { platform: "android", model: "Pixel 8", osVersion: "34" };
    const step = (index: number, action: string, more: object = {}) => ({ index, action, name: action, status: "pass", durationMs: 100, ...more });
    // Saved run folders, written here in the shape `tapdance run` writes: the folders of three sessions and of one replay.
    const run = (folder: string, scenario: string, steps: unknown[], findings?: unknown) => {
      mkdirSync(join(dir, folder), { recursive: true });
      const report = { scenario, durationMs: 1500, device, summary: { passed: steps.length, failed: 0, skipped: 0 }, steps, checks: [], verdict: { status: "pass", criteria: [{ kind: "step", name: "1 launch_app", status: "pass", reason: "As the step says" }] }, evidenceDir: join(dir, folder) };
      writeFileSync(join(dir, folder, "report.json"), JSON.stringify(report));
      if (findings !== undefined) writeFileSync(join(dir, folder, "findings.json"), typeof findings === "string" ? findings : JSON.stringify({ version: 1, findings }));
      return join(dir, folder);
    };
    const steps = [step(1, "launch_app"), step(2, "checkpoint", { checkpoint: { name: "cart" }, evidence: { screenshot: "step-02.png" } })];
    const seen = { title: "The total is wrong", source: "agent", evidence: "screenshot", checkpoint: { name: "cart", step: 2, screenshot: "step-02.png" } };
    const replay = (folder: string) => ({ replay: { status: "reproduced", run: folder, at: "2026-12-27T10:00:00.000Z" } });
    const hurry = run("persona-new-and-in-a-hurry", "New and in a hurry", steps, [
      { ...seen, ...replay("replay-1") },
      // The file says reproduced, and no run of a replay is in the folder: it is not counted as one.
      { ...seen, title: "The button is cut off", ...replay("replay-2") },
      { title: "The list feels slow", source: "agent", evidence: "none" },
    ]);
    run("persona-new-and-in-a-hurry/replay-1", "Replay: The total is wrong", [...steps, step(3, "expect_visible", { status: "fail", error: { code: "ASSERTION_FAILED", message: "Not on the screen" } })]);
    const moves = run("persona-on-the-move", "On the move", steps);
    const back = run("persona-reads-and-goes-back", "Reads and goes back", steps, '{"version":1,"findings":[{"title":"x","source":"tapdance","evidence":"none"}]}');
    // A screen matrix's folder is not a run's: a findings.json in it is not read.
    const matrix = join(dir, "home-matrix");
    mkdirSync(matrix);
    writeFileSync(join(matrix, "matrix.json"), JSON.stringify({ scenario: "home", status: "pass", durationMs: 40000, device, variants: [{ name: "light-default", verdictStatus: "pass" }] }));
    writeFileSync(join(matrix, "findings.json"), "not json");

    const out = join(dir, "summary");
    const written = tapdance(["--json", "proof", "summary", hurry, moves, back, matrix, "--out", out]);
    expect(written.code).toBe(0);
    const result = JSON.parse(written.stdout);
    // A claim, a refused file and a reproduced finding change no verdict.
    expect(result.verdict).toBe("pass");
    expect(result.runs.map((r: { folder: string; findings?: unknown; findingsRefused?: string }) => [r.folder, r.findings, r.findingsRefused])).toEqual([
      ["persona-new-and-in-a-hurry", { tapdance: 0, agentWithEvidence: 2, agentWithoutEvidence: 1, reproduced: 1 }, undefined],
      ["persona-on-the-move", undefined, undefined],
      ["persona-reads-and-goes-back", undefined, expect.stringMatching(/^Invalid findings file findings\.json: findings\[0\]\.check: A finding Tapdance decided names the check that decided it/)],
      ["home-matrix", undefined, undefined],
    ]);
    expect(result.findings).toEqual({ tapdance: 0, agentWithEvidence: 2, agentWithoutEvidence: 1, reproduced: 1 });
    expect(JSON.parse(readFileSync(join(out, "summary.json"), "utf8"))).toEqual({ verdict: "pass", runs: result.runs, findings: result.findings });
    const page = readFileSync(join(out, "summary.html"), "utf8");
    expect(page).toContain("Findings: 0 decided by Tapdance, 3 claimed by the agent (2 with evidence, 1 without), 1 reproduced by replay");
    expect(page).toContain("Findings not counted: <code>Invalid findings file findings.json:");
    expect(page).toContain("In 1 of the 4 runs:");
    expect(readFileSync(join(out, "summary-message.txt"), "utf8").split("\n").slice(0, 3)).toEqual([
      "PASS",
      "4 runs: 0 failed, 0 unsure, 4 passed",
      "Findings: 0 decided by Tapdance, 3 claimed by the agent (2 with evidence, 1 without), 1 reproduced by replay; 1 findings.json not counted",
    ]);
    // Runs with no findings.json: the three files say nothing of findings.
    const none = JSON.parse(tapdance(["--json", "proof", "summary", moves, matrix, "--out", out]).stdout);
    expect(Object.keys(none).sort()).toEqual(["messagePath", "pagePath", "reportPath", "runs", "verdict"]);
    expect(readFileSync(join(out, "summary.html"), "utf8") + readFileSync(join(out, "summary-message.txt"), "utf8")).not.toMatch(/[Ff]inding/);
  });

  it("proof media: copies the pictures and recordings it checked into a new folder, in order, with the text that names them", () => {
    const dir = mkdtempSync(join(tmpdir(), "td-media-"));
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(8)]);
    const folder = (name: string, files: Record<string, Buffer | string>) => {
      mkdirSync(join(dir, name));
      const report = {
        scenario: name,
        durationMs: 1500,
        device: { platform: "ios", model: "iPhone 16", osVersion: "18.2" },
        summary: { passed: 1, failed: 0, skipped: 0 },
        steps: [{ index: 1, name: "launch_app", status: "pass", durationMs: 1500 }],
        checks: [],
        verdict: { status: "pass", criteria: [{ kind: "step", name: "1 launch_app", status: "pass", reason: "The step passed" }] },
      };
      writeFileSync(join(dir, name, "report.json"), JSON.stringify(report));
      for (const [file, bytes] of Object.entries(files)) writeFileSync(join(dir, name, file), bytes);
      return join(dir, name);
    };
    // Files a run writes, and files only something else could have put in an artifact: none of the second kind is copied.
    const a = folder("login", { "proof-pairs.png": png, "recording.mp4": mp4, "recording-10.mp4": mp4, "recording-2.mp4": mp4, "other.png": png, "recording-x.mp4": mp4 });
    const b = folder("checkout", { "proof-pairs.png": "<svg onload=alert(1)>", "recording.mp4": Buffer.concat([mp4, Buffer.alloc(10_000_000)]) });
    writeFileSync(join(dir, "outside.mp4"), mp4);
    symlinkSync(join(dir, "outside.mp4"), join(b, "recording-2.mp4"));
    const out = join(dir, "media");
    const r = tapdance(["--json", "proof", "media", a, b, "--out", out, "--commit", "0123abc"]);
    expect([r.code, r.stderr]).toEqual([0, ""]);
    expect(JSON.parse(r.stdout)).toEqual({
      body: join(out, "media.md"),
      files: [
        { file: join(out, "01-proof-pairs.png"), scenario: "login", kind: "pairs", bytes: png.length },
        { file: join(out, "02-recording.mp4"), scenario: "login", kind: "recording", bytes: mp4.length },
        { file: join(out, "03-recording-2.mp4"), scenario: "login", kind: "recording", bytes: mp4.length },
        { file: join(out, "04-recording-10.mp4"), scenario: "login", kind: "recording", bytes: mp4.length },
      ],
      leftOut: [
        { scenario: "checkout", file: "proof-pairs.png", reason: "not a PNG picture" },
        { scenario: "checkout", file: "recording.mp4", reason: "over 10 MB" },
        { scenario: "checkout", file: "recording-2.mp4", reason: "not a plain file" },
      ],
    });
    expect(readdirSync(out).sort()).toEqual(["01-proof-pairs.png", "02-recording.mp4", "03-recording-2.mp4", "04-recording-10.mp4", "media.md"]);
    expect(readFileSync(join(out, "01-proof-pairs.png")).equals(png)).toBe(true);
    const body = readFileSync(join(out, "media.md"), "utf8");
    expect(body.startsWith("<!-- tapdance-proof-media -->\n")).toBe(true);
    expect(body).toContain("commit 0123abc");
    expect(body).toContain("4. `login`: screen recording");
    expect(body).toContain("- `checkout` `recording.mp4`: over 10 MB");
    expect(tapdance(["proof", "media", a, "--out", join(dir, "said")]).stdout).toContain(`Wrote ${join(dir, "said", "media.md")}: 4 files`);

    // Nothing to show: no text is written, and that is not an error.
    const plain = folder("settings", {});
    const none = tapdance(["--json", "proof", "media", plain, "--out", join(dir, "none")]);
    expect([none.code, JSON.parse(none.stdout)]).toEqual([0, { files: [], leftOut: [] }]);
    expect(existsSync(join(dir, "none", "media.md"))).toBe(false);
    // A folder that already holds something is not written into: what is in it would be posted with the rest.
    expect(tapdance(["proof", "media", a, "--out", out]).code).toBe(2);
    // A folder with no report is refused, or passed over with --allow-missing; what is not a report is refused either way.
    mkdirSync(join(dir, "empty"));
    writeFileSync(join(dir, "empty", "recording.mp4"), mp4);
    expect(tapdance(["proof", "media", a, join(dir, "empty"), "--out", join(dir, "m1")]).code).toBe(2);
    const passed = tapdance(["--json", "proof", "media", join(dir, "empty"), plain, "--allow-missing", "--out", join(dir, "m2")]);
    expect([passed.code, JSON.parse(passed.stdout)]).toEqual([0, { files: [], leftOut: [] }]);
    writeFileSync(join(dir, "empty", "report.json"), "{}");
    expect(tapdance(["proof", "media", join(dir, "empty"), "--allow-missing", "--out", join(dir, "m3")]).code).toBe(2);
    expect(tapdance(["proof", "media", a, "--out", join(dir, "m4"), "--commit", "main"]).code).toBe(2);
  });

  it("run --help shows a scenario that parses, the step types and where the format is documented", () => {
    const help = tapdance(["run", "--help"]).stdout;
    const example = help.split("for example:")[1]!.split("Step types:")[0]!;
    expect(parseScenario(example).steps.map((s) => s.action)).toContain("clear_app_data");
    expect(help.split("Step types:")[1]).toContain("clear_app_data");
    expect(help).toContain("https://github.com/mirzemehdi/tapdance/blob/main/docs/scenarios.md");
  });

  it("matrix --help lists its options and says what it writes", () => {
    const help = tapdance(["matrix", "--help"]).stdout;
    for (const word of ["matrix [options] <file>", "--keep-lease", "--out <folder>", "matrix.png", "matrix.html", "matrix.json"]) expect(help).toContain(word);
    // The options of `run` that compare or change how steps run are not part of a matrix.
    for (const word of ["--baseline", "--continue-on-failure"]) expect(help).not.toContain(word);
    // A bad scenario is refused with exit 2 before any device, as `run` does.
    expect(tapdance(["--json", "matrix", join(mkdtempSync(join(tmpdir(), "td-mx-")), "missing.yaml")]).code).toBe(2);
  });

  it("the first-proof scenario in docs/agents.md parses and would not end UNSURE for lack of an app or a checkpoint", () => {
    const section = readFileSync(join(root, "docs/agents.md"), "utf8").split("### A first proof")[1];
    expect(section, "docs/agents.md has a section 'A first proof'").toBeDefined();
    const example = section!.split("```yaml")[1]!.split("```")[0]!;
    const scenario = parseScenario(example);
    expect(scenario.app?.id).toBeTruthy();
    expect(scenario.steps.map((s) => s.action)).toContain("checkpoint");
  });

  it("refuses a token in config", () => {
    const r = tapdance(["--json", "config", "set", "token", "x"]);
    expect(r.code).toBe(2);
    expect(r.stdout).toContain("Tokens never go in config files");
  });

  it("provider cloud without a login points at tapdance login; init --mode cloud writes it", () => {
    const r = tapdance(["--json", "devices"], { TAPDANCE_PROVIDER: "cloud" });
    expect(r.code).toBe(5);
    expect(JSON.parse(r.stdout).error).toMatchObject({ code: "AUTH_FAILED", hint: expect.stringContaining("`tapdance login`") });
    const lease = tapdance(["--json", "device", "lease", "--platform", "android"], { TAPDANCE_PROVIDER: "cloud" });
    expect(JSON.parse(lease.stdout).error).toMatchObject({ code: "AUTH_FAILED", hint: expect.stringContaining("`tapdance login`") });
    const home = mkdtempSync(join(tmpdir(), "td-cli-"));
    const init = tapdance(["init", "--mode", "cloud", "--global", "--yes"], { TAPDANCE_HOME: home });
    expect(init.code, init.stderr).toBe(0);
    expect(init.stdout).toContain("tapdance login");
    expect(init.stdout).toContain("tapdance run");
    expect(JSON.parse(readFileSync(join(home, "config.json"), "utf8"))).toMatchObject({ provider: "cloud" });
  });

  it("init --mode local points first at worker install, as the quick start does", () => {
    const r = tapdance(["init", "--mode", "local", "--yes"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("tapdance worker install");
    expect(r.stdout).not.toContain("tapdance worker start");
  });

  it("binds a stored token to the endpoint it was given", () => {
    const home = mkdtempSync(join(tmpdir(), "td-cli-"));
    const r = tapdance(["--json", "config", "set-token", "--endpoint", "https://gw.example"], { TAPDANCE_HOME: home }, "slk_testtoken\n");
    expect(r.code, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ kind: "agent", endpoint: "https://gw.example" });
    const file = join(home, "credentials.json");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ token: "slk_testtoken", endpoint: "https://gw.example" });
  });

  it("binds a token to the configured endpoint by default and refuses plain http to a public host", () => {
    const home = mkdtempSync(join(tmpdir(), "td-cli-"));
    const env = { TAPDANCE_HOME: home, TAPDANCE_PROVIDER: "self-hosted", TAPDANCE_ENDPOINT: "https://gateway.example.com/v1/agent-device" };
    const r = tapdance(["--json", "config", "set-token", "--operator"], env, "slk_operator\n");
    expect(r.code, r.stderr).toBe(0);
    expect(JSON.parse(readFileSync(join(home, "credentials.json"), "utf8"))).toEqual({ operatorToken: "slk_operator", operatorEndpoint: "https://gateway.example.com" });
    const plain = tapdance(["--json", "config", "set-token", "--endpoint", "http://gateway.example.com"], {}, "slk_x\n");
    expect(plain.code).toBe(2);
    expect(JSON.parse(plain.stdout)).toMatchObject({ error: { code: "USAGE" } });
    expect(tapdance(["--json", "config", "set-token", "--endpoint", "http://100.101.102.103:4720"], {}, "slk_x\n").code).toBe(0);
  });

  it("host builds files and key --repo: validate their arguments and never print a file's content", () => {
    const home = mkdtempSync(join(tmpdir(), "td-cli-"));
    const env = { TAPDANCE_HOME: home };
    const repo = "https://github.com/acme/app";
    const file = join(home, "google-services.json");
    writeFileSync(file, '{"api_key":"FILE_SECRET_CONTENT"}');
    expect(tapdance(["host", "builds", "files", "add", "--repo", "file:///etc", "a.json", "--from", file], env).code).toBe(2);
    for (const bad of ["/etc/passwd", "../x", ".git/config", "sub/.git/hooks/post-checkout"]) {
      const r = tapdance(["host", "builds", "files", "add", "--repo", repo, bad, "--from", file], env);
      expect(r.code, bad).toBe(2);
    }
    expect(tapdance(["host", "builds", "files", "add", "--repo", repo, "a.json", "--from", join(home, "missing")], env).code).toBe(2);
    const big = join(home, "big.bin");
    writeFileSync(big, Buffer.alloc(1024 * 1024 + 1));
    expect(tapdance(["host", "builds", "files", "add", "--repo", repo, "big.bin", "--from", big], env).stderr).toMatch(/larger than 1 MB/);
    expect(tapdance(["host", "builds", "files", "add", "--repo", repo, "empty.txt"], env).code).toBe(2); // nothing on stdin
    expect(tapdance(["host", "builds", "files", "add", "--repo", repo, "androidApp/google-services.json", "--from", file], env).code).toBe(0);
    expect(tapdance(["--json", "host", "builds", "files", "add", "--repo", repo, "local.properties"], env, "sdk.dir=STDIN_SECRET_CONTENT\n").code).toBe(0);
    const listed = tapdance(["--json", "host", "builds", "files", "list"], env);
    expect(listed.code).toBe(0);
    const rows = (JSON.parse(listed.stdout) as { files: Array<{ path: string; size: number; sha256: string }> }).files;
    expect(rows.map((f) => f.path)).toEqual(["androidApp/google-services.json", "local.properties"]);
    expect(rows.every((f) => /^[0-9a-f]{8}$/.test(f.sha256))).toBe(true);
    expect(listed.stdout + tapdance(["host", "builds", "files", "list", "--repo", repo], env).stdout).not.toMatch(/SECRET_CONTENT/);
    expect(tapdance(["host", "builds", "files", "remove", "--repo", repo, "local.properties"], env).code).toBe(0);
    expect(tapdance(["host", "builds", "files", "remove", "--repo", repo, "local.properties"], env).code).toBe(2);
    expect(tapdance(["host", "builds", "key", "--repo", "file:///etc"], env).code).toBe(2);
    expect(tapdance(["host", "builds", "files", "list", "--repo", "not a url"], env).code).toBe(2);
  }, 30_000);

  it("logs: --contains, --level and --lines are checked before any lease (#82)", () => {
    for (const args of [
      ["logs", "--level", "warning"],
      ["logs", "--contains", "x".repeat(201)],
      ["logs", "-n", "20001"],
      ["logs", "-n", "0"],
    ]) {
      const r = tapdance(["--json", ...args]);
      expect(r.code, args.join(" ")).toBe(2);
      expect(JSON.parse(r.stdout), args.join(" ")).toMatchObject({ error: { code: "USAGE" } });
    }
    expect(tapdance(["--json", "logs", "--contains", "ANR in", "--level", "error", "-n", "20000"]).code).toBe(3);
  });

  it("host builds: key --remove, the deploy key column, --check without git, and refusals before any guard restart (#86 #87)", () => {
    // PATH without git or gh: --check reports that it could not run, and nothing reaches a network.
    const home = mkdtempSync(join(tmpdir(), "td-cli-"));
    const env = { TAPDANCE_HOME: home, PATH: "/nonexistent" };
    const ssh = "git" + "@github.com:Example-Org/Pianolune-All.git";
    const https = "https://github.com/Example-Org/Pianolune-All";
    const builds = join(home, "worker", "builds");
    mkdirSync(join(builds, "keys"), { recursive: true, mode: 0o700 });
    writeFileSync(join(home, "worker", "policy.json"), JSON.stringify({ allow: { builds: true }, builds: { repos: [ssh, https], gitAuth: "gh" } }), { mode: 0o600 });
    const status = () => JSON.parse(tapdance(["--json", "host", "builds", "status"], env).stdout) as { repositories: Array<{ repo: string; deployKey: string; keyFingerprint?: string }>; gradleDaemonIdleMinutes: number };
    expect(status().gradleDaemonIdleMinutes).toBe(10);
    expect(status().repositories.map((r) => r.deployKey)).toEqual(["none", "none"]);
    // A key where `host builds key --repo` leaves it (written here without ssh-keygen): GitHub's published host key.
    const key = repoKeyPath(builds, ssh);
    writeFileSync(key, "PRIVATE", { mode: 0o600 });
    writeFileSync(`${key}.pub`, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl tapdance-builds@host\n");
    const fingerprint = "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU";
    // The ssh URL uses it; the https URL of the same repository never does.
    expect(status().repositories).toMatchObject([
      { repo: ssh, deployKey: "own", keyFingerprint: fingerprint },
      { repo: https, deployKey: "unused-https" },
    ]);
    expect(tapdance(["host", "builds", "status"], env).stdout).toContain("not used (https)");
    const removed = tapdance(["host", "builds", "key", "--repo", https, "--remove"], env);
    expect(removed.code, removed.stderr).toBe(0);
    expect(removed.stdout).toContain(fingerprint);
    expect(removed.stdout).toContain("https://github.com/Example-Org/Pianolune-All/settings/keys");
    expect(existsSync(key) || existsSync(`${key}.pub`)).toBe(false);
    const removeMissing = tapdance(["--json", "host", "builds", "key", "--repo", ssh, "--remove"], env);
    expect(removeMissing.code).toBe(2);
    expect(JSON.parse(removeMissing.stdout)).toMatchObject({ error: { code: "USAGE", message: expect.stringContaining("github.com/Example-Org/Pianolune-All") } });
    // Not on the list: refused before the policy changes or the guard restarts.
    expect(tapdance(["host", "builds", "disable", "--repo", "https://github.com/acme/other"], env).code).toBe(2);
    expect(JSON.parse(readFileSync(join(home, "worker", "policy.json"), "utf8"))).toMatchObject({ allow: { builds: true }, builds: { repos: [ssh, https] } });
    expect(tapdance(["host", "builds", "enable", "--repo", https, "--gradle-idle-minutes", "-1"], env).code).toBe(2);
    expect(tapdance(["host", "artifacts", "disable", "--repo", "acme/other"], env).code).toBe(2);
    const checked = tapdance(["--json", "host", "builds", "status", "--check"], env);
    expect(checked.code, checked.stderr).toBe(0);
    const access = (JSON.parse(checked.stdout) as { repositories: Array<{ access?: { ok: boolean } }> }).repositories.map((r) => r.access?.ok);
    expect(access).toEqual([false, false]);
  }, 60_000);

  it("app install: a path or --from-ci with --artifact, never both; refused with exit 2 before any lease", () => {
    for (const args of [
      ["app", "install"],
      ["app", "install", "./app.apk", "--from-ci", "acme/app", "--artifact", "app-debug"],
      ["app", "install", "--from-ci", "acme/app"],
      ["app", "install", "--from-ci", "acme/app", "--artifact", "app-debug", "--run", "42", "--branch", "main"],
      ["app", "install", "--from-ci", "acme/app", "--artifact", "app-debug", "--run", "42;id"],
      ["app", "install", "--from-ci", "acme/app", "--artifact", "app-debug", "--app-id", "com.x"],
      ["app", "install", "./app.apk", "--artifact", "app-debug"],
      ["app", "install", "./app.apk", "--run", "42"],
    ]) {
      const r = tapdance(["--json", ...args]);
      expect(r.code, args.join(" ")).toBe(2);
      expect(JSON.parse(r.stdout), args.join(" ")).toMatchObject({ error: { code: "USAGE" } });
    }
    // A valid request gets as far as needing a device.
    expect(tapdance(["--json", "app", "install", "--from-ci", "acme/app", "--artifact", "app-debug", "--branch", "main"]).code).toBe(3);
  }, 60_000);

  it("host artifacts: enable validates repositories, branches and the size limit; status reads the owner's policy", () => {
    // enable and disable restart the guard service on success, so only their refusals run here; PATH
    // without gh keeps `status` from running the real gh.
    const home = mkdtempSync(join(tmpdir(), "td-cli-"));
    const env = { TAPDANCE_HOME: home, PATH: "/nonexistent" };
    for (const bad of [
      ["--repo", "https://gitlab.com/acme/app"],
      ["--repo", "acme/app;id"],
      ["--repo", "acme/app/extra"],
      ["--repo", "acme/app", "--branch", "../main"],
      ["--repo", "acme/app", "--max-mb", "0"],
    ]) {
      expect(tapdance(["host", "artifacts", "enable", ...bad], env).code, bad.join(" ")).toBe(2);
    }
    const dir = join(home, "worker");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, "policy.json"), JSON.stringify({ allow: { artifacts: true }, artifacts: { repos: ["acme/app"], branches: ["main"], maxMB: 300 } }), { mode: 0o600 });
    const status = tapdance(["--json", "host", "artifacts", "status"], env);
    expect(status.code, status.stderr).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({ enabled: true, repos: ["acme/app"], branches: ["main"], maxMB: 300, cacheBytes: 0, ghReady: false });
  }, 60_000);

  it("hints never name a bare simlock command or a global npm install", () => {
    const bad: string[] = [];
    for (const dir of ["cli", "provider-simlock", "sdk", "core", "mcp"]) {
      for (const file of sourceFiles(join(root, "packages", dir, "src"))) {
        for (const text of hintStrings(readFileSync(file, "utf8"))) {
          if (/(?<!tapdance )\bsimlock /.test(text) || /npm (i|install) -g/.test(text)) bad.push(`${file.replace(root, "")}: ${text}`);
        }
      }
    }
    expect(bad).toEqual([]);
    // The extractor itself must see the hints, or the check above proves nothing.
    expect(hintStrings('x({ hint: "a" + `b ${c}`, fix: d ? "e" : "f", other: "g" })')).toEqual(["a", "b ${c}", "e", "f"]);
    expect(hintStrings('let hint: string | undefined; const x = "not a hint";')).toEqual([]);
  });

  it("hints name only MCP tools that exist, never agent-device's own CLI syntax or <appId> (#108, #109)", async () => {
    const { TOOLS } = await import("@tapdance/mcp");
    const tools = new Set(TOOLS.map((t) => t.name));
    // The first word of every multi-word tool name: a snake_case word that starts with one of them is
    // meant as a tool (get_logs, launch_app), so it must be one.
    const verbs = new Set(TOOLS.filter((t) => t.name.includes("_")).map((t) => t.name.split("_")[0]!));
    const agentDeviceOnly = /snapshot -i|\bfind <|--debug\b|diagnostics log|--save-script|\bopen <app>/;
    const bad: string[] = [];
    for (const dir of ["cli", "provider-simlock", "sdk", "core", "mcp"]) {
      for (const file of sourceFiles(join(root, "packages", dir, "src"))) {
        for (const text of hintStrings(readFileSync(file, "utf8"))) {
          const where = `${file.replace(root, "")}: ${text}`;
          if (agentDeviceOnly.test(text)) bad.push(`agent-device syntax in ${where}`);
          // Every app-specific hint knows its app: name it, or say where to find it (#109).
          if (/<app-?id>/i.test(text)) bad.push(`placeholder in ${where}`);
          for (const m of text.matchAll(/\b([a-z]+)_[a-z_]+\b/g)) if (verbs.has(m[1]!) && !tools.has(m[0])) bad.push(`no MCP tool ${m[0]} in ${where}`);
        }
      }
    }
    expect(bad).toEqual([]);

    // agent-device's own hints, passed through the error mapping, come out without its syntax (#108).
    const backend = [
      { code: "ELEMENT_NOT_FOUND", message: 'Selector did not match: text="No such button"', details: { hint: 'Selector text/label values match exactly (quote multi-word values: text="Sign in"). Run snapshot -i to see current elements and refs, or use find <text> for contains matching.' } },
      { code: "COMMAND_FAILED", message: "Android helper could not launch the application", details: { hint: "Retry with --debug and inspect diagnostics log for details." } },
      { code: "COMMAND_FAILED", message: "fill failed", details: { hint: "The tap most likely missed the field. Re-check the target with snapshot -i and fill the element it reports, rather than retrying the same coordinates." } },
      { code: "COMMAND_FAILED", message: "session closed", details: { hint: "Close this session and start a fresh one with open <app> --save-script[=<path>]." } },
      { code: "AMBIGUOUS_MATCH", message: "find matched 2 elements", details: { hint: "Multiple candidates matched. Narrow the query or pass an exact identifier." } },
    ];
    for (const e of backend) {
      const hint = fromAgentDeviceError(e, "tap").hint ?? "";
      expect(hint, e.details.hint).not.toMatch(BACKEND_SYNTAX);
      expect(hint).not.toMatch(agentDeviceOnly);
    }
    // An install refusal names the package when it is known, and never prints a placeholder.
    for (const reason of ["INSTALL_SIGNATURE", "INSTALL_DOWNGRADE", "INSTALL_STORAGE"] as const) {
      for (const surface of ["cli", "mcp", "both"] as const) {
        expect(installRefusalHint(reason, undefined, surface)).not.toMatch(/<[A-Za-z-]+>/);
        const named = installRefusalHint(reason, "com.example.app", surface);
        expect(named).not.toMatch(/<[A-Za-z-]+>/);
        if (reason !== "INSTALL_STORAGE") expect(named).toContain("com.example.app");
      }
    }
  });

  it("every docs page named in code exists", () => {
    const missing: string[] = [];
    for (const file of [...sourceFiles(join(root, "packages")), join(root, "scripts/host-setup.sh")]) {
      for (const m of readFileSync(file, "utf8").matchAll(/docs\/[A-Za-z0-9_./-]+\.md/g)) {
        if (!existsSync(join(root, m[0]))) missing.push(`${file.replace(root, "")}: ${m[0]}`);
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it("only names commands that exist, in code hints and in every doc", () => {
    const help = (args: string[]) => tapdance([...args, "--help"]).stdout;
    const known = new Set<string>();
    const walk = (path: string[]) => {
      const section = help(path).split("Commands:")[1] ?? "";
      for (const line of section.split("\n")) {
        const name = /^\s{2}([a-z][a-z-]*)/.exec(line)?.[1];
        if (!name || name === "help") continue;
        const full = [...path, name].join(" ");
        if (known.has(full)) continue;
        known.add(full);
        if (path.length < 2) walk([...path, name]);
      }
    };
    walk([]);
    const hasChildren = (prefix: string) => [...known].some((k) => k.startsWith(`${prefix} `));
    const files = (dir: string, ext: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
        if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) return [];
        const full = join(dir, e.name);
        if (e.isDirectory()) return files(full, ext);
        return e.name.endsWith(ext) && !e.name.includes(".test.") ? [full] : [];
      });
    const sources = [...files(join(root, "packages"), ".ts"), ...files(join(root, "docs"), ".md"), ...files(join(root, "infrastructure"), ".md"), ...files(join(root, "infrastructure"), ".sh"), ...files(join(root, "examples"), ".md"),
      ...["README.md", "CONTRIBUTING.md", "SECURITY.md", "AGENTS.md", "CLAUDE.md"].map((f) => join(root, f))];
    const missing: string[] = [];
    for (const file of sources) {
      for (const m of readFileSync(file, "utf8").matchAll(/(?<![\w@/.-])tapdance((?: [a-z][a-z-]*){1,3})/g)) {
        // Walk the words: wherever the command so far has subcommands, the next word must be one of them.
        let prefix = "";
        const words = m[1]!.trim().split(" ");
        if (["and", "is", "are", "the", "to", "with", "on", "for", "in", "can", "will", "itself"].includes(words[0]!)) continue; // prose
        for (const word of words) {
          if (prefix !== "" && !hasChildren(prefix)) break; // the rest are arguments
          const next = prefix ? `${prefix} ${word}` : word;
          if (!known.has(next)) {
            missing.push(`${file.replace(root, "")}: tapdance ${next}`);
            break;
          }
          prefix = next;
        }
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  }, 300_000);

  it("documents every command, MCP tool and config key in its reference page", async () => {
    const help = (args: string[]) => tapdance([...args, "--help"]).stdout;
    const commands: string[] = [];
    const walk = (path: string[]) => {
      const section = help(path).split("Commands:")[1] ?? "";
      for (const line of section.split("\n")) {
        const name = /^\s{2}([a-z][a-z-]*)/.exec(line)?.[1];
        if (!name || name === "help") continue;
        commands.push([...path, name].join(" "));
        if (path.length < 2) walk([...path, name]);
      }
    };
    walk([]);
    const cliRef = readFileSync(join(root, "docs/cli-reference.md"), "utf8");
    const undocumented = [...new Set(commands)].filter((c) => !cliRef.includes(`tapdance ${c}`));
    const { TOOLS } = await import("@tapdance/mcp");
    const mcpRef = readFileSync(join(root, "docs/mcp.md"), "utf8");
    const missingTools = TOOLS.map((t) => t.name).filter((n) => !mcpRef.includes(`\`${n}\``));
    const { ConfigSchema } = await import("@tapdance/core");
    const configRef = readFileSync(join(root, "docs/configuration.md"), "utf8");
    const keys: string[] = [];
    const shape = (ConfigSchema as unknown as { shape: Record<string, unknown> }).shape;
    for (const [k, v] of Object.entries(shape)) {
      if (k === "$schema") continue;
      const inner = (v as { _zod?: { def?: { innerType?: { shape?: Record<string, unknown> } } } })._zod?.def?.innerType?.shape;
      if (inner) for (const sub of Object.keys(inner)) keys.push(`${k}.${sub}`);
      else keys.push(k);
    }
    const missingKeys = keys.filter((k) => !configRef.includes(k));
    const stale = spawnSync(process.execPath, [join(root, "scripts/gen-cli-index.mjs"), "--check"], { encoding: "utf8" });
    expect(stale.status, stale.stderr).toBe(0);
    expect({ undocumented, missingTools, missingKeys }).toEqual({ undocumented: [], missingTools: [], missingKeys: [] });
  }, 300_000);
});

// Text only: the artifacts are made up, no recording ran.
describe("a recording in several MP4 parts, in text", () => {
  const at = "2026-12-11T19:46:28.721Z";
  const ref = (id: string, path: string, more: object = {}) => ({ id, kind: "recording" as const, path, bytes: 2048, createdAt: at, sessionId: "s", ...more });
  const main = ref("art_main", "/a/rec.mp4");
  const parts = [2, 3, 4].map((n) => ref(`art_p${n}`, `/a/rec.part-00${n}.mp4`, { note: "continuation chunk", partOf: "art_main" }));

  it("record stop prints the paths alone on stdout, as it always did, and says the rest on stderr", () => {
    const long = { ...main, extra: parts, durationMs: 553_000, capturedDurationMs: 519_900, warning: "This video ends at the last frame it encoded." };
    // stdout: one path per line, flush left, nothing else (`f=$(tapdance record stop)`).
    expect(recordingText(long).split("\n")).toEqual(["/a/rec.mp4", "/a/rec.part-002.mp4", "/a/rec.part-003.mp4", "/a/rec.part-004.mp4"]);
    expect(recordingText({ ...main, extra: [], durationMs: 9_500, capturedDurationMs: 9_400 })).toBe("/a/rec.mp4");
    // stderr: one line for a recording in several parts; nothing for a single file.
    expect(recordingNote(long)).toBe("1 recording in 4 parts, 520 s of video");
    expect(recordingNote({ ...main, extra: parts })).toBe("1 recording in 4 parts");
    expect(recordingNote({ ...main, extra: [], durationMs: 9_500, capturedDurationMs: 9_400 })).toBeUndefined();
  });

  it("artifacts lists the parts under their recording, not as recordings of their own", () => {
    const shot = { ...ref("art_shot", "/a/shot.png"), kind: "screenshot" as const };
    const orphan = ref("art_orphan", "/a/old.part-002.mp4", { partOf: "art_gone" });
    expect(artifactsText([shot, main, ...parts, orphan]).split("\n")).toEqual([
      `${at}  screenshot shot.png (2.0 KiB)`,
      "  /a/shot.png",
      // The size is that of the four parts together, not of the first.
      `${at}  recording rec.mp4 (8.0 KiB), 4 parts`,
      "  /a/rec.mp4",
      "  /a/rec.part-002.mp4",
      "  /a/rec.part-003.mp4",
      "  /a/rec.part-004.mp4",
      `${at}  recording old.part-002.mp4 (2.0 KiB)`,
      "  /a/old.part-002.mp4",
    ]);
  });
});

describe("repository URL", () => {
  it("every clone command and package points at the repository package.json declares", () => {
    const declared = (JSON.parse(readFileSync(join(root, "packages/cli/package.json"), "utf8")) as { repository: { url: string } }).repository.url.replace(/\.git$/, "");
    for (const pkg of ["core", "sdk", "mcp", "provider-simlock"]) {
      const url = (JSON.parse(readFileSync(join(root, `packages/${pkg}/package.json`), "utf8")) as { repository: { url: string } }).repository.url.replace(/\.git$/, "");
      expect(url, pkg).toBe(declared);
    }
    for (const file of ["README.md", "docs/installation.md", "docs/deployment/gateway-mode.md", "docs/deployment/local.md", "docs/testing/field-testing.md"]) {
      for (const m of readFileSync(join(root, file), "utf8").matchAll(/git clone (https:\/\/github\.com\/[^\s]+?)(?:\.git)?(?=\s)/g)) {
        expect(m[1], file).toBe(declared);
      }
    }
  });
});

// #169 (2026-11-09 VPS run): `tapdance machine auto` said "now: created" both while the VM was
// TERMINATED and while it was RUNNING. MOCKED gcloud: a fake `gcloud` on PATH answers that the VM is
// TERMINATED; no cloud account is touched. Fixed in #170.
describe("machine auto status (built CLI, mocked gcloud)", () => {
  it("#169: shows a stopped auto-mode VM as stopped, not 'created'", () => {
    const home = mkdtempSync(join(tmpdir(), "td-cli-auto-"));
    const bin = mkdtempSync(join(tmpdir(), "td-cli-bin-"));
    const vm = { name: "tapdance-android", zone: "zones/us-central1-a", status: "TERMINATED", machineType: "machineTypes/n2-standard-4", creationTimestamp: "2026-11-09T19:00:00Z", lastStopTimestamp: "2026-11-09T19:59:00Z", labels: { "tapdance-machine": "android", "created-by": "tapdance" } };
    writeFileSync(join(bin, "gcloud"), `#!/bin/sh\ncase " $* " in\n  *" describe "*) echo '${JSON.stringify(vm)}' ;;\n  *" list "*) echo '${JSON.stringify([vm])}' ;;\n  *) echo '' ;;\nesac\n`);
    chmodSync(join(bin, "gcloud"), 0o755);
    mkdirSync(join(home, "machines", "android"), { recursive: true });
    writeFileSync(join(home, "machines", "auto.json"), JSON.stringify({ android: { cloud: "gcp", name: "android", project: "my-project", idleStop: 30, maxHours: 8, enabledAt: "2026-11-09T19:58:00Z" } }));
    writeFileSync(
      join(home, "machines", "android", "machine.json"),
      JSON.stringify({ version: 1, name: "android", cloud: "gcp", createdAt: "2026-11-09T19:00:00Z", project: "my-project", zone: "us-central1-a", machineType: "n2-standard-4", resourceName: "tapdance-android", label: "l", target: "android", tailscaleHostname: "tapdance-android", setupRef: "v0.3.0", endpoint: "https://tapdance-android.tail1234.ts.net:4720", done: ["apis", "network", "vm", "ssh", "setup", "connect"], timings: {} }),
    );
    const r = tapdance(["machine", "auto"], { TAPDANCE_HOME: home, PATH: `${bin}:${process.env["PATH"] ?? ""}` });
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).not.toContain("now: created");
    expect(r.stdout).toMatch(/now: .*stopped/i);
  });
});

it("device shell --help shows that a command with options goes after `--`", () => {
  const r = tapdance(["device", "shell", "--help"]);
  expect(r.code, r.stderr).toBe(0);
  expect(r.stdout.replace(/\s+/g, " ")).toContain("tapdance device shell -- ls -la /sdcard");
});
