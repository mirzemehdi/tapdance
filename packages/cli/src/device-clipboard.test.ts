import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { expect, it, vi } from "vitest";
import { Tapdance, type DeviceOperation, type DeviceOperationResult, type LeaseHandle } from "@tapdance/sdk";
import { FakeProvider } from "../../sdk/src/testing.js";
import { Output } from "./output.js";

const SECRET = "s3cret-token-1234";

/** Still not a device: FakeProvider whose clipboard holds a text. It answers the length alone only when asked to. */
class ClipboardProvider extends FakeProvider {
  asked: DeviceOperation[] = [];
  async device(_handle: LeaseHandle, operation: DeviceOperation): Promise<DeviceOperationResult> {
    this.asked.push(operation);
    if (operation.kind === "clipboard" && operation.action === "get" && operation.lengthOnly) return { ok: true, message: "The clipboard holds 17 character(s)", data: { length: 17 } };
    return { ok: true, message: `Clipboard: ${SECRET}`, data: { text: SECRET } };
  }
}

// MOCKED: a FakeProvider subclass, and the CLI's `run` wrapper replaced so the command's action gets this test's session. No device.
it("device clipboard get --length prints the length and nothing of the content; with set it is a usage error", async () => {
  const home = await mkdtemp(join(tmpdir(), "td-clipboard-"));
  const cwd = await mkdtemp(join(tmpdir(), "td-clipboard-proj-"));
  const provider = new ClipboardProvider();
  const t = await Tapdance.create({ cwd, env: { TAPDANCE_HOME: home }, session: { id: "clipboard-cli", source: "test" }, provider });
  await t.lease({ platform: "android" });
  const clipboard = async (json: boolean, ...args: string[]) => {
    vi.resetModules();
    vi.doMock("./context.js", async (original) => ({
      ...(await original<typeof import("./context.js")>()),
      run: async (_opts: unknown, body: (session: Tapdance, out: Output) => Promise<void>) => body(t, new Output(json, false)),
    }));
    const printed: string[] = [];
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation((chunk) => (printed.push(String(chunk)), true));
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => (printed.push(String(chunk)), true));
    try {
      const { registerDeviceCommands } = await import("./commands-device.js");
      const program = new Command();
      registerDeviceCommands(program, () => ({}));
      await program.parseAsync(["node", "tapdance", "device", "clipboard", ...args]);
      return printed.join("");
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
      vi.doUnmock("./context.js");
    }
  };
  expect(await clipboard(false, "get", "--length")).toBe("17\n");
  const json = await clipboard(true, "get", "--length");
  expect(JSON.parse(json)).toEqual({ ok: true, message: "The clipboard holds 17 character(s)", data: { length: 17 } });
  expect(json).not.toContain("s3cret");
  expect(provider.asked).toEqual([
    { kind: "clipboard", action: "get", lengthOnly: true },
    { kind: "clipboard", action: "get", lengthOnly: true },
  ]);
  // A plain get prints the content, as before.
  expect(await clipboard(false, "get")).toBe(`${SECRET}\n`);
  expect(provider.asked[2]).toEqual({ kind: "clipboard", action: "get" });
  await expect(clipboard(false, "set", "x", "--length")).rejects.toMatchObject({ code: "USAGE", message: expect.stringContaining("--length") });
  expect(provider.asked).toHaveLength(3);
  await t.close();
});
