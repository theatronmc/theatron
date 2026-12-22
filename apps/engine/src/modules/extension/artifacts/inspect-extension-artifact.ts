import { SUPPORTED_EXTENSION_RUNTIME_ABIS } from "@apeyron-engineering/shared-types/extensions";
import { pluginExactTarget } from "@apeyron-engineering/shared-types";
import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import { fromBufferPromise, type Entry, type ZipFile } from "yauzl";
import { BadRequestException } from "@nestjs/common";
import {
  parseCanonicalExtensionJson,
  validateExtensionManifest,
  validateExtensionRelease,
  type ExtensionManifest,
  type ExtensionRelease,
} from "@apeyron-engineering/shared-types/extensions";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

export const MAX_EXTENSION_ARTIFACT_BYTES = 32 * 1024 * 1024;
const SHARED_PREFIXES = [
  "kotlin/",
  "kotlinx/",
  "com/apeyron/theatron/api/",
  "com/apeyron/theatron/extensions/sdk/",
  "com/apeyron/theatron/extensions/standard/",
  "com/apeyron/theatron/extensions/host/",
  "com/apeyron/theatron/extensions/tooling/",
];
const DESCRIPTORS = new Set(["extension.json", "theatron-extension-runtime.json"]);
const FORBIDDEN = new Set(["plugin.yml", "paper-plugin.yml", "theatron-module.yml", "module-info.class"]);
const decode = (bytes: Buffer) => parseCanonicalExtensionJson(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

const MAX_EXPANDED_BYTES = 64 * 1024 * 1024;

function assertSafePath(name: string, names: Set<string>) {
  if (
    names.size >= 4096 ||
    names.has(name) ||
    name.length > 1024 ||
    name.includes("\\") ||
    name.includes(String.fromCharCode(0)) ||
    name
      .replace(/\/$/, "")
      .split("/")
      .some((p) => !p || p === "." || p === "..") ||
    name.startsWith("META-INF/versions/") ||
    SHARED_PREFIXES.some((p) => name.startsWith(p)) ||
    FORBIDDEN.has(name)
  )
    throw new Error("Forbidden or duplicate archive path");
}

function assertAdmissibleEntry(entry: Entry, limit: number, expanded: number) {
  if (
    entry.isEncrypted() ||
    !entry.canDecodeFileData() ||
    entry.uncompressedSize > limit ||
    expanded + entry.uncompressedSize > MAX_EXPANDED_BYTES
  )
    throw new Error("Unsupported or oversized archive entry");
}

// Prevent the catalog and JVM reader from interpreting different names for one entry.
async function assertConsistentHeaders(zip: ZipFile, entry: Entry, name: string) {
  const local = await zip.readLocalFileHeaderPromise(entry);
  if (
    new TextDecoder("utf-8", { fatal: true }).decode(entry.fileNameRaw) !== name ||
    !local.fileName.equals(entry.fileNameRaw) ||
    local.compressionMethod !== entry.compressionMethod ||
    local.generalPurposeBitFlag !== entry.generalPurposeBitFlag
  )
    throw new Error("Inconsistent archive headers");
}

/** Reads one entry in full, keeping only what the inspection needs: descriptors and the head of each class. */
async function readEntryContent(zip: ZipFile, entry: Entry, name: string, limit: number, alreadyExpanded: number) {
  const stream = await zip.openReadStreamPromise(entry);
  let expanded = alreadyExpanded;
  let size = 0;
  let checksum = 0;
  const kept: Buffer[] = [];
  for await (const raw of stream) {
    const chunk = Buffer.from(raw as Uint8Array);
    size += chunk.length;
    checksum = crc32(chunk, checksum);
    expanded += chunk.length;
    if (size > limit || expanded > MAX_EXPANDED_BYTES) throw new Error("Archive exceeds expanded byte budget");
    if (DESCRIPTORS.has(name)) kept.push(chunk);
    else if (name.endsWith(".class") && size - chunk.length < 8)
      kept.push(chunk.subarray(0, 8 - (size - chunk.length)));
  }
  if (size !== entry.uncompressedSize || checksum !== entry.crc32) throw new Error("Archive size mismatch");
  return { content: Buffer.concat(kept), expanded };
}

function classMajorVersion(content: Buffer) {
  if (
    content.length < 8 ||
    content.readUInt32BE(0) !== 0xcafebabe ||
    content.readUInt16BE(4) === 65535 ||
    content.readUInt16BE(6) < 45
  )
    throw new Error("Invalid or preview JVM bytecode");
  return content.readUInt16BE(6);
}

async function scanArchive(zip: ZipFile) {
  const names = new Set<string>();
  const descriptors = new Map<string, Buffer>();
  let expanded = 0;
  let highestMajor = 45;
  if (zip.entryCount > 4096) throw new Error("Too many archive entries");
  for await (const entry of zip.eachEntry()) {
    const name = entry.fileName;
    assertSafePath(name, names);
    names.add(name);
    const limit = DESCRIPTORS.has(name) ? 1048576 : 8 * 1024 * 1024;
    assertAdmissibleEntry(entry, limit, expanded);
    await assertConsistentHeaders(zip, entry, name);
    const read = await readEntryContent(zip, entry, name, limit, expanded);
    expanded = read.expanded;
    if (DESCRIPTORS.has(name)) descriptors.set(name, read.content);
    if (name.endsWith(".class")) highestMajor = Math.max(highestMajor, classMajorVersion(read.content));
  }
  return { names, descriptors, highestMajor };
}

function assertRuntimeDescriptor(runtime: Record<string, unknown>, names: Set<string>) {
  if (
    !runtime ||
    Array.isArray(runtime) ||
    Object.keys(runtime).sort(compareCodeUnits).join() !== "protocol,runtimeClass" ||
    !(SUPPORTED_EXTENSION_RUNTIME_ABIS as readonly unknown[]).includes(runtime.protocol) ||
    typeof runtime.runtimeClass !== "string" ||
    runtime.runtimeClass.length > 256 ||
    !/^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)+$/.test(runtime.runtimeClass) ||
    !names.has(`${runtime.runtimeClass.replaceAll(".", "/")}.class`)
  )
    throw new Error("Invalid runtime descriptor or missing entrypoint");
}

/** Metadata inspection only: no reflection, compiler or executable extension code in the cloud. */
export async function inspectExtensionArtifact(
  bytes: Buffer,
  envelope: unknown,
): Promise<{
  manifest: ExtensionManifest;
  release: ExtensionRelease;
  runtimeAbi: number;
}> {
  try {
    if (!bytes.length || bytes.length > MAX_EXTENSION_ARTIFACT_BYTES) throw new Error("Invalid artifact size");
    const zip = await fromBufferPromise(bytes, { lazyEntries: true, strictFileNames: true, validateEntrySizes: true });
    let scan: Awaited<ReturnType<typeof scanArchive>>;
    try {
      scan = await scanArchive(zip);
    } finally {
      zip.close();
    }
    const { names, descriptors, highestMajor } = scan;
    const manifestBytes = descriptors.get("extension.json");
    const runtimeBytes = descriptors.get("theatron-extension-runtime.json");
    if (!manifestBytes || !runtimeBytes) throw new Error("Missing extension descriptors");
    const manifest = validateExtensionManifest(decode(manifestBytes));
    if (!manifest.valid) throw new Error("Invalid extension manifest");
    const release = validateExtensionRelease(envelope, manifest.value);
    if (!release.valid || release.value.artifactSha256 !== createHash("sha256").update(bytes).digest("hex"))
      throw new Error("Release does not bind artifact bytes and manifest");
    // Exact target admission follows the shipped runtime matrix; unknown targets fail closed.
    const javaRelease = pluginExactTarget(release.value.target)?.javaRelease;
    if (!javaRelease || highestMajor > javaRelease + 44) throw new Error("Unsupported target bytecode");
    const runtime = decode(runtimeBytes) as Record<string, unknown>;
    assertRuntimeDescriptor(runtime, names);
    return { manifest: manifest.value, release: release.value, runtimeAbi: runtime.protocol as number };
  } catch (error) {
    throw new BadRequestException(
      `Extension artifact rejected: ${error instanceof Error ? error.message : "invalid archive"}`,
    );
  }
}
