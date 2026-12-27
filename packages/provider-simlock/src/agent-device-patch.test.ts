/**
 * The Android recordings part of Tapdance's patch to agent-device 0.22.15
 * (`patches/agent-device@0.22.15.patch`; its other part is Swift, in the iOS runner, and no test
 * here runs it), tested against the installed, patched agent-device module. MOCKED: the adb
 * transport (processes, files and the manifest on the device), the host's output handling and the
 * clock are all fakes. Nothing here starts a daemon, adb or an emulator, so none of it proves the
 * behaviour on a real device.
 *
 * agent-device rotates an Android recording into a new chunk every 170 s and stops the old chunk's
 * `screenrecord` then. The final stop asks every chunk to stop again, newest first. Unpatched
 * 0.22.15 fails with "Android screenrecord ownership could not be confirmed for pid <pid>" in two
 * places, and the video is lost:
 *   - at rotation, when the old recorder has exited after the stop signal but its pid is still
 *     there, as another process (0.22.15 itself counts a recorder that is not reaped yet as gone).
 *     The error is kept, no further chunk starts, and the final stop rethrows it;
 *   - at the final stop, when the pid of a chunk stopped at rotation belongs to another process.
 * The patch counts both as "the recorder has exited". A chunk whose file another recorder is
 * writing still fails, and so does the last chunk of a stop when its pid is not its recorder.
 */
import { basename } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ROTATE_MS = 170_000;
// The module is not in agent-device's export map, so it is loaded by path, as pnpm links it. The
// file's name is one agent-device's build gave it in 0.22.15; another release names it differently.
const runtimeUrl = new URL("../node_modules/agent-device/dist/src/c031l.js", import.meta.url).href;

/**
 * What the fake device says about a recorder's pid. `lost`: the pid exists but is not
 * `screenrecord <path>` (a reused pid).
 * `foreign-writer`: another recorder with that pid is writing the same file.
 */
type ProcessState = "alive" | "gone" | "lost" | "foreign-writer";

interface Recorder {
  pid: string;
  remotePath: string;
  startTime: string;
}

interface StopOutcome {
  result?: { status: string; result: { chunks?: Array<{ index: number; path: string }> } };
  error?: Error;
}

/** A fake adb transport: recorders are entries in a map, files always exist, the manifest is a string. */
function fakeTransport() {
  const states = new Map<string, ProcessState>();
  const started: Recorder[] = [];
  const pulled: Array<{ remotePath: string; outputPath: string }> = [];
  const removed: string[] = [];
  let manifest: string | undefined;
  const stateOf = (process: Recorder): ProcessState => states.get(process.pid) ?? "gone";
  const fake = {
    states,
    started,
    pulled,
    removed,
    /** What a recorder's pid looks like once it took the stop signal. */
    afterStop: "gone" as ProcessState,
    transport: {
      mode: "direct",
      start: async ({ remotePath }: { remotePath: string }) => {
        const process = { pid: String(5987 + started.length * 324), remotePath, startTime: String(1000 + started.length) };
        started.push(process);
        states.set(process.pid, "alive");
        return { process };
      },
      inspect: async (process: Recorder) => {
        const state = stateOf(process);
        return state === "alive" ? "owned-alive" : state === "gone" ? "missing" : state === "lost" ? "ownership-lost" : "foreign-writer";
      },
      // The real transport reports a foreign writer as `ownership-lost` from stop, too.
      stop: async (process: Recorder) => {
        const state = stateOf(process);
        if (state === "gone") return "already-missing";
        if (state !== "alive") return "ownership-lost";
        states.set(process.pid, fake.afterStop);
        return "stopped";
      },
      exists: async () => true,
      size: async () => 4096,
      probeRunningWriters: async () => ({ writers: [], conclusive: true }),
      pullPlayable: async (pull: { remotePath: string; outputPath: string }) => {
        pulled.push(pull);
        return { exitCode: 0, stdout: "", stderr: "", playable: true };
      },
      remove: async (remotePath: string) => {
        removed.push(remotePath);
        return true;
      },
      manifestPathFor: (remotePath: string) => `${remotePath.slice(0, remotePath.lastIndexOf("/"))}/agent-device-recording-active.json`,
      readManifest: async () => (manifest === undefined ? { status: "missing" } : { status: "read", contents: manifest }),
      writeManifest: async ({ contents }: { contents: string }) => {
        manifest = contents;
      },
      removeManifest: async () => {
        manifest = undefined;
        return true;
      },
      readStartupFailure: async () => undefined,
      discardStartupCapture: async () => {},
      observeBootTimeMs: async () => ({ observed: false }),
    },
  };
  return fake;
}

/** Starts a recording through the patched runtime, on a fake transport. */
async function startRecording() {
  const { createAndroidPlatformRuntime } = (await import(runtimeUrl)) as {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    createAndroidPlatformRuntime: (host: unknown) => { bind: (input: unknown) => Promise<any> };
  };
  const fake = fakeTransport();
  const host = {
    processTransports: { resolve: async () => ({ mode: "direct" }) },
    screenRecording: {
      android: { resolve: async () => fake.transport },
      outputs: { prepare: async () => {}, copy: async () => {}, remove: async () => {} },
      finalize: { complete: async () => ({}) },
    },
    audioProbe: {},
    localInteractors: {},
  };
  const device = { platform: "android", id: "emulator-5554", name: "Pixel", kind: "emulator", booted: true, target: "mobile" };
  const bound = await createAndroidPlatformRuntime(host).bind({ device, intent: { kind: "family" }, scope: { signal: new AbortController().signal } });
  const startedRecording = await bound.operations.screenRecordingStart({
    sessionId: "session-1",
    outputPath: "/tmp/tapdance-test/recording.mp4",
    scope: "device",
    showTouches: false,
    hideTouchesRequested: true,
    recordOnlySession: true,
    fence: { token: "fence-1", generation: 1 },
  });
  const handle = startedRecording.pendingHandle.transfer();
  /** Lets the recording reach its next rotation. */
  const rotate = async (): Promise<void> => {
    await vi.advanceTimersByTimeAsync(ROTATE_MS + 5_000);
  };
  /** Runs `record stop` to its end, with the fake clock moved past the stop's own waits. */
  const stop = async (): Promise<StopOutcome> => {
    const settled: Promise<StopOutcome> = handle.finish().then(
      (result: StopOutcome["result"]) => ({ result }),
      (error: Error) => ({ error }),
    );
    await vi.advanceTimersByTimeAsync(30_000);
    return await settled;
  };
  return { fake, rotate, stop };
}

/** A recording that rotated once: the first chunk's recorder is stopped and gone, the second records. */
async function recordingWithTwoChunks() {
  const recording = await startRecording();
  await recording.rotate();
  expect(recording.fake.started).toHaveLength(2);
  const [older, newest] = recording.fake.started as [Recorder, Recorder];
  expect(recording.fake.states.get(older.pid)).toBe("gone");
  expect(recording.fake.states.get(newest.pid)).toBe("alive");
  return { ...recording, older, newest };
}

describe("agent-device patch: an Android recording of several chunks (MOCKED transport and clock)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps rotating when the old recorder has exited but its pid is still there, and stops with every chunk", async () => {
    const { fake, rotate, stop } = await startRecording();
    fake.afterStop = "lost";
    await rotate();
    expect(fake.started).toHaveLength(2);
    expect(fake.states.get(fake.started[0]!.pid)).toBe("lost");
    await rotate();
    expect(fake.started).toHaveLength(3);
    const { result, error } = await stop();
    expect(error).toBeUndefined();
    expect(result?.status).toBe("completed");
    expect(result?.result.chunks?.map((chunk) => basename(chunk.path))).toEqual(["recording.mp4", "recording.part-002.mp4", "recording.part-003.mp4"]);
  });

  it("still fails when another recorder takes over the old chunk's file at rotation", async () => {
    const { fake, rotate, stop } = await startRecording();
    fake.afterStop = "foreign-writer";
    await rotate();
    expect(fake.started).toHaveLength(2);
    const { error } = await stop();
    expect(error?.message).toBe(`Android screenrecord ownership could not be confirmed for pid ${fake.started[0]!.pid}`);
  });

  it("stops when the pid of the chunk stopped at rotation now belongs to another process", async () => {
    const { fake, older, newest, stop } = await recordingWithTwoChunks();
    fake.states.set(older.pid, "lost");
    const { result, error } = await stop();
    expect(error).toBeUndefined();
    expect(result?.status).toBe("completed");
    expect(result?.result.chunks?.map((chunk) => basename(chunk.path))).toEqual(["recording.mp4", "recording.part-002.mp4"]);
    // Both chunks are pulled, oldest first, each to its own file, and each is removed from the device once.
    expect(fake.pulled.map((pull) => pull.remotePath)).toEqual([older.remotePath, newest.remotePath]);
    expect(fake.pulled.map((pull) => basename(pull.outputPath))).toEqual(["recording.collected.mp4", "recording.collected.part-002.mp4"]);
    expect(fake.removed).toEqual([older.remotePath, newest.remotePath]);
  });

  it("still fails when the newest chunk's pid belongs to another process", async () => {
    const { fake, newest, stop } = await recordingWithTwoChunks();
    fake.states.set(newest.pid, "lost");
    const { error } = await stop();
    expect(error?.message).toBe(`Android screenrecord ownership could not be confirmed for pid ${newest.pid}`);
  });

  it("still fails when another recorder is writing an older chunk's file", async () => {
    const { fake, older, stop } = await recordingWithTwoChunks();
    fake.states.set(older.pid, "foreign-writer");
    const { error } = await stop();
    expect(error?.message).toBe(`Android screenrecord ownership could not be confirmed for pid ${older.pid}`);
  });
});
