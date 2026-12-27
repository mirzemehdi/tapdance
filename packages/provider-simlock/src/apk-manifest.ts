import { open } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { readZipEntries } from "./ci-artifacts.js";

/**
 * Reads an APK's package name and version from its compiled AndroidManifest.xml, in TypeScript, so the
 * host can name the app it just installed (#89) without aapt2 or apkanalyzer. Bounded and defensive:
 * anything unexpected answers undefined, never an error.
 */

export interface ApkManifest {
  /** The application id, e.g. com.example.app. */
  appId: string;
  versionCode?: number;
  versionName?: string;
  /** The lowest API level the app runs on, from <uses-sdk>; absent when the manifest names none or names a codename. */
  minSdkVersion?: number;
}

const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
/** android:versionCode and android:versionName, for manifests whose attribute names were stripped. */
const VERSION_CODE_ID = 0x0101021b;
const VERSION_NAME_ID = 0x0101021c;
const MIN_SDK_VERSION_ID = 0x0101020c;
const APP_ID = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;

/** The compiled AndroidManifest.xml of an APK, or undefined when the file has none this can read. */
async function manifestOf(apkPath: string): Promise<Buffer | undefined> {
  const entries = await readZipEntries(apkPath, 100_000);
  const entry = entries.find((e) => e.name === "AndroidManifest.xml");
  if (!entry || (entry.method !== 0 && entry.method !== 8) || entry.size > MAX_MANIFEST_BYTES || entry.compressedSize > MAX_MANIFEST_BYTES) return undefined;
  const fh = await open(apkPath, "r");
  try {
    const local = Buffer.alloc(30);
    await fh.read(local, 0, 30, entry.localOffset);
    if (local.readUInt32LE(0) !== 0x04034b50) return undefined;
    const start = entry.localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28);
    const raw = Buffer.alloc(entry.compressedSize);
    await fh.read(raw, 0, entry.compressedSize, start);
    return entry.method === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_MANIFEST_BYTES }) : raw;
  } finally {
    await fh.close();
  }
}

export async function readApkManifest(apkPath: string): Promise<ApkManifest | undefined> {
  try {
    const data = await manifestOf(apkPath);
    return data && parseBinaryManifest(data);
  } catch {
    return undefined;
  }
}

/**
 * What an APK's <application> element declares that bears on the app's security. A name is absent
 * when the manifest does not declare it; `unread` when it is declared in a form this does not read
 * (a reference to a resource).
 */
export interface ApkDeclarations {
  debuggable?: boolean | "unread";
  usesCleartextTraffic?: boolean | "unread";
  allowBackup?: boolean | "unread";
  /** The manifest names a network security configuration: a file of the build that this does not read. */
  networkSecurityConfig?: true;
}

/** The attributes read, by their resource id, for manifests whose attribute names were stripped. */
const DECLARATION_IDS: Record<number, keyof ApkDeclarations> = { 0x0101000f: "debuggable", 0x01010280: "allowBackup", 0x010104ec: "usesCleartextTraffic", 0x01010527: "networkSecurityConfig" };
const DECLARATION_NAMES = new Set<string>(Object.values(DECLARATION_IDS));

export async function readApkDeclarations(apkPath: string): Promise<ApkDeclarations | undefined> {
  try {
    const data = await manifestOf(apkPath);
    return data && parseManifestDeclarations(data);
  } catch {
    return undefined;
  }
}

/** The <application> element's declarations from Android's binary XML; undefined when the bytes are not a manifest. */
export function parseManifestDeclarations(buf: Buffer): ApkDeclarations | undefined {
  if (buf.length < 8 || buf.readUInt16LE(0) !== 0x0003) return undefined;
  let strings: string[] = [];
  let resourceIds: number[] = [];
  let manifest = false;
  let p = buf.readUInt16LE(2);
  for (let chunks = 0; p + 8 <= buf.length && chunks < 100_000; chunks++) {
    const type = buf.readUInt16LE(p);
    const headerSize = buf.readUInt16LE(p + 2);
    const size = buf.readUInt32LE(p + 4);
    if (size < 8 || p + size > buf.length) return undefined;
    if (type === 0x0001) strings = readStringPool(buf, p, headerSize, size);
    else if (type === 0x0180) resourceIds = Array.from({ length: Math.floor((size - headerSize) / 4) }, (_, i) => buf.readUInt32LE(p + headerSize + i * 4));
    else if (type === 0x0102) {
      const ext = p + headerSize;
      if (ext + 20 > p + size) return undefined;
      const element = strings[buf.readUInt32LE(ext + 4)];
      // The first element is <manifest>; anything else is not an Android manifest.
      if (!manifest && element !== "manifest") return undefined;
      manifest = true;
      if (element === "application") {
        const attrStart = buf.readUInt16LE(ext + 8);
        const attrSize = buf.readUInt16LE(ext + 10);
        const attrCount = buf.readUInt16LE(ext + 12);
        const out: ApkDeclarations = {};
        for (let i = 0; i < attrCount; i++) {
          const a = ext + attrStart + i * attrSize;
          if (a + 20 > p + size) break;
          const nameIndex = buf.readUInt32LE(a + 4);
          const text = strings[nameIndex] ?? "";
          const name = DECLARATION_IDS[resourceIds[nameIndex] ?? -1] ?? (DECLARATION_NAMES.has(text) ? (text as keyof ApkDeclarations) : undefined);
          if (name === undefined) continue;
          if (name === "networkSecurityConfig") out.networkSecurityConfig = true;
          // A boolean is 0 or all ones; a value that names a resource cannot be read from the manifest alone.
          else out[name] = buf.readUInt8(a + 15) === 0x12 ? buf.readUInt32LE(a + 16) !== 0 : "unread";
        }
        return out;
      }
    }
    p += size;
  }
  // A manifest with no <application> element declares none of them.
  return manifest ? {} : undefined;
}

/** The <manifest> element's package, versionCode and versionName, and <uses-sdk>'s minSdkVersion, from Android's binary XML. */
export function parseBinaryManifest(buf: Buffer): ApkManifest | undefined {
  if (buf.length < 8 || buf.readUInt16LE(0) !== 0x0003) return undefined;
  let strings: string[] = [];
  let resourceIds: number[] = [];
  let manifest: ApkManifest | undefined;
  let p = buf.readUInt16LE(2);
  for (let chunks = 0; p + 8 <= buf.length && chunks < 100_000; chunks++) {
    const type = buf.readUInt16LE(p);
    const headerSize = buf.readUInt16LE(p + 2);
    const size = buf.readUInt32LE(p + 4);
    if (size < 8 || p + size > buf.length) return manifest;
    if (type === 0x0001) strings = readStringPool(buf, p, headerSize, size);
    else if (type === 0x0180) resourceIds = Array.from({ length: Math.floor((size - headerSize) / 4) }, (_, i) => buf.readUInt32LE(p + headerSize + i * 4));
    else if (type === 0x0102) {
      // RES_XML_START_ELEMENT: the first one is <manifest>; <uses-sdk> is read after it, the others are passed over.
      const ext = p + headerSize;
      if (ext + 20 > p + size) return manifest;
      const element = strings[buf.readUInt32LE(ext + 4)];
      if (!manifest && element !== "manifest") return undefined;
      if (manifest && element !== "uses-sdk") {
        p += size;
        continue;
      }
      const attrStart = buf.readUInt16LE(ext + 8);
      const attrSize = buf.readUInt16LE(ext + 10);
      const attrCount = buf.readUInt16LE(ext + 12);
      let appId: string | undefined;
      let versionCode: number | undefined;
      let versionName: string | undefined;
      let minSdkVersion: number | undefined;
      for (let i = 0; i < attrCount; i++) {
        const a = ext + attrStart + i * attrSize;
        if (a + 20 > p + size) break;
        const nameIndex = buf.readUInt32LE(a + 4);
        const name = strings[nameIndex] ?? "";
        const resId = resourceIds[nameIndex];
        const rawIndex = buf.readUInt32LE(a + 8);
        const dataType = buf.readUInt8(a + 15);
        const value = buf.readUInt32LE(a + 16);
        const text = rawIndex !== 0xffffffff ? strings[rawIndex] : dataType === 0x03 ? strings[value] : undefined;
        if (name === "package") appId = text;
        else if (name === "versionCode" || resId === VERSION_CODE_ID) {
          if (dataType === 0x10 || dataType === 0x11) versionCode = value;
          else if (text && /^\d+$/.test(text)) versionCode = Number(text);
        } else if (name === "versionName" || resId === VERSION_NAME_ID) versionName = text;
        else if (name === "minSdkVersion" || resId === MIN_SDK_VERSION_ID) {
          if (dataType === 0x10 || dataType === 0x11) minSdkVersion = value;
          else if (text && /^\d+$/.test(text)) minSdkVersion = Number(text);
        }
      }
      if (manifest) return { ...manifest, ...(minSdkVersion !== undefined ? { minSdkVersion } : {}) };
      if (!appId || !APP_ID.test(appId) || appId.length > 255) return undefined;
      manifest = { appId, ...(versionCode !== undefined ? { versionCode } : {}), ...(versionName ? { versionName: versionName.slice(0, 100) } : {}) };
    }
    p += size;
  }
  return manifest;
}

function readStringPool(buf: Buffer, chunk: number, headerSize: number, size: number): string[] {
  const count = buf.readUInt32LE(chunk + 8);
  const utf8 = (buf.readUInt32LE(chunk + 16) & (1 << 8)) !== 0;
  const stringsStart = chunk + buf.readUInt32LE(chunk + 20);
  const end = chunk + size;
  const out: string[] = [];
  for (let i = 0; i < Math.min(count, 200_000); i++) {
    const offsetAt = chunk + headerSize + i * 4;
    if (offsetAt + 4 > end) break;
    let q = stringsStart + buf.readUInt32LE(offsetAt);
    if (q >= end) {
      out.push("");
      continue;
    }
    if (utf8) {
      // UTF-16 length, then UTF-8 byte length, each one or two bytes.
      q += buf[q]! & 0x80 ? 2 : 1;
      let len = buf[q]!;
      if (len & 0x80) {
        len = ((len & 0x7f) << 8) | buf[q + 1]!;
        q += 2;
      } else q += 1;
      out.push(q + len <= end ? buf.toString("utf8", q, q + len) : "");
    } else {
      let len = buf.readUInt16LE(q);
      if (len & 0x8000) {
        len = ((len & 0x7fff) << 16) | buf.readUInt16LE(q + 2);
        q += 4;
      } else q += 2;
      out.push(q + len * 2 <= end ? buf.toString("utf16le", q, q + len * 2) : "");
    }
  }
  return out;
}
