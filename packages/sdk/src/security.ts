import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { UiElement } from "@tapdance/core";
import { readBuildDeclarations } from "@tapdance/provider-simlock";

/**
 * Security checks Tapdance decides by itself, with no model, from what a scenario run has already
 * captured: the app's log lines the run read, the UI tree of each checkpoint, and the build file the
 * scenario installed. They read nothing more from the device. Each one reports and is never part of
 * the verdict, and none of them finding anything is not proof of a secure app.
 */

/** Said by every one of these checks that found nothing. */
export const NOT_PROOF = "A run with no finding is not proof of a secure app.";
/** Said by every one of these checks that found something. */
export const NOT_JUDGED = "Reported, not part of the verdict.";

/** What one of these checks reports; the caller adds the check's id and the status `info`. */
export interface SecurityResult {
  summary: string;
  /** One line per finding. Absent when there is none. */
  details?: string[];
  files?: string[];
}

const MAX_DETAILS = 30;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ------------------------------------------------------------------ secrets in the log

export interface SecretFinding {
  /** What the text looks like, e.g. "bearer token". */
  kind: string;
  /** The line it is on, counted from 0 in the lines given. */
  index: number;
  /** What is shown in place of the text: its well-known prefix at most, and how long it is. */
  masked: string;
  /** The texts themselves. Held in memory only, to take them out of what the run writes. */
  values: string[];
}

/**
 * The shapes looked for: few, well known, and unlikely in ordinary text. `prefix` is the part of a
 * match that is the same for every secret of the kind, and is the only part shown.
 */
const SHAPES: Array<{ kind: string; pattern: RegExp; prefix?: RegExp }> = [
  // The token is the first group: at least 20 characters with a digit among them, so prose after the word is left alone.
  { kind: "bearer token", pattern: /\bBearer\s+((?=[\w.~+/=-]*\d)[\w.~+/=-]{20,})/g },
  { kind: "JSON Web Token", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, prefix: /^eyJ/ },
  { kind: "AWS access key id", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, prefix: /^(?:AKIA|ASIA)/ },
  { kind: "GitHub token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/g, prefix: /^(?:gh[pousr]_|github_pat_)/ },
  { kind: "Stripe live secret key", pattern: /\b[sr]k_live_[A-Za-z0-9]{24,}\b/g, prefix: /^[sr]k_live_/ },
];
const KEY_HEADER = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const KEY_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
/** A run of a key's body on the header's own line. */
const KEY_RUN = /[A-Za-z0-9+/=]{16,}/g;
/** A later line of a key's body: the line's last word, all of it base64 (a log line starts with its time and tag). */
const KEY_LINE = /(?:^|\s)([A-Za-z0-9+/=]{16,})\s*$/;
/** How many lines after a header are read as its key when no END line comes. */
const MAX_KEY_LINES = 100;
const MASK = "[masked]";

/** Secret-shaped texts in log lines, in the order found. A private key that runs over several lines is one finding, at its header. */
export function findSecrets(lines: string[]): SecretFinding[] {
  const out: SecretFinding[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const header = KEY_HEADER.exec(line);
    if (header) {
      const after = line.slice(header.index + header[0].length);
      const closed = KEY_END.exec(after);
      const values: string[] = (closed ? after.slice(0, closed.index) : after).match(KEY_RUN) ?? [];
      let last = i;
      while (!closed && last + 1 < lines.length && last - i < MAX_KEY_LINES) {
        const next = lines[last + 1]!;
        const body = KEY_LINE.exec(next)?.[1];
        if (!body && !KEY_END.test(next)) break;
        last += 1;
        if (!body) break;
        values.push(body);
      }
      out.push({ kind: "private key", index: i, masked: `${header[0]} [key body masked]`, values });
      i = last;
      continue;
    }
    const taken: Array<[number, number]> = [];
    for (const shape of SHAPES) {
      for (const m of line.matchAll(shape.pattern)) {
        const value = m[1] ?? m[0];
        const start = m.index + m[0].length - value.length;
        if (taken.some(([from, to]) => start < to && start + value.length > from)) continue;
        taken.push([start, start + value.length]);
        const prefix = shape.prefix?.exec(value)?.[0];
        const masked = prefix ? `${prefix}[masked, ${value.length - prefix.length} more characters]` : `Bearer [masked, ${plural(value.length, "character")}]`;
        out.push({ kind: shape.kind, index: i, masked, values: [value] });
      }
    }
  }
  return out;
}

/** `text` with every found value taken out. */
export function maskSecrets(text: string, findings: SecretFinding[]): string {
  // The longest first, so a value that is part of another does not leave the rest of it behind.
  const values = [...new Set(findings.flatMap((f) => f.values))].sort((a, b) => b.length - a.length);
  return values.reduce((out, value) => out.split(value).join(MASK), text);
}

/** Log lines a run read that are the app's own and new in the run. `at` is each line's number in `file`. */
export interface ReadLog {
  /** The copy of the log in the run's folder, when one was kept. */
  file?: string;
  lines: Array<{ at: number; text: string }>;
}

/**
 * Looks through the log lines the crashes and fault_logs checks read. A value that is found is taken
 * out of the copies of those logs in the run's folder (`dir`), and is in the result only as `found`,
 * for the caller to take it out of what else the run writes.
 */
export async function logSecrets(logs: ReadLog[], appId: string | undefined, dir: string): Promise<SecurityResult & { found: SecretFinding[] }> {
  if (logs.length === 0 || !appId) return { summary: "No log line of the app was read in this run, so there was nothing to look through for secrets", found: [] };
  const read = logs.reduce((n, log) => n + log.lines.length, 0);
  const lower = "Lines of a lower level are not read.";
  if (read === 0) return { summary: `The run added no fault-level or crash log line of ${appId}, so there was nothing to look through for secrets. ${lower} ${NOT_PROOF}`, found: [] };
  const found: SecretFinding[] = [];
  const details: string[] = [];
  const files: string[] = [];
  /** Why a file still holds what was found, by the file's name. */
  const left = new Map<string, string>();
  for (const log of logs) {
    const here = findSecrets(log.lines.map((l) => l.text));
    if (here.length === 0) continue;
    found.push(...here);
    details.push(...here.map((f) => `${log.file ? `${basename(log.file)} line` : "log line"} ${log.lines[f.index]!.at}: ${f.kind}, ${f.masked}`));
    if (!log.file) continue;
    files.push(log.file);
    // The check that read the log names the session's own file when the copy into the run's folder failed.
    if (dirname(log.file) !== dir) left.set(basename(log.file), "is not a copy in the run's folder, so it was not rewritten and");
  }
  // Only the copies in the run's folder are changed: the folder is what gets shared.
  for (const file of new Set(found.length ? logs.flatMap((log) => (log.file && dirname(log.file) === dir ? [log.file] : [])) : [])) {
    await readFile(file, "utf8")
      .then((text) => writeFile(file, maskSecrets(text, found)))
      .catch(() => left.set(basename(file), "could not be rewritten, so the file"));
  }
  details.unshift(...[...left].map(([name, why]) => `${name} ${why} still holds what was found`));
  const scope = `the ${plural(read, "fault-level or crash log line")} of ${appId} this run read`;
  if (found.length === 0) return { summary: `No secret-shaped text in ${scope}. ${lower} ${NOT_PROOF}`, found };
  const kinds = [...new Set(found.map((f) => f.kind))].join(", ");
  const shown = left.size ? `shown masked here and still in ${[...left.keys()].join(", ")}` : "shown masked";
  return { summary: `${plural(found.length, "secret-shaped text")} in ${scope} (${kinds}), ${shown}. ${NOT_JUDGED}`, details: details.slice(0, MAX_DETAILS), ...(files.length ? { files } : {}), found };
}

// ------------------------------------------------------------------ a password field not marked secure

const TEXT_FIELD = /edit-?text|text-?field|text-?input|text-?area|search/i;
/** A label or hint that ends in the word: "Password", "Confirm password", "Passcode *"; not "Password hint" or "Search passwords". */
const SAYS_PASSWORD = /\bpass ?(?:word|code)\b[^A-Za-z]*$/i;

/**
 * Text fields whose label or hint says password while the UI tree does not mark them as a password
 * field. The mark is what is read, not the screen: a field that hides its text without the mark is
 * reported, and so is one that shows its text on purpose (a "show password" switch that is on). A
 * field the tree says nothing about is counted and not judged.
 */
export function passwordFields(screens: Array<{ checkpoint: string; elements: UiElement[] }>): SecurityResult {
  if (screens.length === 0) return { summary: "No checkpoint passed in this run, so no screen was read for password fields; add a checkpoint step" };
  const open: string[] = [];
  let hidden = 0;
  let unknown = 0;
  for (const screen of screens) {
    for (const e of screen.elements) {
      if (!(e.editable || TEXT_FIELD.test(e.role))) continue;
      const says = [e.label, e.placeholder].find((text) => text !== undefined && SAYS_PASSWORD.test(text));
      if (says === undefined) continue;
      if (e.secure === true || /secure|password/i.test(e.role)) hidden += 1;
      else if (e.secure === false) open.push(`${screen.checkpoint}: the text field "${says}" (${e.identifier ? `id ${e.identifier}, ` : ""}${e.ref}) is not marked as a password field in the UI tree`);
      else unknown += 1;
    }
  }
  const at = `at the ${plural(screens.length, "checkpoint")}`;
  const notSaid = unknown ? ` ${plural(unknown, "more field")} not judged: the UI tree does not say whether ${unknown === 1 ? "it is a password field" : "they are password fields"}.` : "";
  if (open.length) {
    return { summary: `${plural(open.length, "text field")} that ${open.length === 1 ? "says" : "say"} password and ${open.length === 1 ? "is" : "are"} not marked as a password field ${at}.${notSaid} ${NOT_JUDGED}`, details: open.slice(0, MAX_DETAILS) };
  }
  if (hidden + unknown === 0) return { summary: `No text field ${at} says password in its label or hint. ${NOT_PROOF}` };
  return { summary: `${plural(hidden, "password field")} ${at} marked as a password field.${notSaid} ${NOT_PROOF}` };
}

// ------------------------------------------------------------------ the build's own declarations

/** What the build file the scenario installed declares about itself. `build` is that file on this machine; `read` reads it. */
export async function buildDeclarations(build: string | undefined, read: typeof readBuildDeclarations = readBuildDeclarations): Promise<SecurityResult> {
  if (!build) return { summary: "The scenario installed no build, so there is no build file to read" };
  const name = basename(build);
  const declared = await read(build);
  if (!declared) return { summary: `${name} could not be read for its declarations: an .apk or a simulator .app is read (a binary Info.plist on macOS only), an .aab or an archive is not` };
  const found: string[] = [];
  const notes: string[] = [];
  if (declared.platform === "ios") {
    const others = declared.notAppliedFor ?? [];
    if (declared.arbitraryLoads) {
      found.push(
        others.length
          ? `NSAllowsArbitraryLoads is set in Info.plist, and iOS does not apply it because the file also has ${others.join(", ")}; what ${others.length === 1 ? "that allows" : "those allow"} is not judged`
          : "NSAllowsArbitraryLoads is set in Info.plist: App Transport Security is off, except for a domain the file gives its own settings",
      );
    }
  } else {
    if (declared.debuggable === true) found.push("the build is debuggable (android:debuggable), as a debug build is");
    const configured = declared.networkSecurityConfig;
    if (declared.usesCleartextTraffic === true) {
      found.push(configured ? "cleartext network traffic is allowed by android:usesCleartextTraffic, unless the network security configuration the build names says otherwise" : "cleartext network traffic is allowed (android:usesCleartextTraffic)");
    }
    if (declared.allowBackup === true) found.push("backup of the app's data is allowed (android:allowBackup)");
    if (declared.allowBackup === undefined) found.push("backup of the app's data is allowed (android:allowBackup is not declared, and Android's default is to allow it)");
    const unread = (["debuggable", "usesCleartextTraffic", "allowBackup"] as const).filter((k) => declared[k] === "unread");
    if (unread.length) notes.push(`Not read, because the value names a resource: ${unread.map((k) => `android:${k}`).join(", ")}.`);
    if (configured) notes.push("The build names a network security configuration, which decides about cleartext traffic in place of android:usesCleartextTraffic from Android 7 (API 24) on; that file is not read.");
    else if (declared.usesCleartextTraffic === undefined) notes.push("android:usesCleartextTraffic is not declared: Android then allows cleartext traffic for a build that targets API 27 or lower, and the target is not read.");
  }
  const also = notes.length ? ` ${notes.join(" ")}` : "";
  if (found.length === 0) {
    const none = declared.platform === "ios" ? "does not set NSAllowsArbitraryLoads, which would switch App Transport Security off; its other keys are not judged" : "declares none of: debuggable, cleartext traffic allowed, backup allowed";
    return { summary: `${name} ${none}.${also} ${NOT_PROOF}` };
  }
  return { summary: `${name} declares ${plural(found.length, "setting")} to look at.${also} ${NOT_JUDGED}`, details: found.map((f) => `${name}: ${f}`) };
}
