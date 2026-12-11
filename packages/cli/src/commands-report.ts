import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { arch, homedir, hostname, platform, release, userInfo } from "node:os";
import type { Command } from "commander";
import { redactSecrets, TESTED_SIMLOCK_VERSION, type DoctorCheck } from "@tapdance/sdk";
import { run, type GlobalOptions } from "./context.js";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string; dependencies: Record<string, string> };

function osUser(): string {
  try {
    return userInfo().username;
  } catch {
    return ""; // no passwd entry for this uid (some containers)
  }
}

/** Names too common to replace: as a user or host name they would take ordinary words out of the report. */
const COMMON_NAMES = new Set(["tapdance", "simlock", "android", "ios", "node", "root", "localhost", "linux", "darwin", "ubuntu", "debian", "dev", "admin", "user", "runner", "home", "local"]);

/**
 * Takes what names the reporter out of a report: tokens, the home directory, email addresses, the OS
 * user name, this computer's host name (the default worker label) and the worker's label. Names are
 * replaced as whole words in any case, and never when shorter than 3 characters or a common word.
 */
export function anonymizeReport(body: string, who: { home: string; user: string; host: string } = { home: homedir(), user: osUser(), host: hostname() }, worker = ""): string {
  const word = (text: string, name: string, to: string) =>
    name.length >= 3 && !COMMON_NAMES.has(name.toLowerCase()) ? text.replace(new RegExp(`(?<![A-Za-z0-9_])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`, "gi"), to) : text;
  // Paths name the reporter's account; keep them readable but anonymous.
  let safe = redactSecrets(body);
  if (who.home.length > 1) safe = safe.split(who.home).join("~");
  safe = safe.replace(/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]");
  for (const host of [who.host, who.host.split(".")[0]!, worker, worker.split(".")[0]!]) safe = word(safe, host, "<host>");
  return word(safe, who.user, "<user>");
}

/**
 * The Doctor block's lines. On Tapdance Cloud the balance row is left out, and the login and machine
 * rows keep their status and state without the account or the machine's address.
 */
export function doctorLines(checks: DoctorCheck[]): string[] {
  return checks
    .filter((c) => c.id !== "cloud.balance")
    .map((c) => {
      const detail =
        c.id === "cloud.login" ? c.detail.replace(/^Logged in as .*? \(/, "Logged in as <account> (") : c.id === "cloud.machine" ? c.detail.replace(/https?:\/\/\S+?(?=\.?(?:\s|$))/g, "<machine>") : c.detail;
      return `${c.status.toUpperCase().padEnd(4)} ${c.title} — ${detail}`;
    });
}

/**
 * `tapdance report`: an issue-ready Markdown body with everything a maintainer needs and nothing
 * secret. A field-testing agent fills in what happened and files it with `gh issue create`.
 */
export function registerReportCommand(program: Command, globals: () => GlobalOptions): void {
  program
    .command("report")
    .description("Write a redacted, issue-ready bug report (environment, versions, doctor, lease) to stdout or a file")
    .option("--title <text>", "one-line summary")
    .option("--kind <kind>", "bug | missing-feature | docs | field-test", "bug")
    .option("--steps <text>", "what you ran, in order")
    .option("--expected <text>", "what should have happened")
    .option("--actual <text>", "what happened instead (paste the error)")
    .option("--evidence <paths>", "comma-separated artifact paths (screenshots, logs) to list")
    .option("-o, --output <file>", "write to this file (for `gh issue create --body-file`)")
    .action(async (o: { title?: string; kind: string; steps?: string; expected?: string; actual?: string; evidence?: string; output?: string }) =>
      run(
        globals(),
        async (t, out) => {
          const checks: DoctorCheck[] = await t.doctor().catch((error: Error) => [{ id: "doctor", title: "doctor", status: "fail" as const, detail: error.message }]);
          const record = await t.current();
          const cfg = t.resolved.config;
          const body = [
            `## ${o.title ?? "Summary"}`,
            "",
            `**Kind:** ${o.kind}`,
            "",
            "### Steps to reproduce",
            o.steps ?? "1. …",
            "",
            "### Expected",
            o.expected ?? "…",
            "",
            "### Actual",
            o.actual ? "```text\n" + o.actual + "\n```" : "…",
            "",
            "### Environment",
            `- tapdance ${pkg.version} (simlock ${pkg.dependencies["simlock"]}, agent-device ${pkg.dependencies["agent-device"]}; tested with simlock ${TESTED_SIMLOCK_VERSION})`,
            `- Node ${process.versions.node} on ${platform()} ${release()} ${arch()}`,
            `- provider: ${cfg.provider}${cfg.endpoint ? ` (endpoint host: ${new URL(cfg.endpoint).host})` : ""}; iOS UI backend: ${cfg.ios.uiBackend}`,
            `- session source: ${t.session.source}`,
            record
              ? `- lease: ${record.handle.platform} ${record.handle.model} ${record.handle.osVersion} on ${record.handle.location.kind} worker ${record.handle.location.workerLabel ?? record.handle.location.workerId ?? ""} (owner ${record.owner?.kind ?? "?"})`
              : "- lease: none",
            "",
            "### Doctor",
            "```text",
            ...doctorLines(checks),
            "```",
            ...(o.evidence ? ["", "### Evidence", ...o.evidence.split(",").map((p) => `- \`${p.trim()}\``), "", "_Attach the files above to the issue; paths are on the reporter's machine._"] : []),
            "",
            "<sub>Generated by `tapdance report`. Tokens, email addresses, the home directory, this computer's user and host name and the worker's label are removed, and on Tapdance Cloud the account, the balance and the machine's address. IP addresses and the names of other computers are not removed. Still read the text before you share it.</sub>",
          ].join("\n");
          const safe = anonymizeReport(body, undefined, record?.handle.location.workerLabel);
          if (o.output) {
            await writeFile(o.output, `${safe}\n`);
            out.result({ written: o.output }, () => `Wrote ${o.output}\nFile it with: gh issue create --title "${o.title ?? "…"}" --body-file ${o.output} --label ${o.kind}`);
          } else {
            out.result({ title: o.title ?? null, kind: o.kind, body: safe }, () => safe);
          }
        },
        { fleet: false },
      ),
    );
}
