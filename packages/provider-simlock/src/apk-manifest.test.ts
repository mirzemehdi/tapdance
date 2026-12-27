import { execFile } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { TapdanceError } from "@tapdance/core";
import { withInstallHintFor } from "./agent-device-errors.js";
import { parseBinaryManifest, parseManifestDeclarations, readApkManifest } from "./apk-manifest.js";
import { readBuildDeclarations } from "./build-declarations.js";
import { SimlockProvider } from "./provider.js";

/**
 * A compiled AndroidManifest.xml as aapt2 writes it (Android's binary XML): a UTF-16 string pool, the
 * resource-id map and a <manifest> start element. `strip` blanks the version attribute names, as some
 * shrinkers do, so only the resource-id map names them. `minSdk` adds an <application> and then a
 * <uses-sdk> start element with that minSdkVersion.
 */
function binaryManifest(opts: { appId: string; versionCode?: number; versionName?: string; strip?: boolean; utf8?: boolean; minSdk?: number | string }): Buffer {
  const strings = [opts.strip ? "" : "versionCode", opts.strip ? "" : "versionName", "package", "manifest", opts.appId, opts.versionName ?? "1.0", "minSdkVersion", "uses-sdk", "application", String(opts.minSdk ?? "")];
  const encoded = strings.map((s) => {
    if (opts.utf8) {
      const bytes = Buffer.from(s, "utf8");
      return Buffer.concat([Buffer.from([s.length, bytes.length]), bytes, Buffer.from([0])]);
    }
    const len = Buffer.alloc(2);
    len.writeUInt16LE(s.length);
    return Buffer.concat([len, Buffer.from(s, "utf16le"), Buffer.alloc(2)]);
  });
  const offsets = Buffer.alloc(strings.length * 4);
  let at = 0;
  encoded.forEach((e, i) => {
    offsets.writeUInt32LE(at, i * 4);
    at += e.length;
  });
  let data = Buffer.concat(encoded);
  if (data.length % 4) data = Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]);
  const poolHeader = Buffer.alloc(28);
  poolHeader.writeUInt16LE(0x0001, 0);
  poolHeader.writeUInt16LE(28, 2);
  poolHeader.writeUInt32LE(28 + offsets.length + data.length, 4);
  poolHeader.writeUInt32LE(strings.length, 8);
  poolHeader.writeUInt32LE(opts.utf8 ? 1 << 8 : 0, 16);
  poolHeader.writeUInt32LE(28 + offsets.length, 20);
  const pool = Buffer.concat([poolHeader, offsets, data]);

  const resMap = Buffer.alloc(16);
  resMap.writeUInt16LE(0x0180, 0);
  resMap.writeUInt16LE(8, 2);
  resMap.writeUInt32LE(16, 4);
  resMap.writeUInt32LE(0x0101021b, 8);
  resMap.writeUInt32LE(0x0101021c, 12);

  const attr = (name: number, raw: number, type: number, value: number) => {
    const a = Buffer.alloc(20);
    a.writeUInt32LE(0xffffffff, 0);
    a.writeUInt32LE(name, 4);
    a.writeUInt32LE(raw, 8);
    a.writeUInt16LE(8, 12);
    a.writeUInt8(type, 15);
    a.writeUInt32LE(value, 16);
    return a;
  };
  const attrs = [attr(0, 0xffffffff, 0x10, opts.versionCode ?? 1), attr(1, 5, 0x03, 5), attr(2, 4, 0x03, 4)];
  const element = Buffer.alloc(36);
  element.writeUInt16LE(0x0102, 0);
  element.writeUInt16LE(16, 2);
  element.writeUInt32LE(36 + attrs.length * 20, 4);
  element.writeUInt32LE(0xffffffff, 12);
  element.writeUInt32LE(0xffffffff, 16);
  element.writeUInt32LE(3, 20);
  element.writeUInt16LE(20, 24);
  element.writeUInt16LE(20, 26);
  element.writeUInt16LE(attrs.length, 28);
  const child = (name: number, childAttrs: Buffer[]) => {
    const e = Buffer.from(element);
    e.writeUInt32LE(36 + childAttrs.length * 20, 4);
    e.writeUInt32LE(name, 20);
    e.writeUInt16LE(childAttrs.length, 28);
    return Buffer.concat([e, ...childAttrs]);
  };
  const usesSdk = opts.minSdk === undefined ? [] : [child(8, []), child(7, [typeof opts.minSdk === "number" ? attr(6, 0xffffffff, 0x10, opts.minSdk) : attr(6, 9, 0x03, 9)])];
  const body = Buffer.concat([pool, resMap, element, ...attrs, ...usesSdk]);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0x0003, 0);
  header.writeUInt16LE(8, 2);
  header.writeUInt32LE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

/** A zip (an APK is one) with stored or deflated entries. */
function zipOf(entries: Array<{ name: string; data: Buffer; deflate?: boolean }>): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name);
    const stored = e.deflate ? deflateRawSync(e.data) : e.data;
    const crc = crc32(e.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(e.deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(e.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(e.deflate ? 8 : 0, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(stored.length, 20);
    c.writeUInt32LE(e.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(offset, 42);
    parts.push(local, name, stored);
    central.push(c, name);
    offset += 30 + name.length + stored.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

describe("reading an APK's package without Android tools (#89)", () => {
  it("parses the package, versionCode and versionName of a binary manifest (UTF-16 and UTF-8 pools)", () => {
    expect(parseBinaryManifest(binaryManifest({ appId: "com.measify.pianolune", versionCode: 3, versionName: "1.2.0" }))).toEqual({ appId: "com.measify.pianolune", versionCode: 3, versionName: "1.2.0" });
    expect(parseBinaryManifest(binaryManifest({ appId: "com.example.app", versionCode: 42, utf8: true }))).toMatchObject({ appId: "com.example.app", versionCode: 42 });
    // Attribute names stripped by a shrinker: the resource-id map still names versionCode.
    expect(parseBinaryManifest(binaryManifest({ appId: "com.example.app", versionCode: 7, strip: true }))).toMatchObject({ appId: "com.example.app", versionCode: 7 });
  });

  it("reads minSdkVersion from <uses-sdk>, after other elements; a codename or no <uses-sdk> leaves it out", async () => {
    expect(parseBinaryManifest(binaryManifest({ appId: "com.example.app", versionCode: 7, minSdk: 24 }))).toEqual({ appId: "com.example.app", versionCode: 7, versionName: "1.0", minSdkVersion: 24 });
    expect(parseBinaryManifest(binaryManifest({ appId: "com.example.app", minSdk: "26", utf8: true }))).toMatchObject({ appId: "com.example.app", minSdkVersion: 26 });
    expect(parseBinaryManifest(binaryManifest({ appId: "com.example.app", minSdk: "Baklava" }))).toEqual({ appId: "com.example.app", versionCode: 1, versionName: "1.0" });
    // A manifest cut off inside <uses-sdk> still names the app.
    const cut = binaryManifest({ appId: "com.example.app", minSdk: 24 });
    expect(parseBinaryManifest(cut.subarray(0, cut.length - 4))).toEqual({ appId: "com.example.app", versionCode: 1, versionName: "1.0" });
    // `aapt2 link` (build-tools 36.0.0, android-36) of a manifest with package com.example.minsdk, a
    // <uses-permission>, then <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="36"> and an <application>.
    const real =
      "UEsDBAAAAAAIAAAAIQBserENBAIAAFQFAAATAAAAQW5kcm9pZE1hbmlmZXN0LnhtbJWTzW7TQBSFz9g1TaE/aUkRtF2yqJBwgQWqWBaxQEJZQMTeNJREbdIoDhVLHqFLHoIFK56JBU+AkOCbm3EztRIJxjoez5l7j8+9Y6dqqJNJTnvaT6U7mo1J9LwOdsAheA3OwCX4Dn6CXyBxUgu0QQ9cgh/gN1hPpCNwAb6AryBDpdA7vTe1JQ1ZDVhJa8x91m/U1anewo1VwpzDSbd0cY15zr1refWd9pVik2oKdj6wmizQ3dQxTwONYM7Ymx917x+iKkezijI9Vq4n4JHvFKunzMvsD4kcE99nlnZrTM57vLLvR3mln+sltXX0grNoc+9Y7QWxIzz1cVhQZeV4KzjOUfpkjkbmPA9dLq0C6YF6ZE3YfaYDrpK8HnEDckqi686mqgf23lPmMbGlra/X1DCFIasTi5hY5SO4Y/IKOxPprrnyvk/I9BUf6aP1uLugu/+TM/sSNogozcfDub31fmcRVW8cnfPjs2to39bOpWA1cW4X7IERGGfOlUCuiTt/0tIfxs3wDyXw3yLejw2eW1zL0b+Whv0Gn24auCXzZkgbgbsRxd0PnNdZCXErYb9pf9WUWwvcZi3XP29FXDP4PYz8+HE7+HWRX2df4FTfz2mov57n9V6FWiq+FfSSSC+JfOwELqv5rd5R16o8ZxG/OsezH9vB83akV89La2dZnZlbcMZ/AVBLAwQAAAAAAAAAACEAC1A2EygAAAAoAAAADgADAHJlc291cmNlcy5hcnNjAAAAAgAMACgAAAAAAAAAAQAcABwAAAAAAAAAAAAAAAABAAAcAAAAAAAAAFBLAQIAAAAAAAAIAAAAIQBserENBAIAAFQFAAATAAAAAAAAAAAAAAAAAAAAAABBbmRyb2lkTWFuaWZlc3QueG1sUEsBAgAAAAAAAAAAAAAhAAtQNhMoAAAAKAAAAA4AAAAAAAAAAAAAAAAANQIAAHJlc291cmNlcy5hcnNjUEsFBgAAAAACAAIAfQAAAIwCAAAAAA==";
    const dir = await mkdtemp(join(tmpdir(), "td-apk-"));
    const apk = join(dir, "minsdk.apk");
    await writeFile(apk, Buffer.from(real, "base64"));
    expect(await readApkManifest(apk)).toEqual({ appId: "com.example.minsdk", versionCode: 3, versionName: "1.2.0", minSdkVersion: 26 });
  });

  it("answers undefined, never throws, for anything else", () => {
    for (const bad of [Buffer.alloc(0), Buffer.from("<manifest package='x'/>"), binaryManifest({ appId: "not a package" }), binaryManifest({ appId: "com.x" }).subarray(0, 60)]) {
      expect(parseBinaryManifest(bad)).toBeUndefined();
    }
  });

  it("reads an APK that Android's own aapt2 linked", async () => {
    // `aapt2 link` (build-tools 36.0.0, android-36) of a manifest with package com.measify.pianolune,
    // versionCode 3 and versionName 1.2.0, and nothing else: 687 bytes.
    const real =
      "UEsDBAAAAAAIAAAAIQAPahMmlgEAAMwDAAATAAAAQW5kcm9pZE1hbmlmZXN0LnhtbJVSu07DQBCci3FiEghGAglESgpE4QAFQpShR0hIVBSYmJAoL8s2SOko+QYKvoCCgi+gRlR8B78Ac8vFcYwiwVnju53b2d3bOwsO3ixAoYaLAuBiMs4z6yqxRTSINvFIPBEvxCvxQXwSNQUkxD3xQLwTNnrwcYkrzkAFt1xFiNHBEAMc8R+Q+b1zTFVfdpbRJNNHyJ0emVMqujib8gbW/+A1zjZIY9vYhYc9YodWgda+sCdU+PQb0irJKmCcIdlAavWZJ2SeDrP6SNIqVk0VnsT3JXMLI9phGrGHG846+za7mfALcYg6v5jqNnf6ovRyeT0Tuy7Zu5wj+sZiT9fnSISB5NYeiZwiJNekzse1ZF+TE+jqW1RG1DRYme5eMKNv/9FM7g+4Uw5fmH5nSm0UlKoRka1UTEC5jKp7D3xxONJf2uSfM7weC1yv8CuZd1mRmKnOtcZauUPdB1i24ayM36bh5oii8Sua/UXOZcOVDVfNafV6KcO5pt6DTB495k29KlMv5C5+4uvZMufP66xcX8bnVzP69Q1QSwMEAAAAAAAAAAAhAAtQNhMoAAAAKAAAAA4AAQByZXNvdXJjZXMuYXJzYwACAAwAKAAAAAAAAAABABwAHAAAAAAAAAAAAAAAAAEAABwAAAAAAAAAUEsBAgAAAAAAAAgAAAAhAA9qEyaWAQAAzAMAABMAAAAAAAAAAAAAAAAAAAAAAEFuZHJvaWRNYW5pZmVzdC54bWxQSwECAAAAAAAAAAAAACEAC1A2EygAAAAoAAAADgAAAAAAAAAAAAAAAADHAQAAcmVzb3VyY2VzLmFyc2NQSwUGAAAAAAIAAgB9AAAAHAIAAAAA";
    const dir = await mkdtemp(join(tmpdir(), "td-apk-"));
    const apk = join(dir, "aapt2.apk");
    await writeFile(apk, Buffer.from(real, "base64"));
    expect(await readApkManifest(apk)).toEqual({ appId: "com.measify.pianolune", versionCode: 3, versionName: "1.2.0" });
  });

  it("reads AndroidManifest.xml out of an APK, stored or deflated", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-apk-"));
    const manifest = binaryManifest({ appId: "com.measify.pianolune", versionCode: 3 });
    for (const deflate of [false, true]) {
      const apk = join(dir, `app-${deflate}.apk`);
      await writeFile(apk, zipOf([{ name: "classes.dex", data: Buffer.from("dex") }, { name: "AndroidManifest.xml", data: manifest, deflate }]));
      expect(await readApkManifest(apk)).toEqual({ appId: "com.measify.pianolune", versionCode: 3, versionName: "1.0" });
    }
    const noManifest = join(dir, "none.apk");
    await writeFile(noManifest, zipOf([{ name: "classes.dex", data: Buffer.from("dex") }]));
    expect(await readApkManifest(noManifest)).toBeUndefined();
    const notZip = join(dir, "text.apk");
    await writeFile(notZip, "APK");
    expect(await readApkManifest(notZip)).toBeUndefined();
    expect(await readApkManifest(join(dir, "missing.apk"))).toBeUndefined();
  });
});

/**
 * A compiled manifest with a <manifest> and an <application> element. Each application attribute is a
 * boolean, or `"@"` for a value that names a resource. `strip` blanks the attribute names, so only the
 * resource-id map names them; `root` replaces the first element's name.
 */
function declaringManifest(application: Record<string, boolean | "@"> | undefined, opts: { strip?: boolean; root?: string } = {}): Buffer {
  const ids: Record<string, number> = { debuggable: 0x0101000f, allowBackup: 0x01010280, usesCleartextTraffic: 0x010104ec, networkSecurityConfig: 0x01010527, label: 0x01010001 };
  const names = Object.keys(application ?? {});
  const strings = [...names.map((n) => (opts.strip ? "" : n)), "package", opts.root ?? "manifest", "application", "com.example.app"];
  const at = (s: string) => strings.lastIndexOf(s);
  const encoded = strings.map((s) => {
    const len = Buffer.alloc(2);
    len.writeUInt16LE(s.length);
    return Buffer.concat([len, Buffer.from(s, "utf16le"), Buffer.alloc(2)]);
  });
  const offsets = Buffer.alloc(strings.length * 4);
  let offset = 0;
  encoded.forEach((e, i) => {
    offsets.writeUInt32LE(offset, i * 4);
    offset += e.length;
  });
  let data = Buffer.concat(encoded);
  if (data.length % 4) data = Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]);
  const poolHeader = Buffer.alloc(28);
  poolHeader.writeUInt16LE(0x0001, 0);
  poolHeader.writeUInt16LE(28, 2);
  poolHeader.writeUInt32LE(28 + offsets.length + data.length, 4);
  poolHeader.writeUInt32LE(strings.length, 8);
  poolHeader.writeUInt32LE(28 + offsets.length, 20);
  const resMap = Buffer.alloc(8 + names.length * 4);
  resMap.writeUInt16LE(0x0180, 0);
  resMap.writeUInt16LE(8, 2);
  resMap.writeUInt32LE(resMap.length, 4);
  names.forEach((n, i) => resMap.writeUInt32LE(ids[n] ?? 0x01010000, 8 + i * 4));
  const attr = (name: number, type: number, value: number) => {
    const a = Buffer.alloc(20);
    a.writeUInt32LE(0xffffffff, 0);
    a.writeUInt32LE(name, 4);
    a.writeUInt32LE(0xffffffff, 8);
    a.writeUInt16LE(8, 12);
    a.writeUInt8(type, 15);
    a.writeUInt32LE(value, 16);
    return a;
  };
  const element = (name: string, attrs: Buffer[]) => {
    const e = Buffer.alloc(36);
    e.writeUInt16LE(0x0102, 0);
    e.writeUInt16LE(16, 2);
    e.writeUInt32LE(36 + attrs.length * 20, 4);
    e.writeUInt32LE(0xffffffff, 16);
    e.writeUInt32LE(at(name), 20);
    e.writeUInt16LE(20, 24);
    e.writeUInt16LE(20, 26);
    e.writeUInt16LE(attrs.length, 28);
    return Buffer.concat([e, ...attrs]);
  };
  const body = Buffer.concat([
    poolHeader,
    offsets,
    data,
    resMap,
    element(opts.root ?? "manifest", [attr(at("package"), 0x03, at("com.example.app"))]),
    // A boolean is type 0x12 with all ones for true; a reference to a resource is type 0x01.
    ...(application ? [element("application", names.map((n, i) => (application[n] === "@" ? attr(i, 0x01, 0x7f050000) : attr(i, 0x12, application[n] ? 0xffffffff : 0))))] : []),
  ]);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(0x0003, 0);
  header.writeUInt16LE(8, 2);
  header.writeUInt32LE(8 + body.length, 4);
  return Buffer.concat([header, body]);
}

describe("what a build declares about itself, read from the file alone", () => {
  it("reads debuggable, cleartext traffic and backup from the <application> element, by name or by resource id", () => {
    expect(parseManifestDeclarations(declaringManifest({ debuggable: true, usesCleartextTraffic: true, allowBackup: false }))).toEqual({ debuggable: true, usesCleartextTraffic: true, allowBackup: false });
    expect(parseManifestDeclarations(declaringManifest({ debuggable: false, allowBackup: true, networkSecurityConfig: "@" }, { strip: true }))).toEqual({ debuggable: false, allowBackup: true, networkSecurityConfig: true });
  });

  it("leaves out what the manifest does not declare, and says so when a value names a resource", () => {
    // Near misses: another attribute of the element, an <application> with no attribute, no <application> at all.
    expect(parseManifestDeclarations(declaringManifest({ label: true }))).toEqual({});
    expect(parseManifestDeclarations(declaringManifest({}))).toEqual({});
    expect(parseManifestDeclarations(declaringManifest(undefined))).toEqual({});
    expect(parseManifestDeclarations(declaringManifest({ allowBackup: "@" }))).toEqual({ allowBackup: "unread" });
  });

  it("answers undefined, never throws, for bytes that are not a manifest", () => {
    for (const bad of [Buffer.alloc(0), Buffer.from("<manifest/>"), declaringManifest({ debuggable: true }, { root: "resources" }), declaringManifest({ debuggable: true }).subarray(0, 60)]) {
      expect(parseManifestDeclarations(bad)).toBeUndefined();
    }
  });

  it("reads an APK that Android's own aapt2 linked", async () => {
    // `aapt2 link` (build-tools 36.0.0, android-37.0) of a manifest whose <application> has label,
    // debuggable="true", usesCleartextTraffic="true" and allowBackup="false", and one activity: 895 bytes.
    const real =
      "UEsDBAAAAAAIAAAAIQBKhNQ9ZQIAABgGAAATAAAAQW5kcm9pZE1hbmlmZXN0LnhtbJVUuW4TURQ9z2MnQ+I1MeCEVEhIERI20IDoWEQFNCBKpCGOEyveNDMOASGUAlFF1NR8ARUVBSVfwAdQU9LDudd37PEQS/BG5y3n7vc924OPxhLgsIUTD9jEbLxN7cuYyK4T94k28Yb4QHwhvhM5B2wTz4jXxDviPfGR+Ex8I34Q5RzQIV4RJ8RX4hdRQA8BnmOXK5DHgKc+T8AK4+1SMsYeP9HpKe9zPsIIQ4SIuZesSrTp0vYxTwd4SjZERGZIDljF4Rxzl3NbfWUlj6bRq/QdULLHU7zQb8Ccejy9wB3ud6gzZmZAnWtE7YixJOvAcj3i/IT7AB1+XVoANc5DRh3xLLqnx9r4B62krlkPS2jiIU/Sm9v0EHN3SMR4SamHa5RflVvk7ob29h7tdvROQuutr5XNWy6TG1AaMmJXtaQXI349rSpQ/Unmdcu8qfUHWoNU0NRc52Ndxj4tY2rcQotfRPk+ZX3qRLSYj9o0zy2NfcA11J63/srOVw8DnjqqEWsNI7uzQG8ZaGhmkntHX1eftzrWfrcXdPp/bGZvy5++jiuE3CNw7HzchPwmnfOIClElijnnLhBbxIg4Jn7mnQsLzkUEqNXQGwR+c9S04/K7rOJTipdxVmV1Vj4Zolcwuc8n74xb0pcjecIrGbeS0rtk3Kr9R4he2eTnuK4bt27c+Yyt7Bsprmb5PtA3Oct3w/LNpfLNp+w2jVtOcRfFh/Uk60tixCkfMtYsRj4VQ0bFaqgk/ZzFWJO1PpFPucT2TEYvqauQilk9pS7pfdFiFo3zMr6SurK+Ej5bl5d5G8kbcAvezB9QSwMEAAAAAAAAAAAhAAtQNhMoAAAAKAAAAA4AAgByZXNvdXJjZXMuYXJzYwAAAgAMACgAAAAAAAAAAQAcABwAAAAAAAAAAAAAAAABAAAcAAAAAAAAAFBLAQIAAAAAAAAIAAAAIQBKhNQ9ZQIAABgGAAATAAAAAAAAAAAAAAAAAAAAAABBbmRyb2lkTWFuaWZlc3QueG1sUEsBAgAAAAAAAAAAAAAhAAtQNhMoAAAAKAAAAA4AAAAAAAAAAAAAAAAAlgIAAHJlc291cmNlcy5hcnNjUEsFBgAAAAACAAIAfQAAAOwCAAAAAA==";
    const dir = await mkdtemp(join(tmpdir(), "td-declared-"));
    const apk = join(dir, "aapt2.apk");
    await writeFile(apk, Buffer.from(real, "base64"));
    expect(await readBuildDeclarations(apk)).toEqual({ platform: "android", debuggable: true, usesCleartextTraffic: true, allowBackup: false });
  });

  it("reads an APK's manifest and a simulator app's XML Info.plist, and nothing else", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-declared-"));
    const apk = join(dir, "app-debug.apk");
    await writeFile(apk, zipOf([{ name: "AndroidManifest.xml", data: declaringManifest({ debuggable: true }), deflate: true }]));
    expect(await readBuildDeclarations(apk)).toEqual({ platform: "android", debuggable: true });

    const plist = (dict: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n<key>CFBundleIdentifier</key><string>com.example.Demo</string>\n${dict}</dict></plist>\n`;
    const app = async (name: string, dict: string) => {
      await mkdir(join(dir, name));
      await writeFile(join(dir, name, "Info.plist"), plist(dict));
      return readBuildDeclarations(join(dir, name));
    };
    expect(await app("Open.app", "<key>NSAppTransportSecurity</key>\n<dict>\n\t<key>NSAllowsArbitraryLoads</key>\n\t<true/>\n</dict>\n")).toEqual({ platform: "ios", arbitraryLoads: true });
    // Near misses: the key set to false, a key that only starts the same way, no such dictionary.
    expect(await app("Off.app", "<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><false/></dict>")).toEqual({ platform: "ios", arbitraryLoads: false });
    expect(await app("Web.app", "<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoadsInWebContent</key><true/></dict>")).toEqual({ platform: "ios", arbitraryLoads: false });
    expect(await app("Plain.app", "")).toEqual({ platform: "ios", arbitraryLoads: false });
    // iOS does not apply the key when one of three others is in the file, whatever their value.
    expect(await app("Narrowed.app", "<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/><key>NSAllowsLocalNetworking</key><false/><key>NSAllowsArbitraryLoadsInWebContent</key><true/></dict>")).toEqual({
      platform: "ios",
      arbitraryLoads: true,
      notAppliedFor: ["NSAllowsLocalNetworking", "NSAllowsArbitraryLoadsInWebContent"],
    });

    // Not read: an .aab, an archive, an APK with no manifest, an .app with no Info.plist, a file that is not a plist.
    await writeFile(join(dir, "app.aab"), zipOf([{ name: "base/manifest/AndroidManifest.xml", data: declaringManifest({ debuggable: true }) }]));
    await writeFile(join(dir, "Demo.zip"), zipOf([{ name: "Demo.app/Info.plist", data: Buffer.from(plist("")) }]));
    await writeFile(join(dir, "empty.apk"), zipOf([{ name: "classes.dex", data: Buffer.from("dex") }]));
    await mkdir(join(dir, "Bare.app"));
    await mkdir(join(dir, "Text.app"));
    await writeFile(join(dir, "Text.app", "Info.plist"), "not a property list");
    for (const name of ["app.aab", "Demo.zip", "empty.apk", "Bare.app", "Text.app", "Missing.app"]) expect(await readBuildDeclarations(join(dir, name)), name).toBeUndefined();
  });

  it.skipIf(process.platform !== "darwin")("reads a binary Info.plist through plutil (macOS only)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-declared-"));
    const run = promisify(execFile);
    for (const [name, dict, expected] of [
      ["Open.app", "<key>NSAppTransportSecurity</key><dict><key>NSAllowsArbitraryLoads</key><true/></dict>", true],
      ["Plain.app", "", false],
    ] as const) {
      await mkdir(join(dir, name));
      const file = join(dir, name, "Info.plist");
      await writeFile(file, `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>com.example.Demo</string>${dict}</dict></plist>\n`);
      await run("plutil", ["-convert", "binary1", file]);
      expect(await readBuildDeclarations(join(dir, name)), name).toEqual({ platform: "ios", arbitraryLoads: expected });
    }
    // A file that starts as a binary plist and is not one is not a reading: it must not pass for a file without the key.
    await mkdir(join(dir, "Corrupt.app"));
    await writeFile(join(dir, "Corrupt.app", "Info.plist"), "bplist00garbage");
    expect(await readBuildDeclarations(join(dir, "Corrupt.app"))).toBeUndefined();
  });
});

describe("a refused upload names the package (#109, MOCKED agent-device client)", () => {
  const handle = { provider: "simlock", leaseId: "l", sessionId: "s", platform: "android", deviceId: "emulator-5554", providerData: { baseUrl: "http://x", agentDeviceSession: "td-x", deviceKey: "android:mobile:emulator-5554", tenant: "local", runId: "r", clientId: "c" } } as never;
  const conn = { kind: "local", baseUrl: "http://x", token: "t", tenant: "local", runId: "r", clientId: "c", source: "test" } as const;
  const refusing = (message: string) =>
    new (class extends SimlockProvider {
      protected override agentClient() {
        return { apps: { install: async () => Promise.reject({ code: "COMMAND_FAILED", message }) } } as never;
      }
    })(conn);

  it("reads the package from the uploaded APK when adb's message does not name it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-apk-"));
    const apk = join(dir, "androidApp-debug.apk");
    await writeFile(apk, zipOf([{ name: "AndroidManifest.xml", data: binaryManifest({ appId: "com.measify.pianolune", versionCode: 2 }), deflate: true }]));
    const error = (await refusing("failed to install: Failure [INSTALL_FAILED_VERSION_DOWNGRADE: Downgrade detected: Update version code 2 is older than current 3]")
      .installApp(handle, apk)
      .catch((e: unknown) => e)) as TapdanceError;
    expect(error.details).toMatchObject({ reason: "INSTALL_DOWNGRADE", appId: "com.measify.pianolune" });
    expect(error.hint).toContain("com.measify.pianolune");
    expect(error.hint).not.toMatch(/<[A-Za-z]+>/);
    for (const surface of ["cli", "mcp"] as const) {
      const hint = (withInstallHintFor(error, surface) as TapdanceError).hint!;
      expect(hint).toContain(surface === "cli" ? "`tapdance app uninstall com.measify.pianolune`" : 'uninstall_app {app_id: "com.measify.pianolune"}');
      expect(hint).not.toMatch(/<[A-Za-z]+>/);
    }
  });

  it("takes the package from adb's own message for a signature refusal, and never leaves a placeholder", async () => {
    const dir = await mkdtemp(join(tmpdir(), "td-apk-"));
    const notReadable = join(dir, "app.apk");
    await writeFile(notReadable, "not a zip");
    const adb = "failed to install /tmp/agent-device-artifact-upload-fqjnAf/androidApp-debug.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package com.measify.pianolune signatures do not match newer version; ignoring!]";
    const named = (await refusing(adb).installApp(handle, notReadable).catch((e: unknown) => e)) as TapdanceError;
    expect(named.details).toMatchObject({ reason: "INSTALL_SIGNATURE", appId: "com.measify.pianolune" });
    expect((withInstallHintFor(named, "cli") as TapdanceError).hint).toContain("`tapdance app uninstall com.measify.pianolune`");
    // Neither the APK nor adb names it: the hint says where to look instead of printing <appId>.
    const unnamed = (await refusing("Failure [INSTALL_FAILED_VERSION_DOWNGRADE]").installApp(handle, notReadable).catch((e: unknown) => e)) as TapdanceError;
    expect(unnamed.details?.["appId"]).toBeUndefined();
    for (const surface of ["cli", "mcp"] as const) expect((withInstallHintFor(unnamed, surface) as TapdanceError).hint).not.toMatch(/<[A-Za-z]+>/);
    expect((withInstallHintFor(unnamed, "cli") as TapdanceError).hint).toContain("`tapdance app list`");
  });
});
