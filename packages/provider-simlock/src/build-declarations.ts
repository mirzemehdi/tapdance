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
      /** With `arbitraryLoads`: the keys of the file in whose presence iOS does not apply it. Absent when there is none. */
      notAppliedFor?: string[];
    };

/** iOS 10 and later leave NSAllowsArbitraryLoads out of account when the file has one of these, whatever its value. */
const NARROWER_KEYS = /<key>\s*(NSAllowsArbitraryLoadsInWebContent|NSAllowsArbitraryLoadsForMedia|NSAllowsLocalNetworking)\s*<\/key>/g;

/**
 * Undefined when the file is neither, or cannot be read on this machine: an .aab or an archive, an
 * APK without a manifest this reads, a binary Info.plist where there is no `plutil` or that `plutil`
 * cannot read.
 */
export async function readBuildDeclarations(path: string): Promise<BuildDeclarations | undefined> {
  const ext = extname(path).toLowerCase();
  if (ext === ".apk") {
    const declared = await readApkDeclarations(path);
    return declared && { platform: "android", ...declared };
  }
  if (ext !== ".app") return undefined;
  const plist = join(path, "Info.plist");
  let text: string;
  try {
    const data = await readFile(plist);
    // A binary plist is read as the XML `plutil` makes of it.
    text = data.subarray(0, 6).toString("latin1") === "bplist" ? (await promisify(execFile)("plutil", ["-convert", "xml1", "-o", "-", plist], { timeout: 10_000 })).stdout : data.toString("utf8");
  } catch {
    return undefined;
  }
  // An Info.plist is a dictionary. Anything else is not a reading: `plutil` takes a file of other bytes for one string.
  if (!/<plist[^>]*>\s*<dict[\s>/]/.test(text)) return undefined;
  const arbitraryLoads = /<key>\s*NSAllowsArbitraryLoads\s*<\/key>\s*<true\s*\/>/.test(text);
  const narrower = arbitraryLoads ? [...text.matchAll(NARROWER_KEYS)].map((m) => m[1]!) : [];
  return { platform: "ios", arbitraryLoads, ...(narrower.length ? { notAppliedFor: narrower } : {}) };
}
