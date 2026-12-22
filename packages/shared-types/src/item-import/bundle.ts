import { isRecord } from "../is-record";
import { unzipSync } from "fflate";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import type { ExternalItemDialect } from "./external-item-source";

/**
 * What the converter knows about the dropped bundle: every file by normalized path, with its hash
 * and size, and its bytes when the caller has them (a model must be read; a texture need not).
 * Assets the staff already uploaded in Aspetto join the index under `uploads/<filename>`, so a bare
 * YAML resolves against them by name.
 */
export interface BundleFile {
  sha256: string;
  sizeBytes: number;
  bytes?: Uint8Array;
}
export type BundleIndex = ReadonlyMap<string, BundleFile>;

export const UPLOADS_PREFIX = "uploads/";

/** Bounds for a vendor bundle: the sprint-159 import's, which the base-pack reader shares. */
export const ITEM_BUNDLE_LIMITS = {
  archiveBytes: 32 * 1024 * 1024,
  archiveEntries: 4096,
  decompressedBytes: 64 * 1024 * 1024,
  yamlBytes: 1024 * 1024,
} as const;

/** A safe relative path: forward slashes, no drive, no `..`, no NUL. Throws on anything else. */
export function normalizeBundlePath(raw: string): string {
  const value = raw.normalize("NFC");
  if (
    !value ||
    value.length > 512 ||
    value.includes("\0") ||
    value.includes("\\") ||
    value.startsWith("/") ||
    /^[a-zA-Z]:/.test(value)
  )
    throw new Error(`Unsafe path in the bundle: ${raw || "(empty)"}`);
  const parts = value.split("/").filter((part) => part !== "" && part !== ".");
  if (!parts.length || parts.some((part) => part === "..")) throw new Error(`Unsafe path in the bundle: ${raw}`);
  return parts.join("/");
}

export function sha256Hex(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

/** Builds the index from raw files; paths are normalized and must be unique case-insensitively. */
export function indexBundle(files: Iterable<{ path: string; bytes: Uint8Array }>): Map<string, BundleFile> {
  const index = new Map<string, BundleFile>();
  const seen = new Set<string>();
  for (const { path, bytes } of files) {
    const normalized = normalizeBundlePath(path);
    const folded = normalized.toLocaleLowerCase("en-US");
    if (seen.has(folded)) throw new Error(`Duplicate path in the bundle: ${normalized}`);
    seen.add(folded);
    index.set(normalized, { sha256: sha256Hex(bytes), sizeBytes: bytes.byteLength, bytes });
  }
  return index;
}

export type AssetRole = "texture" | "model";

/** `ns:path/name` or `path/name` (namespace `minecraft`), with a trailing `.png` / `.json` stripped. */
export function parseNamespacedRef(raw: string): { namespace: string; path: string } {
  const trimmed = raw.trim().replace(/\.(png|json)$/i, "");
  const colon = trimmed.indexOf(":");
  if (colon < 0) return { namespace: "minecraft", path: trimmed };
  return { namespace: trimmed.slice(0, colon), path: trimmed.slice(colon + 1) };
}

/**
 * The bundle paths a vendor reference may live at, most specific first. Nexo ships
 * `pack/external_packs/<name>/assets/<ns>/…` and `pack/assets/<ns>/…`; Oraxen 2 `pack/assets/<ns>/…`;
 * Oraxen 1.x `pack/textures/…` and `pack/models/…` under the implicit `minecraft` namespace. A bundle
 * zipped from inside the folder (`assets/<ns>/…`) resolves too. `assets/` wins over the 1.x layout
 * when a vendor mixes both.
 */
export function candidateBundlePaths(ref: string, role: AssetRole, dialect: ExternalItemDialect): string[] {
  const { namespace, path } = parseNamespacedRef(ref);
  const folder = role === "texture" ? "textures" : "models";
  const ext = role === "texture" ? "png" : "json";
  const tail = `assets/${namespace}/${folder}/${path}.${ext}`;
  const candidates = [`pack/${tail}`, tail];
  if (dialect === "oraxen" || namespace === "minecraft") candidates.push(`pack/${folder}/${path}.${ext}`);
  return candidates;
}

export interface ResolvedBundleAsset {
  path: string;
  file: BundleFile;
  /** True when the match was by file name only (an upload or a loose file), not by namespaced path. */
  byName: boolean;
}

/**
 * Finds a vendor reference in the bundle: by its namespaced layout first, then any file — an
 * external pack under another name, an upload — whose base name matches, when exactly one does.
 */
export function resolveBundleAsset(
  bundle: BundleIndex,
  ref: string,
  role: AssetRole,
  dialect: ExternalItemDialect,
): ResolvedBundleAsset | null {
  const direct = candidateBundlePaths(ref, role, dialect);
  for (const path of direct) {
    const file = bundle.get(path);
    if (file) return { path, file, byName: false };
  }
  const { namespace, path } = parseNamespacedRef(ref);
  const folder = role === "texture" ? "textures" : "models";
  const ext = role === "texture" ? "png" : "json";
  const suffix = `/assets/${namespace}/${folder}/${path}.${ext}`;
  const nested = [...bundle.keys()].filter((candidate) => candidate.endsWith(suffix));
  const nestedMatch = onlyAsset(bundle, nested, false);
  if (nestedMatch) return nestedMatch;
  const name = `${path.split("/").pop()}.${ext}`.toLocaleLowerCase("en-US");
  const byName = [...bundle.keys()].filter(
    (candidate) => candidate.split("/").pop()!.toLocaleLowerCase("en-US") === name,
  );
  return onlyAsset(bundle, byName, true);
}

function onlyAsset(bundle: BundleIndex, paths: string[], byName: boolean): ResolvedBundleAsset | null {
  const path = paths.length === 1 ? paths.at(0) : undefined;
  const file = path === undefined ? undefined : bundle.get(path);
  return path !== undefined && file ? { path, file, byName } : null;
}

export interface BundleEntry {
  path: string;
  bytes: Uint8Array;
}

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];

export function isZipBytes(bytes: Uint8Array): boolean {
  return ZIP_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

/**
 * Unzips a vendor bundle within bounds — entry count, decompressed total, path safety — the same
 * way in the browser preview and on the engine, so both read exactly the same files. Throws an
 * `Error` whose message the caller shows.
 */
export function unzipItemBundle(bytes: Uint8Array): BundleEntry[] {
  if (!bytes.length) throw new Error("The file is empty.");
  if (bytes.length > ITEM_BUNDLE_LIMITS.archiveBytes) throw new Error("The archive exceeds 32 MiB.");
  let total = 0;
  let count = 0;
  let unpacked: Record<string, Uint8Array>;
  try {
    unpacked = unzipSync(bytes, {
      filter: (entry) => {
        if (entry.name.endsWith("/")) return false;
        count += 1;
        if (count > ITEM_BUNDLE_LIMITS.archiveEntries)
          throw new Error(`The archive exceeds ${ITEM_BUNDLE_LIMITS.archiveEntries} files.`);
        total += entry.originalSize;
        if (total > ITEM_BUNDLE_LIMITS.decompressedBytes) throw new Error("The archive exceeds 64 MiB uncompressed.");
        return true;
      },
    });
  } catch (error) {
    throw error instanceof Error && error.message.startsWith("The archive")
      ? error
      : new Error("Unreadable ZIP archive.");
  }
  const entries = Object.entries(unpacked).map(([raw, content]) => ({
    path: normalizeBundlePath(raw),
    bytes: content,
  }));
  if (!entries.length) throw new Error("ZIP archive with no readable files.");
  return entries;
}

/** The entries of a drop: an archive's, or the one YAML the staff dropped bare, under `items/`. */
export function itemBundleEntries(bytes: Uint8Array, filename: string): { entries: BundleEntry[]; archive: boolean } {
  if (isZipBytes(bytes)) return { entries: unzipItemBundle(bytes), archive: true };
  const name = filename.split(/[\\/]/).pop() ?? "items.yml";
  return { entries: [{ path: /\.ya?ml$/i.test(name) ? `items/${name}` : "items/items.yml", bytes }], archive: false };
}

/** Item YAMLs are every `.yml` but the recipe files and the pack-wide ones (`settings`, `sounds`, `font`, `glyphs`). */
export function isItemYamlPath(path: string): boolean {
  return (
    /\.ya?ml$/i.test(path) && !isRecipeYamlPath(path) && !/(^|\/)(settings|sounds|font|glyphs?)\.ya?ml$/i.test(path)
  );
}

export function isRecipeYamlPath(path: string): boolean {
  return path.startsWith("recipes/") && /\.ya?ml$/i.test(path);
}

export function isBundleAssetPath(path: string): boolean {
  return /\.(png|json)$/i.test(path);
}

/** One YAML per import: the first one that names the chosen item, else the first. */
export function chooseItemYaml<T extends { parsed: unknown }>(
  yamls: readonly T[],
  itemId: string | undefined,
): T | undefined {
  if (!itemId) return yamls[0];
  return yamls.find(({ parsed }) => isRecord(parsed) && itemId in parsed) ?? yamls[0];
}
