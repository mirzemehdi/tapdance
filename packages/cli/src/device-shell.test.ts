import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { expect, it, vi } from "vitest";
import { Tapdance, type DeviceOperationResult } from "@tapdance/sdk";
import { FakeProvider } from "../../sdk/src/testing.js";
import { Output } from "./output.js";

const NOTE = "The output was cut: stdout keeps its last 32,000 characters and stderr its last 8,000.";

/** Still not a device: FakeProvider whose device shell answers with an output that was cut. */
class CutShellProvider extends FakeProvider {
  async device(): Promise<DeviceOperationResult> {
    return { ok: true, message: "exit 0", data: { exitCode: 0, stdout: "…tail of the log\n", stderr: "", truncated: true, note: NOTE } };
  }
}

// MOCKED: a FakeProvider subclass, and the CLI's `run` wrapper replaced so the command's action gets this test's session. No device.
it("device shell prints the output on stdout and, when it was cut, says so on stderr; --json has truncated", async () => {
  const home = await mkdtemp(join(tmpdir(), "td-shell-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-shell-proj-"));
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "shell-cli", source: "test" }, provider: new CutShellProvider() });
  await t.lease({ platform: "android" });
  const shell = async (json: boolean) => {
    vi.resetModules();
    vi.doMock("./context.js", async (original) => ({
      ...(await original<typeof import("./context.js")>()),
      run: async (_opts: unknown, body: (session: Tapdance, out: Output) => Promise<void>) => body(t, new Output(json, false)),
    }));
    const printed: string[] = [];
    const warned: string[] = [];
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => (printed.push(String(chunk)), true));
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => (warned.push(String(chunk)), true));
    try {
      const { registerDeviceCommands } = await import("./commands-device.js");
      const program = new Command();
      registerDeviceCommands(program, () => ({}));
      await program.parseAsync(["node", "tapdance", "device", "shell", "--", "logcat", "-d"]);
      return { stdout: printed.join(""), stderr: warned.join("") };
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
      vi.doUnmock("./context.js");
    }
  };
  const text = await shell(false);
  expect(text.stdout).toBe("…tail of the log\n");
  expect(text.stderr).toBe(`warning: ${NOTE}\n`);
  expect(JSON.parse((await shell(true)).stdout)).toMatchObject({ data: { truncated: true, note: NOTE } });
  await t.close();
});
