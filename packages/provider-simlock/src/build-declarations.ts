import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { readApkDeclarations, type ApkDeclarations } from "./apk-manifest.js";

/**
 * What a build file declares about itself that bears on the app's security, read from the file
 * alone: an APK's manifest, or a simulator .app's Info.plist. Nothing is asked of a device.
 */
export type BuildDeclarations =
  | ({ platform: "android" } & ApkDeclarations)
  | {
      platform: "ios";
      /** NSAppTransportSecurity > NSAllowsArbitraryLoads; false when Info.plist does not have the key. */
      arbitraryLoads: boolean;
    };

/**
 * Undefined when the file is neither, or cannot be read on this machine: an .aab or an archive, an
 * APK without a manifest this reads, a binary Info.plist where there is no `plutil`.
 */
export async function readBuildDeclarations(path: string): Promise<BuildDeclarations | undefined> {
  const ext = extname(path).toLowerCase();
  if (ext === ".apk") {
    const declared = await readApkDeclarations(path);
    return declared && { platform: "android", ...declared };
  }
  if (ext !== ".app") return undefined;
  const plist = join(path, "Info.plist");
  let data: Buffer;
  try {
    data = await readFile(plist);
  } catch {
    return undefined;
  }
  if (data.subarray(0, 6).toString("latin1") !== "bplist") {
    const text = data.toString("utf8");
    if (!/<plist[\s>]/.test(text)) return undefined;
    return { platform: "ios", arbitraryLoads: /<key>\s*NSAllowsArbitraryLoads\s*<\/key>\s*<true\s*\/>/.test(text) };
  }
  try {
    const { stdout } = await promisify(execFile)("plutil", ["-extract", "NSAppTransportSecurity.NSAllowsArbitraryLoads", "raw", "-o", "-", plist], { timeout: 10_000 });
    return { platform: "ios", arbitraryLoads: stdout.trim() === "true" };
  } catch (error) {
    // plutil's answer for a key the file does not have. Anything else (no plutil here) is not a reading.
    const said = `${(error as { stderr?: unknown }).stderr ?? ""}${(error as { stdout?: unknown }).stdout ?? ""}`;
    return /No value at that key path/.test(said) ? { platform: "ios", arbitraryLoads: false } : undefined;
  }
}
