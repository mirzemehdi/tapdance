import { TapdanceError, type ErrorCode } from "@tapdance/core";
import { WORKER_OFFLINE_HINT } from "./http.js";

interface AgentDeviceLikeError {
  code?: unknown;
  message?: unknown;
  details?: unknown;
}

/** Backend code → Tapdance code when nothing more specific matches. UNAUTHORIZED is decided below. */
export const CODE_MAP: Record<string, ErrorCode> = {
  INVALID_ARGS: "USAGE",
  COMMAND_FAILED: "DEVICE_ERROR",
  DEVICE_NOT_FOUND: "DEVICE_UNAVAILABLE",
  DEVICE_IN_USE: "DEVICE_UNAVAILABLE",
  AMBIGUOUS_MATCH: "DEVICE_ERROR",
  TEXT_INPUT_NOT_FOCUSED: "ELEMENT_NOT_FOUND",
  ELEMENT_NOT_FOUND: "ELEMENT_NOT_FOUND",
  SELECTOR_NOT_FOUND: "ELEMENT_NOT_FOUND",
  UNSUPPORTED_OPERATION: "NOT_SUPPORTED",
  UNSUPPORTED_PLATFORM: "NOT_SUPPORTED",
  TIMEOUT: "TIMEOUT",
  APP_NOT_INSTALLED: "APP_NOT_INSTALLED",
};

const HINTS: Partial<Record<ErrorCode, string>> = {
  ELEMENT_NOT_FOUND: "Run inspect_screen / `tapdance ui inspect` and target an element by its ref or exact label.",
  LEASE_LOST: "The lease ended (expired, released, or the worker restarted). Lease a new device.",
  PROVIDER_UNREACHABLE: "The worker or gateway is not answering; `tapdance doctor` shows which.",
  WORKER_OFFLINE: WORKER_OFFLINE_HINT,
  APP_NOT_INSTALLED: "Install it with install_app first (call list_apps to see what is installed).",
  AUTH_FAILED: "The token is missing, revoked or from another daemon. Run `tapdance config set-token`.",
};

const LEASE_GONE = /lease ended by simlock|lease is not active|no active proxy device lease/i;
// Simlock's agent-device front answers UNAUTHORIZED with these reasons when the lease itself is gone.
const LEASE_GONE_REASONS = new Set(["LEASE_ENDED_BY_HOST", "LEASE_NOT_FOUND", "LEASE_EXPIRED", "LEASE_REVOKED"]);
const SCOPE_REFUSED = /LEASE_SCOPE_MISMATCH|LEASE_SCOPE_REQUIRED|outside this tenant/i;
const STALE_REF = /ref_generation_mismatch|ref_frame_expired|plain_ref_requires_complete_frame|superseded snapshot generation|expired ref frame|needs a complete snapshot/i;
/** A ref without its suffix, refused after an action that listed changes. */
const BARE_REF = /plain_ref_requires_complete_frame|needs a complete snapshot/i;
const STALE_REF_HINT = "The screen changed since that inspect_screen; inspect again and use the new ref.";
const HOST_INTERNAL_HINT =
  "The host failed while starting a device (often an overloaded host: an 8 GB Mac running a simulator and a warm spare). Run it again in a minute; if it keeps failing, the host's owner can check `tapdance doctor` and memory there, and on a small Mac keep no warm spare: `tapdance host warm ios=0`.";
const NO_CAPACITY_HINT = "No device of that platform can run on any worker right now; call list_devices to see capacity, or ask the user to start a worker.";
const NO_DISK_HINT = "The worker's machine has too little free disk for the emulator's data; free disk there and run it again.";
const UNKNOWN_DEVICE_HINT = "Call list_devices and pass one of the listed models / OS versions.";
/** agent-device's refusal when a device is still claimed by a session whose daemon has gone. */
const OWNED_BY = /device \S+ is owned by session/i;
const DEAD_OWNER = /can no longer release|device release .*--stale/i;
/** `details.reason` of a TapdanceError for a device blocked by a dead session's claim. */
export const STALE_CLAIM_REASON = "STALE_DEVICE_CLAIM";
/** `details.reason` when agent-device's daemon on the host did not answer one call (#67). */
export const DAEMON_UNAVAILABLE_REASON = "DAEMON_UNAVAILABLE";
/**
 * `details.reason` of a lease a worker guard refused because its `limits.maxSessions` leases are all
 * held. The guard sends it in the answer's `error.data.details`, where the device client reads a
 * refusal's details; a lease waits and asks again for this refusal only.
 */
export const SESSION_LIMIT_REASON = "SESSION_LIMIT";
const STALE_CLAIM_HINT =
  "An earlier session's claim on this device outlived its worker process. Lease again: a worker guard clears such claims before each lease. On the worker machine, `tapdance worker cleanup` clears them by hand.";

/** Who reads a hint: a CLI user, an MCP agent, or either (a worker guard does not know which). */
export type HintSurface = "cli" | "mcp" | "both";

/** `details.reason` of an Android install refusal Tapdance has a hint for. */
export type InstallRefusal = "INSTALL_SIGNATURE" | "INSTALL_DOWNGRADE" | "INSTALL_STORAGE";

/**
 * The Android install refusals people meet in practice, e.g. a build signed with another key (CI
 * runners usually make a fresh debug key per run) cannot update the installed app.
 */
export function installRefusal(output: string): InstallRefusal | undefined {
  if (/INSTALL_FAILED_UPDATE_INCOMPATIBLE|signatures do not match/i.test(output)) return "INSTALL_SIGNATURE";
  if (/INSTALL_FAILED_VERSION_DOWNGRADE/i.test(output)) return "INSTALL_DOWNGRADE";
  if (/INSTALL_FAILED_INSUFFICIENT_STORAGE/i.test(output)) return "INSTALL_STORAGE";
  return undefined;
}

/**
 * The fix for an install refusal, naming the real package when it is known and only the syntax its
 * reader can use (#89): MCP tool calls for an agent, `tapdance` commands for the CLI.
 */
export function installRefusalHint(reason: InstallRefusal, appId?: string, surface: HintSurface = "both"): string {
  if (reason === "INSTALL_STORAGE") {
    return surface === "mcp"
      ? "The emulator is out of storage: release_device and lease_device again for a fresh device, or uninstall_app the apps you no longer need."
      : "The emulator is out of storage: release the lease for a fresh device, or uninstall apps you no longer need.";
  }
  const id = appId && /^[A-Za-z][A-Za-z0-9_.-]{0,254}$/.test(appId) ? appId : undefined;
  const mcp = id ? `uninstall_app {app_id: "${id}"}` : "uninstall_app with the app's package (list_apps shows it)";
  // No placeholder when the package is unknown (#109): say where to find it instead.
  const cli = id ? `\`tapdance app uninstall ${id}\`` : "`tapdance app uninstall` with the app's package (`tapdance app list` shows it)";
  const how = surface === "mcp" ? mcp : surface === "cli" ? cli : `MCP ${mcp}; CLI ${cli}`;
  const what = id ?? "it";
  if (reason === "INSTALL_SIGNATURE") {
    return `The installed app was signed with a different key (CI builds often get a new debug key per run). Uninstall ${what} first (${how}; its data goes), then install again; or sign debug builds with one shared debug keystore in CI.`;
  }
  return `The installed app has a higher versionCode than this build. Uninstall ${what} first (${how}; its data goes), then install again.`;
}

/**
 * The same error with its install-refusal hint written for `surface` (#89): the worker guard writes one
 * for either reader; the CLI and the MCP server each keep only their own syntax.
 */
export function withInstallHintFor(error: unknown, surface: "cli" | "mcp"): unknown {
  if (!(error instanceof TapdanceError)) return error;
  const reason = error.details?.["reason"];
  if (reason !== "INSTALL_SIGNATURE" && reason !== "INSTALL_DOWNGRADE" && reason !== "INSTALL_STORAGE") return error;
  const appId = typeof error.details?.["appId"] === "string" ? (error.details["appId"] as string) : undefined;
  return new TapdanceError(error.code, error.message, {
    hint: installRefusalHint(reason, appId, surface),
    ...(error.details ? { details: error.details } : {}),
    retryable: error.retryable,
    ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}),
  });
}

/**
 * An install refusal that names `appId` (the package the caller knows, e.g. read from the uploaded
 * APK) when it did not name one yet (#109); any other error as it is.
 */
export function withRefusalAppId(error: TapdanceError, appId: string | undefined): TapdanceError {
  const reason = error.details?.["reason"];
  if (!appId || typeof error.details?.["appId"] === "string") return error;
  if (reason !== "INSTALL_SIGNATURE" && reason !== "INSTALL_DOWNGRADE") return error;
  return new TapdanceError(error.code, error.message, {
    hint: installRefusalHint(reason, appId),
    details: { ...error.details, appId },
    retryable: error.retryable,
    ...(error.cause !== undefined ? { cause: error.cause } : {}),
  });
}

/** Turns an agent-device or proxy failure into a TapdanceError an agent can act on. */
export function fromAgentDeviceError(error: unknown, action: string): TapdanceError {
  if (error instanceof TapdanceError) return error;
  const e = (error ?? {}) as AgentDeviceLikeError;
  // agent-device wraps an upload refused by a worker guard as text ("Upload failed: {"error": …}");
  // the guard's own code and message are the answer (self-test C5).
  const wrapped = typeof e.message === "string" ? /\{"error":\{"code":"(FORBIDDEN|UNKNOWN_LEASE|NO_CAPACITY)","message":"((?:[^"\\]|\\.)*)"\}\}/.exec(e.message) : null;
  if (wrapped) {
    const inner = JSON.parse(`"${wrapped[2]}"`) as string;
    return new TapdanceError(wrapped[1] === "UNKNOWN_LEASE" ? "LEASE_LOST" : (wrapped[1] as ErrorCode), `${action} failed: ${inner}`);
  }
  const rawCode = typeof e.code === "string" ? e.code : "";
  const message = typeof e.message === "string" ? e.message : String(error);
  const refusal = action === "install" ? installRefusal(`${message} ${JSON.stringify(e.details ?? "")}`) : undefined;
  if (refusal) {
    // adb names the installed package in a signature refusal ("Existing package com.x signatures do
    // not match"), so an upload names it too (#109).
    const appId = /Existing package ([A-Za-z][A-Za-z0-9_.]*[A-Za-z0-9_])/.exec(`${message} ${JSON.stringify(e.details ?? "")}`)?.[1];
    return new TapdanceError("DEVICE_ERROR", `install failed: ${message.split("\n")[0]}`, {
      hint: installRefusalHint(refusal, appId),
      details: { reason: refusal, ...(appId ? { appId } : {}) },
    });
  }
  const backendDetails = e.details !== null && typeof e.details === "object" ? (e.details as Record<string, unknown>) : {};
  const reason = typeof backendDetails["reason"] === "string" ? backendDetails["reason"] : "";
  let code: ErrorCode = CODE_MAP[rawCode] ?? "DEVICE_ERROR";
  let hint: string | undefined;
  /** What the emulator said when it exited before it booted: the lines after the first. */
  let emulatorSaid: string | undefined;
  let retryable: boolean | undefined;
  let staleClaim = false;
  let noBackendHint = false;
  let daemonBusy = false;

  if (LEASE_GONE.test(message) || (rawCode === "UNAUTHORIZED" && LEASE_GONE_REASONS.has(reason))) code = "LEASE_LOST";
  else if (/refused: simlock picks the device|refused: no device leased/i.test(message)) {
    // Tapdance always names its own lease's device, so this means Simlock no longer ties the lease to
    // a device: the worker restarted mid-lease (its agent-device state is gone) while the lease
    // record lived on (self-test C1).
    code = "LEASE_LOST";
    hint = "The worker lost this lease's device (it was restarted). Release and lease again: `tapdance device release`, then `tapdance device lease` (MCP: release_device, lease_device).";
    noBackendHint = true;
  }
  else if (/not one of yours|needs an agent token/i.test(message) || SCOPE_REFUSED.test(reason) || SCOPE_REFUSED.test(message)) code = "FORBIDDEN";
  else if (rawCode === "UNAUTHORIZED") code = "AUTH_FAILED";
  else if (reason === "WORKER_UNREACHABLE" || /not connected to the gateway/i.test(message)) {
    // The gateway keeps a disconnected worker's lease: the device is still the caller's.
    code = "WORKER_OFFLINE";
    retryable = true;
  } else if (/not available on this simlock|try again/i.test(message) && !/^refused by simlock:/i.test(message)) {
    // Simlock's "could not check your leases; try again" says the retry is the fix (review).
    code = "PROVIDER_UNAVAILABLE";
    if (/try again/i.test(message)) retryable = true;
  }
  else if (/Remote daemon is unavailable|Daemon request timed out/i.test(message)) {
    // "timed out": the first command after a cold lease starts agent-device's test runner; on an 8 GB
    // Mac under memory pressure that took over 90 s once, and the next try answered.
    // agent-device's daemon on the host did not answer this once (busy, or restarting) (#67).
    code = "PROVIDER_UNREACHABLE";
    retryable = true;
    // A tap, typing or an install may have happened before the answer was lost: look before repeating it.
    const acted = /^(tap|type|swipe|install|press|key|launch|start recording|stop recording)\b/.test(action);
    hint = `The host's device daemon did not answer this call; ${acted ? "it may still have acted, so read the screen (`ui inspect`) before running it again" : "run it again"}. If it keeps happening, the worker on the host restarted or is overloaded: check \`tapdance doctor\`.`;
    noBackendHint = true;
    daemonBusy = true;
  } else if (/Runner command deadline exceeded/i.test(message)) {
    // iOS: agent-device's XCUITest runner was still starting, the first command after a cold lease on
    // a slow host (an 8 GB Mac); the next try answers (#137). A read is retried here at once; an action
    // goes back to the agent, which looks first, since it may have reached the device.
    code = "PROVIDER_UNREACHABLE";
    retryable = true;
    const acted = /^(tap|type|swipe|install|press|key|launch|start recording|stop recording)\b/.test(action);
    hint = `The device's test runner was still starting (the first command after a cold lease on a busy host); ${acted ? "it may still have acted, so read the screen (`ui inspect`) before running it again" : "run it again"}.`;
    noBackendHint = true;
    daemonBusy = !acted;
  } else if (/ECONNREFUSED|ENOTFOUND|fetch failed|socket hang up|ETIMEDOUT/i.test(message)) code = "PROVIDER_UNREACHABLE";
  else if (/timed out waiting for a device/i.test(message)) code = "NO_CAPACITY";
  else if (/^refused by simlock:/i.test(message)) {
    // Simlock's allocate refusals all arrive as INVALID_ARGS; the text says which kind.
    const inner = message.replace(/^refused by simlock:\s*/i, "");
    if (/no capacity|no .*device can run|no worker/i.test(inner)) {
      code = "NO_CAPACITY";
      retryable = true;
      hint = NO_CAPACITY_HINT;
    } else if (/unknown model|no such model|runtime|not installed/i.test(inner)) {
      code = "DEVICE_UNAVAILABLE";
      hint = UNKNOWN_DEVICE_HINT;
    } else if (/internal error/i.test(inner)) {
      // The host failed while preparing a device, not the request. Seen on an 8 GB Mac with a leased
      // simulator and a warm spare: `simctl list` timed out under memory pressure.
      code = "PROVIDER_UNAVAILABLE";
      retryable = true;
      hint = HOST_INTERNAL_HINT;
    } else code = "USAGE";
    if (/before it booted:\s*$/.test(firstLine(message))) {
      // The emulator's own lines follow: the last one that names an error, else the last one.
      const lines = message.split("\n").slice(1).map((line) => line.trim()).filter((line) => line !== "");
      const said = [...lines].reverse().find((line) => /^(FATAL|ERROR)\s*\|/.test(line)) ?? lines[lines.length - 1];
      emulatorSaid = said?.replace(/^[A-Z_]+\s*\|\s*/, "");
      if (/not enough space/i.test(emulatorSaid ?? "")) hint = NO_DISK_HINT;
    }
  } else if (OWNED_BY.test(message) && DEAD_OWNER.test(`${message} ${extractHint(e.details) ?? ""}`)) {
    code = "DEVICE_UNAVAILABLE";
    retryable = true;
    hint = STALE_CLAIM_HINT;
    staleClaim = true;
  } else if (/requires an active app session|Run open first|app '[^']*' is not running/i.test(message)) {
    // agent-device's iOS reads need the session's app running; on the Home Screen there is none (#50).
    code = "DEVICE_ERROR";
    // Name the app when agent-device does ("app 'com.x' is not running"), never a placeholder (#109).
    const app = /app \x27([A-Za-z][A-Za-z0-9_.-]*)\x27 is not running/i.exec(message)?.[1];
    const launch = app ? `launch_app {app_id: "${app}"} / \`tapdance app launch ${app}\`` : "launch_app / `tapdance app launch` with the app's id";
    hint = `No app is in front (the Home Screen, or the app was killed). agent-device reads the session's app: launch it again (${launch}), or read the Home Screen with \`tapdance ui inspect --app com.apple.springboard\` (inspect_screen app_id).`;
    noBackendHint = true;
  } else if (STALE_REF.test(rawCode) || STALE_REF.test(reason) || STALE_REF.test(message)) {
    code = "ELEMENT_NOT_FOUND";
    hint = STALE_REF_HINT;
    // agent-device's fix for a bare ref ("Retry with the exact emitted ref @e5-s9") names the element
    // that has that number now, which is not the one the ref was read for.
    if (BARE_REF.test(reason) || BARE_REF.test(message)) noBackendHint = true;
  } else if (rawCode !== "APP_NOT_INSTALLED" && code === "DEVICE_ERROR" && /no (matching )?element|not found|did not match|no node/i.test(message)) {
    code = "ELEMENT_NOT_FOUND";
  }
  if (rawCode === "DEVICE_IN_USE" && code === "DEVICE_UNAVAILABLE") retryable = true;

  const details: Record<string, unknown> = { action };
  if (rawCode) details["backendCode"] = rawCode;
  if (reason) details["reason"] = reason;
  if (staleClaim) details["reason"] = STALE_CLAIM_REASON;
  if (daemonBusy) details["reason"] = DAEMON_UNAVAILABLE_REASON;
  if (rawCode === "AMBIGUOUS_MATCH") {
    const candidates = candidateLabels(backendDetails);
    if (candidates.length > 0) details["candidates"] = candidates;
  }
  // agent-device's own fix for a stale claim names a command only the worker machine can run.
  const backendHint = staleClaim || noBackendHint ? undefined : readerHint(extractHint(e.details));
  const ownHint = hint ?? HINTS[code];
  const joined = [ownHint, backendHint === ownHint ? undefined : backendHint].filter(Boolean).join(" ");
  return new TapdanceError(code, `${action} failed: ${firstLine(message)}${emulatorSaid ? ` ${firstLine(emulatorSaid)}` : ""}`, {
    ...(joined === "" ? {} : { hint: joined }),
    details,
    ...(retryable === undefined ? {} : { retryable }),
    cause: error,
  });
}

/** Up to five labels of the elements an ambiguous selector matched, as agent-device lists them. */
function candidateLabels(details: Record<string, unknown>): string[] {
  const list = Array.isArray(details["candidates"]) ? details["candidates"] : Array.isArray(details["matches"]) ? details["matches"] : [];
  const out: string[] = [];
  for (const item of list as unknown[]) {
    if (out.length >= 5) break;
    if (typeof item === "string" && item !== "") out.push(item);
    else if (item !== null && typeof item === "object") {
      const o = item as Record<string, unknown>;
      const node = o["node"] !== null && typeof o["node"] === "object" ? (o["node"] as Record<string, unknown>) : o;
      const label = [node["label"], node["text"], node["name"], node["ref"]].find((v) => typeof v === "string" && v !== "");
      if (typeof label === "string") out.push(label);
    }
  }
  return out;
}

function extractHint(details: unknown): string | undefined {
  if (details !== null && typeof details === "object" && "hint" in details) {
    const hint = (details as { hint?: unknown }).hint;
    if (typeof hint === "string" && hint.trim() !== "" && !/run --help/i.test(hint)) return hint;
  }
  return undefined;
}

/**
 * Syntax only agent-device's own CLI understands: `snapshot -i`, `find <text>`, `--debug`, its
 * diagnostics log, `open <app>`. A Tapdance reader can run none of it (#108).
 */
export const BACKEND_SYNTAX =
  /--[a-z][\w-]*|\bsnapshot\b|\bfind\b|\bopen <|<app>|diagnostics|agent-device|AGENT_DEVICE_|react-devtools|\brecord (?:start|stop)\b|\bperf\b|\balert (?:accept|dismiss|get|wait)\b|\bkeyboard (?:dismiss|enter|status|get)\b|\bscroll <|\buse press\b|\bgesture\b|\btv-remote\b|\bauth login\b|\bxcrun\b|\bDEVELOPER_DIR\b/i;

/**
 * agent-device's hint with every sentence that names its own syntax dropped (#108); plain advice
 * ("Narrow the query or pass an exact identifier.") is kept. Undefined when nothing is left.
 */
export function readerHint(hint: string | undefined): string | undefined {
  if (hint === undefined) return undefined;
  const kept = hint
    .split(/(?<=[.!?])\s+/)
    .filter((sentence) => !BACKEND_SYNTAX.test(sentence))
    .join(" ")
    .trim();
  return kept === "" ? undefined : kept;
}

function firstLine(text: string): string {
  const line = text.split("\n")[0] ?? text;
  return line.length > 400 ? `${line.slice(0, 400)}…` : line;
}
