import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export interface GestureBundlePreflightLimits {
  archiveBytes: number;
  entries: number;
  files: number;
  expandedBytes: number;
  fileBytes: number;
  compressionRatio: number;
  pathBytes: number;
  jsonDepth: number;
  jsonNodes: number;
  stringBytes: number;
  diagnostics: number;
  processingMilliseconds: number;
}

export const DEFAULT_GESTURE_PREFLIGHT_LIMITS: Readonly<GestureBundlePreflightLimits> = {
  archiveBytes: 8 * 1024 * 1024,
  entries: 128,
  files: 64,
  expandedBytes: 32 * 1024 * 1024,
  fileBytes: 8 * 1024 * 1024,
  compressionRatio: 100,
  pathBytes: 240,
  jsonDepth: 64,
  jsonNodes: 100_000,
  stringBytes: 16 * 1024,
  diagnostics: 256,
  processingMilliseconds: 5_000,
};

export interface GestureBundleDiagnostic {
  severity: "error" | "warning";
  code: string;
  path?: string;
  bone?: string;
  clip?: string;
  keyframe?: number;
  marker?: number;
  rule?: string;
  message: string;
}

export interface GestureBundleInventoryFile {
  path: string;
  mediaType: string;
  size: number;
  sha256: string;
}

export interface GestureBundleInventory {
  schemaVersion: 1;
  profile: "gesture-bundle-preflight-v1";
  files: GestureBundleInventoryFile[];
}

interface GestureBundleProvenanceClaims {
  schemaVersion: 1;
  creator: string;
  source: string;
  licence: string;
  redistributionRights: boolean;
  publicPackAcknowledged: boolean;
  magicGesturesInputsAccepted: false;
}

export interface GestureBundleProvenance extends GestureBundleProvenanceClaims {
  inventorySha256: string;
}

interface CanonicalArtifact {
  bytes: Uint8Array;
  sha256: string;
}

export interface GestureBundlePreflightResult {
  ok: boolean;
  inventory: GestureBundleInventory;
  provenance: GestureBundleProvenance | null;
  diagnostics: GestureBundleDiagnostic[];
  /** Validated source bytes for the next offline compiler stage; never serialized. */
  acceptedSource: {
    modelPath: string;
    model: Readonly<Record<string, unknown>>;
  } | null;
  artifacts: {
    inventory: CanonicalArtifact;
    provenance: CanonicalArtifact;
    diagnostics: CanonicalArtifact;
  };
}

const decoder = new TextDecoder("utf-8", { fatal: true });
const encoder = new TextEncoder();

function pathDiagnostics(paths: readonly string[], limits: GestureBundlePreflightLimits): GestureBundleDiagnostic[] {
  const diagnostics: GestureBundleDiagnostic[] = [];
  const canonicalPaths = new Map<string, string>();
  for (const path of paths) {
    diagnostics.push(...validatePath(path, limits));
    const collisionKey = path.normalize("NFC").toLowerCase();
    const previous = canonicalPaths.get(collisionKey);
    if (previous !== undefined) {
      diagnostics.push(error("path_collision", `Entry collides case-insensitively with ${previous}`, path));
    } else {
      canonicalPaths.set(collisionKey, path);
    }
  }
  return diagnostics;
}

function fileKindDiagnostics(
  paths: readonly string[],
  extracted: Readonly<Record<string, Uint8Array>>,
): GestureBundleDiagnostic[] {
  const diagnostics: GestureBundleDiagnostic[] = [];
  for (const path of paths) {
    if (path === "manifest.json" || path.endsWith(".bbmodel") || path.endsWith(".png")) {
      const bytes = extracted[path];
      if (path.endsWith(".png") && bytes && !hasPngSignature(bytes)) {
        diagnostics.push(error("png_invalid", "Texture does not have a PNG signature", path));
      }
      continue;
    }
    diagnostics.push(
      error("unsupported_file", "Only one .bbmodel, manifest.json and local PNG textures are allowed", path),
    );
  }
  return diagnostics;
}

function inspectModelSource(
  modelPaths: readonly string[],
  extracted: Readonly<Record<string, Uint8Array>>,
  paths: string[],
  limits: GestureBundlePreflightLimits,
  started: number,
): { diagnostics: GestureBundleDiagnostic[]; acceptedModel: Record<string, unknown> | null } {
  const diagnostics: GestureBundleDiagnostic[] = [];
  let acceptedModel: Record<string, unknown> | null = null;
  const [modelPath] = modelPaths;
  if (modelPaths.length !== 1 || !modelPath) {
    diagnostics.push(error("bbmodel_count", "Bundle must contain exactly one .bbmodel source"));
    return { diagnostics, acceptedModel };
  }
  const modelBytes = extracted[modelPath];
  if (!modelBytes) return { diagnostics, acceptedModel };
  try {
    const model = JSON.parse(decoder.decode(modelBytes));
    diagnostics.push(...validateJsonTree(model, modelPath, limits, started));
    if (!model || typeof model !== "object" || Array.isArray(model)) {
      diagnostics.push(error("bbmodel_root_invalid", ".bbmodel source root must be a JSON object", modelPath));
    } else {
      acceptedModel = model as Record<string, unknown>;
      diagnostics.push(...scanModel(model, modelPath, limits, started));
      diagnostics.push(...validateTextureReferences(model, modelPath, paths, limits, started));
    }
  } catch {
    diagnostics.push(error("bbmodel_invalid", ".bbmodel source must be valid UTF-8 JSON", modelPath));
  }
  return { diagnostics, acceptedModel };
}

function inspectManifest(
  manifestBytes: Uint8Array | undefined,
  limits: GestureBundlePreflightLimits,
  started: number,
): { diagnostics: GestureBundleDiagnostic[]; provenance: GestureBundleProvenanceClaims | null } {
  const diagnostics: GestureBundleDiagnostic[] = [];
  let provenance: GestureBundleProvenanceClaims | null = null;
  if (!manifestBytes) {
    diagnostics.push(error("manifest_missing", "manifest.json is required for provenance"));
  } else {
    try {
      const manifest = JSON.parse(decoder.decode(manifestBytes));
      diagnostics.push(...validateJsonTree(manifest, "manifest.json", limits, started));
      provenance = parseProvenance(manifest);
    } catch (cause) {
      diagnostics.push(
        error("manifest_invalid", cause instanceof Error ? cause.message : "manifest.json is invalid", "manifest.json"),
      );
    }
  }
  return { diagnostics, provenance };
}

export function preflightGestureBundle(
  archive: Uint8Array,
  limits: GestureBundlePreflightLimits = DEFAULT_GESTURE_PREFLIGHT_LIMITS,
): GestureBundlePreflightResult {
  const started = performance.now();
  const parsed = readBoundedZip(archive, limits, started);
  const diagnostics: GestureBundleDiagnostic[] = [...parsed.diagnostics];
  const extracted = parsed.files;
  const paths = parsed.entries
    .filter((entry) => !entry.directory)
    .map((entry) => entry.path)
    .sort(compareText);
  diagnostics.push(...pathDiagnostics(paths, limits));
  const files = Object.entries(extracted)
    .sort(([a], [b]) => compareText(a, b))
    .map(([path, bytes]) => ({
      path,
      mediaType: mediaType(path),
      size: bytes.byteLength,
      sha256: sha256(bytes),
    }));
  const inventory: GestureBundleInventory = {
    schemaVersion: 1,
    profile: "gesture-bundle-preflight-v1",
    files,
  };

  diagnostics.push(...fileKindDiagnostics(paths, extracted));

  const modelPaths = paths.filter((path) => path.endsWith(".bbmodel"));
  const modelSource = inspectModelSource(modelPaths, extracted, paths, limits, started);
  diagnostics.push(...modelSource.diagnostics);
  const { acceptedModel } = modelSource;

  const manifest = inspectManifest(extracted["manifest.json"], limits, started);
  diagnostics.push(...manifest.diagnostics);
  const { provenance } = manifest;

  if (timedOut(started, limits) && !diagnostics.some((diagnostic) => diagnostic.code === "processing_timeout")) {
    diagnostics.push(error("processing_timeout", "Gesture bundle preflight exceeded its time limit"));
  }
  diagnostics.sort(compareDiagnostics);
  const boundedDiagnostics =
    diagnostics.length <= limits.diagnostics
      ? diagnostics
      : [
          ...diagnostics.slice(0, Math.max(0, limits.diagnostics - 1)),
          error("diagnostic_count_limit", "Additional diagnostics were suppressed at the limit"),
        ];
  boundedDiagnostics.sort(compareDiagnostics);
  const modelPath = modelPaths.length === 1 ? modelPaths[0] : undefined;
  return result(
    inventory,
    provenance,
    boundedDiagnostics,
    modelPath !== undefined && acceptedModel !== null ? { modelPath, model: acceptedModel } : null,
  );
}

function validateTextureReferences(
  model: unknown,
  modelPath: string,
  archivePaths: string[],
  limits: GestureBundlePreflightLimits,
  started: number,
): GestureBundleDiagnostic[] {
  const diagnostics: GestureBundleDiagnostic[] = [];
  const available = new Set(archivePaths);
  const referenced = new Set<string>();
  const textures =
    model && typeof model === "object" && !Array.isArray(model)
      ? (model as Record<string, unknown>).textures
      : undefined;
  if (textures !== undefined && !Array.isArray(textures)) {
    diagnostics.push(error("textures_invalid", ".bbmodel textures must be an array", modelPath));
  }
  if (Array.isArray(textures)) {
    for (let index = 0; index < textures.length; index += 1) {
      if (timedOut(started, limits) || diagnostics.length >= limits.diagnostics) break;
      const texture = textures[index];
      if (!texture || typeof texture !== "object" || Array.isArray(texture)) {
        diagnostics.push(
          error("texture_reference_invalid", `Texture ${index} must be an object with a local path`, modelPath),
        );
        continue;
      }
      const value = texture as Record<string, unknown>;
      const raw = typeof value.relative_path === "string" ? value.relative_path : value.path;
      if (
        typeof raw !== "string" ||
        raw.length === 0 ||
        /(?:https?|ftp|file):\/\/|data:/i.test(raw) ||
        validatePath(raw, limits).length > 0 ||
        !raw.endsWith(".png")
      ) {
        diagnostics.push(
          error(
            "texture_reference_invalid",
            `Texture ${index} must reference one relative lowercase .png path`,
            modelPath,
          ),
        );
        continue;
      }
      const slash = modelPath.lastIndexOf("/");
      const resolved = slash < 0 ? raw : `${modelPath.slice(0, slash)}/${raw}`;
      referenced.add(resolved);
      if (!available.has(resolved)) {
        diagnostics.push(error("texture_missing", `Texture ${index} references missing entry ${resolved}`, modelPath));
      }
    }
  }
  for (const path of archivePaths.filter((candidate) => candidate.endsWith(".png"))) {
    if (timedOut(started, limits) || diagnostics.length >= limits.diagnostics) break;
    if (!referenced.has(path)) {
      diagnostics.push(warning("texture_unreferenced", "PNG texture is not referenced by the .bbmodel source", path));
    }
  }
  return diagnostics;
}

interface PendingJsonNode {
  value: unknown;
  depth: number;
  jsonPath: string;
}

function expandJsonNode(
  current: PendingJsonNode,
  pending: PendingJsonNode[],
  path: string,
  limits: GestureBundlePreflightLimits,
  diagnostics: GestureBundleDiagnostic[],
): void {
  if (current.depth > limits.jsonDepth) {
    diagnostics.push(error("json_depth_limit", `JSON depth exceeds the limit at ${current.jsonPath}`, path));
    return;
  }
  if (typeof current.value === "string") {
    if (encoder.encode(current.value).byteLength > limits.stringBytes) {
      diagnostics.push(error("string_size_limit", `JSON string exceeds the byte limit at ${current.jsonPath}`, path));
    }
    return;
  }
  if (typeof current.value === "number" && !Number.isFinite(current.value)) {
    diagnostics.push(error("non_finite_number", `JSON number must be finite at ${current.jsonPath}`, path));
    return;
  }
  if (Array.isArray(current.value)) {
    for (let index = current.value.length - 1; index >= 0; index -= 1) {
      pending.push({
        value: current.value[index],
        depth: current.depth + 1,
        jsonPath: `${current.jsonPath}[${index}]`,
      });
    }
    return;
  }
  if (current.value && typeof current.value === "object") {
    const entries = Object.entries(current.value as Record<string, unknown>);
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      const entry = entries[index];
      if (!entry) continue;
      const [key, child] = entry;
      if (encoder.encode(key).byteLength > limits.stringBytes) {
        diagnostics.push(error("string_size_limit", `JSON key exceeds the byte limit at ${current.jsonPath}`, path));
      }
      pending.push({
        value: child,
        depth: current.depth + 1,
        jsonPath: `${current.jsonPath}.${key}`,
      });
    }
  }
}

function validateJsonTree(
  value: unknown,
  path: string,
  limits: GestureBundlePreflightLimits,
  started: number,
): GestureBundleDiagnostic[] {
  const diagnostics: GestureBundleDiagnostic[] = [];
  const pending: PendingJsonNode[] = [{ value, depth: 0, jsonPath: "$" }];
  let nodes = 0;
  while (pending.length > 0) {
    nodes += 1;
    if (nodes > limits.jsonNodes) {
      diagnostics.push(error("json_node_limit", "JSON node count exceeds the limit", path));
      break;
    }
    if (timedOut(started, limits)) {
      diagnostics.push(error("processing_timeout", "Gesture bundle preflight exceeded its time limit"));
      break;
    }
    if (diagnostics.length >= limits.diagnostics) {
      diagnostics.push(error("diagnostic_count_limit", "Additional JSON diagnostics were suppressed"));
      break;
    }
    expandJsonNode(pending.pop()!, pending, path, limits, diagnostics);
  }
  return diagnostics;
}

interface ZipEntry {
  path: string;
  flags: number;
  method: number;
  crc32: number;
  compressedSize: number;
  expandedSize: number;
  localOffset: number;
  externalAttributes: number;
  madeBy: number;
  directory: boolean;
}

interface ParsedZip {
  entries: ZipEntry[];
  files: Record<string, Uint8Array>;
  diagnostics: GestureBundleDiagnostic[];
}

interface CentralDirectory {
  eocd: number;
  entryCount: number;
  centralOffset: number;
}

function readCentralDirectory(
  archive: Uint8Array,
  view: DataView,
  limits: GestureBundlePreflightLimits,
  diagnostics: GestureBundleDiagnostic[],
): CentralDirectory | null {
  const eocd = findEndOfCentralDirectory(view);
  if (eocd < 0) {
    diagnostics.push(error("invalid_zip", "Bundle must be a readable non-ZIP64 ZIP archive"));
    return null;
  }
  const disk = view.getUint16(eocd + 4, true);
  const centralDisk = view.getUint16(eocd + 6, true);
  const diskEntries = view.getUint16(eocd + 8, true);
  const entryCount = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || centralDisk !== 0 || diskEntries !== entryCount) {
    diagnostics.push(error("multidisk_zip", "Multi-disk ZIP archives are not supported"));
    return null;
  }
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    diagnostics.push(error("zip64_unsupported", "ZIP64 archives are not supported"));
    return null;
  }
  if (entryCount > limits.entries) {
    diagnostics.push(error("entry_count_limit", "ZIP entry count exceeds the limit"));
  }
  if (centralOffset + centralSize !== eocd || centralOffset > archive.byteLength) {
    diagnostics.push(error("invalid_zip", "ZIP central directory bounds are invalid"));
    return null;
  }
  return { eocd, entryCount, centralOffset };
}

type CentralEntryRead =
  { kind: "invalid" } | { kind: "skipped"; end: number } | { kind: "entry"; entry: ZipEntry; end: number };

function readCentralEntry(
  archive: Uint8Array,
  view: DataView,
  cursor: number,
  eocd: number,
  diagnostics: GestureBundleDiagnostic[],
): CentralEntryRead {
  if (cursor + 46 > eocd || view.getUint32(cursor, true) !== 0x02014b50) {
    diagnostics.push(error("invalid_zip", "ZIP central directory entry is invalid"));
    return { kind: "invalid" };
  }
  const madeBy = view.getUint16(cursor + 4, true);
  const flags = view.getUint16(cursor + 8, true);
  const method = view.getUint16(cursor + 10, true);
  const checksum = view.getUint32(cursor + 16, true);
  const compressedSize = view.getUint32(cursor + 20, true);
  const expandedSize = view.getUint32(cursor + 24, true);
  const nameLength = view.getUint16(cursor + 28, true);
  const extraLength = view.getUint16(cursor + 30, true);
  const commentLength = view.getUint16(cursor + 32, true);
  const localOffset = view.getUint32(cursor + 42, true);
  const externalAttributes = view.getUint32(cursor + 38, true);
  const end = cursor + 46 + nameLength + extraLength + commentLength;
  if (end > eocd || compressedSize === 0xffffffff || expandedSize === 0xffffffff || localOffset === 0xffffffff) {
    diagnostics.push(error("zip64_unsupported", "ZIP64 or truncated entries are not supported"));
    return { kind: "invalid" };
  }
  const nameBytes = archive.subarray(cursor + 46, cursor + 46 + nameLength);
  let path: string;
  try {
    path = decoder.decode(nameBytes);
  } catch {
    diagnostics.push(error("filename_encoding", "ZIP entry name must be valid UTF-8"));
    return { kind: "skipped", end };
  }
  if ((flags & 0x800) === 0 && nameBytes.some((byte) => byte > 0x7f)) {
    diagnostics.push(error("filename_encoding", "Non-ASCII ZIP names must declare UTF-8", path));
  }
  const directory = path.endsWith("/");
  return {
    kind: "entry",
    end,
    entry: {
      path,
      flags,
      method,
      crc32: checksum,
      compressedSize,
      expandedSize,
      localOffset,
      externalAttributes,
      madeBy,
      directory,
    },
  };
}

function entryLimitDiagnostics(
  entry: ZipEntry,
  limits: GestureBundlePreflightLimits,
  diagnostics: GestureBundleDiagnostic[],
): void {
  const { path, flags, method, expandedSize, compressedSize } = entry;
  if ((flags & 1) !== 0) {
    diagnostics.push(error("encrypted_entry", "Encrypted ZIP entries are not supported", path));
  }
  if (method !== 0 && method !== 8) {
    diagnostics.push(error("compression_method", "Only stored and deflated ZIP entries are supported", path));
  }
  if (expandedSize > limits.fileBytes) {
    diagnostics.push(error("file_size_limit", "Expanded entry exceeds the per-file limit", path));
  }
  const ratio = expandedSize === 0 ? 0 : expandedSize / Math.max(1, compressedSize);
  if (ratio > limits.compressionRatio) {
    diagnostics.push(error("compression_ratio_limit", "ZIP entry exceeds the compression-ratio limit", path));
  }
  if (isUnixSymlink(entry)) {
    diagnostics.push(error("symlink_entry", "Symbolic links are not allowed in Gesture bundles", path));
  }
}

function inflateAdmittedEntries(
  archive: Uint8Array,
  view: DataView,
  entries: readonly ZipEntry[],
  centralOffset: number,
  limits: GestureBundlePreflightLimits,
  started: number,
  diagnostics: GestureBundleDiagnostic[],
): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  const seen = new Set<string>();
  for (const entry of entries) {
    if (
      entry.directory ||
      entry.expandedSize > limits.fileBytes ||
      entry.expandedSize / Math.max(1, entry.compressedSize) > limits.compressionRatio ||
      (entry.flags & 1) !== 0 ||
      (entry.method !== 0 && entry.method !== 8) ||
      isUnixSymlink(entry) ||
      validatePath(entry.path, limits).length > 0
    ) {
      continue;
    }
    const collisionKey = entry.path.normalize("NFC").toLowerCase();
    if (seen.has(collisionKey)) continue;
    seen.add(collisionKey);
    const bytes = inflateEntry(archive, view, entry, centralOffset, diagnostics);
    if (bytes) files[entry.path] = bytes;
    if (timedOut(started, limits)) {
      diagnostics.push(error("processing_timeout", "Gesture bundle preflight exceeded its time limit"));
      break;
    }
  }
  return files;
}

function readBoundedZip(archive: Uint8Array, limits: GestureBundlePreflightLimits, started: number): ParsedZip {
  // Central metadata is the admission boundary: no entry is inflated until every declared
  // aggregate bound is known, and each entry is still capped by its own advertised size.
  const diagnostics: GestureBundleDiagnostic[] = [];
  const empty = (): ParsedZip => ({ entries: [], files: {}, diagnostics });
  if (archive.byteLength > limits.archiveBytes) {
    diagnostics.push(error("archive_size_limit", "ZIP exceeds the compressed byte limit"));
    return empty();
  }
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const central = readCentralDirectory(archive, view, limits, diagnostics);
  if (central === null) return empty();
  const { eocd, entryCount, centralOffset } = central;

  const entries: ZipEntry[] = [];
  let cursor = centralOffset;
  let expandedTotal = 0;
  const parseCount = Math.min(entryCount, limits.entries + 1);
  for (let index = 0; index < parseCount; index += 1) {
    const read = readCentralEntry(archive, view, cursor, eocd, diagnostics);
    if (read.kind === "invalid") return { entries, files: {}, diagnostics };
    cursor = read.end;
    if (read.kind === "skipped") continue;
    entries.push(read.entry);
    expandedTotal += read.entry.expandedSize;
    entryLimitDiagnostics(read.entry, limits, diagnostics);
  }
  if (entryCount <= limits.entries && cursor !== eocd) {
    diagnostics.push(error("invalid_zip", "ZIP central directory contains hidden entries"));
    return { entries, files: {}, diagnostics };
  }
  const fileCount = entries.filter((entry) => !entry.directory).length;
  if (entryCount > limits.files || fileCount > limits.files) {
    diagnostics.push(error("file_count_limit", "ZIP file count exceeds the limit"));
  }
  if (expandedTotal > limits.expandedBytes) {
    diagnostics.push(error("expanded_size_limit", "ZIP exceeds the total expanded byte limit"));
  }
  if (
    entryCount > limits.entries ||
    entryCount > limits.files ||
    expandedTotal > limits.expandedBytes ||
    timedOut(started, limits)
  ) {
    if (timedOut(started, limits)) {
      diagnostics.push(error("processing_timeout", "Gesture bundle preflight exceeded its time limit"));
    }
    return { entries, files: {}, diagnostics };
  }

  const files = inflateAdmittedEntries(archive, view, entries, centralOffset, limits, started, diagnostics);
  return { entries, files, diagnostics };
}

function findEndOfCentralDirectory(view: DataView): number {
  const minimum = Math.max(0, view.byteLength - 65_557);
  for (let offset = view.byteLength - 22; offset >= minimum; offset -= 1) {
    if (view.getUint32(offset, true) !== 0x06054b50) continue;
    const commentLength = view.getUint16(offset + 20, true);
    if (offset + 22 + commentLength === view.byteLength) return offset;
  }
  return -1;
}

function isUnixSymlink(entry: ZipEntry): boolean {
  const host = entry.madeBy >>> 8;
  const mode = entry.externalAttributes >>> 16;
  return host === 3 && (mode & 0o170000) === 0o120000;
}

function inflateEntry(
  archive: Uint8Array,
  view: DataView,
  entry: ZipEntry,
  centralOffset: number,
  diagnostics: GestureBundleDiagnostic[],
): Uint8Array | null {
  const offset = entry.localOffset;
  if (offset + 30 > centralOffset || view.getUint32(offset, true) !== 0x04034b50) {
    diagnostics.push(error("invalid_zip", "ZIP local entry header is invalid", entry.path));
    return null;
  }
  const flags = view.getUint16(offset + 6, true);
  const method = view.getUint16(offset + 8, true);
  const nameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const dataOffset = offset + 30 + nameLength + extraLength;
  const dataEnd = dataOffset + entry.compressedSize;
  if (flags !== entry.flags || method !== entry.method || dataEnd > centralOffset) {
    diagnostics.push(error("invalid_zip", "ZIP local and central metadata do not match", entry.path));
    return null;
  }
  let localPath: string;
  try {
    localPath = decoder.decode(archive.subarray(offset + 30, offset + 30 + nameLength));
  } catch {
    diagnostics.push(error("filename_encoding", "ZIP local entry name must be valid UTF-8", entry.path));
    return null;
  }
  if (localPath !== entry.path) {
    diagnostics.push(error("invalid_zip", "ZIP local and central names do not match", entry.path));
    return null;
  }
  const compressed = archive.subarray(dataOffset, dataEnd);
  let expanded: Uint8Array;
  try {
    expanded =
      entry.method === 0
        ? compressed.slice()
        : inflateRawSync(compressed, {
            maxOutputLength: Math.max(1, entry.expandedSize),
          });
  } catch {
    diagnostics.push(error("decompression_failed", "ZIP entry could not be expanded safely", entry.path));
    return null;
  }
  if (expanded.byteLength !== entry.expandedSize || crc32(expanded) !== entry.crc32) {
    diagnostics.push(error("integrity_mismatch", "ZIP entry size or CRC-32 does not match", entry.path));
    return null;
  }
  return expanded;
}

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function timedOut(started: number, limits: GestureBundlePreflightLimits): boolean {
  return performance.now() - started > limits.processingMilliseconds;
}

function hasPngSignature(bytes: Uint8Array): boolean {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  return signature.every((value, index) => bytes[index] === value);
}

function modelStringDiagnostics(text: string, jsonPath: string, modelPath: string): GestureBundleDiagnostic[] {
  const diagnostics: GestureBundleDiagnostic[] = [];
  if (/(?:https?|ftp|file):\/\/|data:/i.test(text)) {
    diagnostics.push(error("remote_reference", `Remote reference is forbidden at ${jsonPath}`, modelPath));
  }
  if (/(?:javascript|command|function|molang):/i.test(text)) {
    diagnostics.push(error("executable_content", `Executable expression is forbidden at ${jsonPath}`, modelPath));
  }
  if (/magicgestures/i.test(text)) {
    diagnostics.push(
      error("prohibited_source", `MagicGestures material is not an allowed input at ${jsonPath}`, modelPath),
    );
  }
  return diagnostics;
}

function scanModel(
  value: unknown,
  modelPath: string,
  limits: GestureBundlePreflightLimits,
  started: number,
): GestureBundleDiagnostic[] {
  const diagnostics: GestureBundleDiagnostic[] = [];
  const pending: Array<{ value: unknown; jsonPath: string }> = [{ value, jsonPath: "$" }];
  let nodes = 0;
  while (pending.length > 0) {
    nodes += 1;
    if (nodes > limits.jsonNodes || diagnostics.length >= limits.diagnostics) break;
    if (timedOut(started, limits)) {
      diagnostics.push(error("processing_timeout", "Gesture bundle preflight exceeded its time limit"));
      break;
    }
    const current = pending.pop()!;
    if (typeof current.value === "string") {
      diagnostics.push(...modelStringDiagnostics(current.value.trim(), current.jsonPath, modelPath));
      continue;
    }
    if (Array.isArray(current.value)) {
      for (let index = current.value.length - 1; index >= 0; index -= 1) {
        pending.push({
          value: current.value[index],
          jsonPath: `${current.jsonPath}[${index}]`,
        });
      }
      continue;
    }
    if (current.value && typeof current.value === "object") {
      const entries = Object.entries(current.value as Record<string, unknown>);
      for (let index = entries.length - 1; index >= 0; index -= 1) {
        const entry = entries[index];
        if (!entry) continue;
        const [key, child] = entry;
        const jsonPath = `${current.jsonPath}.${key}`;
        if (/^(?:script|scripts|command|commands|javascript|molang|expression|expressions)$/i.test(key)) {
          diagnostics.push(error("executable_content", `Executable field is forbidden at ${jsonPath}`, modelPath));
        }
        pending.push({ value: child, jsonPath });
      }
    }
  }
  return diagnostics;
}

function validatePath(path: string, limits: GestureBundlePreflightLimits): GestureBundleDiagnostic[] {
  const diagnostics: GestureBundleDiagnostic[] = [];
  if (encoder.encode(path).byteLength > limits.pathBytes) {
    diagnostics.push(error("path_too_long", "Entry path exceeds the byte limit", path));
  }
  if (path.startsWith("/") || /^[A-Za-z]:/.test(path)) {
    diagnostics.push(error("path_absolute", "Entry path must be relative", path));
  }
  if (path.includes("\\")) {
    diagnostics.push(error("path_separator", "Entry path must use forward slashes", path));
  }
  if (path.endsWith("/")) {
    diagnostics.push(error("directory_entry", "Explicit directory entries are not allowed", path));
  }
  const segments = path.split("/");
  if (segments.some((segment) => segment.length === 0)) {
    diagnostics.push(error("path_empty_segment", "Entry path contains an empty segment", path));
  }
  if (segments.includes("..")) {
    diagnostics.push(error("path_traversal", "Entry path contains a parent segment", path));
  }
  if (segments.includes(".")) {
    diagnostics.push(error("path_dot_segment", "Entry path contains a current-directory segment", path));
  }
  if (path !== path.normalize("NFC")) {
    diagnostics.push(error("path_unicode", "Entry path must use NFC Unicode normalization", path));
  }
  if (/\p{Cc}/u.test(path)) {
    diagnostics.push(error("path_control_character", "Entry path contains a control character", path));
  }
  return diagnostics;
}

function parseProvenance(value: unknown): GestureBundleProvenanceClaims {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Manifest must be an object");
  }
  const manifest = value as Record<string, unknown>;
  const allowed = new Set([
    "schemaVersion",
    "creator",
    "source",
    "licence",
    "redistributionRights",
    "publicPackAcknowledged",
  ]);
  const unknown = Object.keys(manifest)
    .filter((key) => !allowed.has(key))
    .sort(compareText);
  if (unknown.length > 0) {
    throw new Error(`Manifest contains unsupported fields: ${unknown.join(", ")}`);
  }
  if (manifest.schemaVersion !== 1) throw new Error("Manifest must use schemaVersion 1");
  const creator = requiredText(manifest.creator, "creator");
  const source = requiredText(manifest.source, "source");
  const licence = requiredText(manifest.licence, "licence");
  if ([creator, source, licence].some((field) => /magicgestures/i.test(field))) {
    throw new Error("MagicGestures source, formats and assets are prohibited inputs");
  }
  if (manifest.redistributionRights !== true) {
    throw new Error("Manifest must grant public redistribution rights");
  }
  if (manifest.publicPackAcknowledged !== true) {
    throw new Error("Manifest must acknowledge that pack assets are public");
  }
  return {
    schemaVersion: 1,
    creator,
    source,
    licence,
    redistributionRights: true,
    publicPackAcknowledged: true,
    magicGesturesInputsAccepted: false,
  };
}

function requiredText(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`Manifest ${name} must be a non-empty string`);
  }
  return value.trim();
}

function result(
  inventory: GestureBundleInventory,
  provenanceClaims: GestureBundleProvenanceClaims | null,
  diagnostics: GestureBundleDiagnostic[],
  acceptedSource: GestureBundlePreflightResult["acceptedSource"],
): GestureBundlePreflightResult {
  const inventoryArtifact = artifact(inventory);
  const provenance: GestureBundleProvenance | null =
    provenanceClaims === null ? null : { ...provenanceClaims, inventorySha256: inventoryArtifact.sha256 };
  const ok = !diagnostics.some((diagnostic) => diagnostic.severity === "error");
  return {
    ok,
    inventory,
    provenance,
    diagnostics,
    acceptedSource: ok ? acceptedSource : null,
    artifacts: {
      inventory: inventoryArtifact,
      provenance: artifact(provenance),
      diagnostics: artifact({ schemaVersion: 1, diagnostics }),
    },
  };
}

function artifact(value: unknown): CanonicalArtifact {
  const bytes = encoder.encode(`${canonicalJson(value)}\n`);
  return { bytes, sha256: sha256(bytes) };
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => compareText(left, right))
        .map(([key, child]) => [key, canonicalize(child)]),
    );
  }
  return value;
}

function mediaType(path: string): string {
  if (path.endsWith(".bbmodel") || path === "manifest.json") return "application/json";
  if (path.endsWith(".png")) return "image/png";
  return "application/octet-stream";
}

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function error(code: string, message: string, path?: string): GestureBundleDiagnostic {
  return {
    severity: "error",
    code,
    ...(path === undefined ? {} : { path }),
    message,
  };
}

function warning(code: string, message: string, path?: string): GestureBundleDiagnostic {
  return {
    severity: "warning",
    code,
    ...(path === undefined ? {} : { path }),
    message,
  };
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareDiagnostics(left: GestureBundleDiagnostic, right: GestureBundleDiagnostic): number {
  return (
    compareText(left.path ?? "", right.path ?? "") ||
    compareText(left.code, right.code) ||
    compareText(left.message, right.message)
  );
}
