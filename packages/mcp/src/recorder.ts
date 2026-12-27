import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { scenarioFromToolCalls, stringifyScenario, type RecordedToolCall, type Tapdance } from "@tapdance/sdk";
import type { ToolResult } from "./tools.js";

/** The file in the session's artifacts folder that holds the session's actions as a scenario. */
export const SESSION_SCENARIO_FILE = "session.scenario.yaml";

interface SeenElement {
  ref: string;
  label?: string;
  identifier?: string;
}

const bare = (ref: unknown): string => String(ref).replace(/^@/, "");
/** The longest text or id a step target takes. */
const fits = (value: string | undefined): value is string => value !== undefined && value.length >= 1 && value.length <= 500;

export interface SessionRecorder {
  /** Takes one finished tool call. Never throws: a recording that fails must not fail the call. */
  record(tool: string, args: Record<string, unknown>, result: ToolResult): Promise<void>;
}

/**
 * Keeps the session's successful device actions as a scenario file that run_scenario and `tapdance run`
 * replay, rewritten after each call. A ref is written as the id or the exact text the element had in the
 * latest inspect_screen, when that names one element; what will not replay as it happened is a comment
 * at the top of the file.
 */
export function createSessionRecorder(tapdance: Tapdance): SessionRecorder {
  const calls: RecordedToolCall[] = [];
  let elements: SeenElement[] = [];
  /** Refs the latest inspect_screen gave that no later reply has used for another element. */
  let known = new Set<string>();
  let good = "";
  /** How many calls the last good file covers. */
  let goodAt = 0;
  let onDisk = "";
  let queue: Promise<void> = Promise.resolve();
  let listed = false;

  const nameOf = (ref: unknown): { id: string } | { text: string } | undefined => {
    const element = known.has(bare(ref)) ? elements.find((e) => bare(e.ref) === bare(ref)) : undefined;
    if (!element) return undefined;
    if (fits(element.identifier) && elements.filter((e) => e.identifier === element.identifier).length === 1) return { id: element.identifier };
    if (fits(element.label) && elements.filter((e) => e.label === element.label).length === 1) return { text: element.label };
    return undefined;
  };

  const write = async (content: string): Promise<void> => {
    if (content === onDisk) return;
    const dir = tapdance.artifacts.sessionDir(tapdance.sessionId);
    const file = join(dir, SESSION_SCENARIO_FILE);
    await mkdir(dir, { recursive: true });
    await writeFile(file, content, { mode: 0o600 });
    onDisk = content;
    if (listed) return;
    listed = true;
    await tapdance.artifacts.record({ kind: "other", path: file, sessionId: tapdance.sessionId, note: "this session's actions as a scenario; rewritten after each action" });
  };

  const take = async (tool: string, args: Record<string, unknown>, result: ToolResult): Promise<void> => {
    const reply = result.content.find((c) => c.type === "text")?.text ?? "";
    let recorded = args;
    if (!result.isError && tool === "tap" && args["ref"] !== undefined) {
      const name = nameOf(args["ref"]);
      if (name) {
        const { ref: _ref, ...rest } = args;
        recorded = { ...rest, ...name };
      }
    }
    if (!result.isError && tool === "type_text" && args["into_ref"] !== undefined) {
      const name = nameOf(args["into_ref"]);
      if (name) {
        const { into_ref: _ref, ...rest } = args;
        recorded = { ...rest, ...("id" in name ? { into_id: name.id } : { into_text: name.text }) };
      }
    }
    // A replay reads a relative app path from the folder of the scenario file; this file is not in the project root.
    if (tool === "install_app" && typeof args["path"] === "string") recorded = { ...args, path: resolve(args["path"]) };
    calls.push({ tool, arguments: recorded, ...(result.isError ? { isError: true } : {}) });
    if (tool === "inspect_screen" && !result.isError) {
      // Emptied first: a reply that cannot be read must not leave the screen before it in place.
      elements = [];
      known = new Set();
      const screen = JSON.parse(reply) as { elements?: SeenElement[] };
      elements = Array.isArray(screen.elements) ? screen.elements : [];
      known = new Set(elements.map((e) => bare(e.ref)));
    } else {
      // A ref in another reply (its changes) belongs to the screen after that call, whatever it named before.
      for (const match of reply.matchAll(/@(e\d+(?:[~-]s\d+)?)/g)) known.delete(match[1]!);
    }
    let built: ReturnType<typeof scenarioFromToolCalls>;
    try {
      built = scenarioFromToolCalls(calls);
    } catch (error) {
      // No step yet: nothing to write. Later (a scenario holds 500 steps): say that the file stopped.
      if (good) await write(`# Not updated after call ${goodAt}: ${(error as Error).message.split("\n")[0]}\n${good}`);
      return;
    }
    good = [
      "# This session's successful actions, written by the Tapdance MCP server and rewritten after each call.",
      "# Typed text is here as it was typed: take out what is secret before you keep or share this file.",
      ...built.notes.map((note) => `# ${note.replace(/\s+/g, " ")}`),
      stringifyScenario(built.scenario),
    ].join("\n");
    goodAt = calls.length;
    await write(good);
  };

  return {
    // One at a time, in the order the calls finished: two writes at once could leave the older file.
    record: (tool, args, result) => {
      // The call itself succeeded or failed on its own; the recording is an extra.
      queue = queue.then(() => take(tool, args, result)).catch(() => undefined);
      return queue;
    },
  };
}
