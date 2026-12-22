import { plainRuntimeSnapshotNumbers } from "./runtime-snapshot-numbers";
import { compareCodeUnits } from "./code-unit-order";

export const RUNTIME_SNAPSHOT_FORMAT_VERSION = 1;
export const RUNTIME_SNAPSHOT_MAX_BYTES = 16 * 1024 * 1024;

// Java String.compareTo and JavaScript relational comparison both order UTF-16 code units.
function compareSnapshotText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

export interface RuntimeResource {
  key: string;
  kind: string;
  schemaVersion: number;
  body: Record<string, unknown>;
  requiredCapabilities?: string[];
  assetHashes?: string[];
  labels?: Record<string, string>;
}

export interface RuntimeAsset {
  hash: string;
  mediaType: string;
  sizeBytes: number;
  logicalPath?: string;
}

export interface RuntimeSnapshotDraft {
  formatVersion?: typeof RUNTIME_SNAPSHOT_FORMAT_VERSION;
  resources: RuntimeResource[];
  assets: RuntimeAsset[];
  requiredCapabilities?: string[];
  contentHash?: string;
}

export interface RuntimeSnapshotManifest {
  formatVersion: typeof RUNTIME_SNAPSHOT_FORMAT_VERSION;
  resources: RuntimeResource[];
  assets: RuntimeAsset[];
  requiredCapabilities: string[];
  contentHash: string;
}

export interface CanonicalJsonOptions {
  /** Dot paths whose arrays are treated as sets and sorted by their canonical item bytes. */
  setArrayPaths?: string[];
  /** Object keys omitted at every depth before canonical bytes are produced. */
  omitKeys?: string[];
}

export function normalizeRuntimeSnapshot(draft: RuntimeSnapshotDraft): Omit<RuntimeSnapshotManifest, "contentHash"> {
  const resources = draft.resources
    .map(normalizeResource)
    .sort((a, b) => compareSnapshotText(a.key, b.key) || compareSnapshotText(a.kind, b.kind));
  const assets = draft.assets
    .map(normalizeAsset)
    .sort(
      (a, b) => compareSnapshotText(a.hash, b.hash) || compareSnapshotText(a.logicalPath ?? "", b.logicalPath ?? ""),
    );
  return {
    formatVersion: draft.formatVersion ?? RUNTIME_SNAPSHOT_FORMAT_VERSION,
    requiredCapabilities: sortedUnique([
      ...(draft.requiredCapabilities ?? []),
      ...resources.flatMap((resource) => resource.requiredCapabilities ?? []),
    ]),
    resources,
    assets,
  };
}

export async function finalizeRuntimeSnapshot(draft: RuntimeSnapshotDraft): Promise<RuntimeSnapshotManifest> {
  const normalized = normalizeRuntimeSnapshot(draft);
  return {
    ...normalized,
    contentHash: await runtimeSnapshotContentHash(normalized),
  };
}

export function canonicalRuntimeSnapshotJson(
  draft: RuntimeSnapshotDraft | RuntimeSnapshotManifest | Omit<RuntimeSnapshotManifest, "contentHash">,
): string {
  const normalized = normalizeRuntimeSnapshot(draft);
  const json = canonicalJson({
    ...normalized,
    resources: normalized.resources.map((resource) => {
      const semantic = { ...resource };
      delete semantic.labels;
      return semantic;
    }),
  });
  return plainRuntimeSnapshotNumbers(json);
}

export function canonicalJson(value: unknown, options: CanonicalJsonOptions = {}): string {
  return JSON.stringify(canonicalize(value, options, []));
}

export async function runtimeSnapshotContentHash(
  draft: RuntimeSnapshotDraft | RuntimeSnapshotManifest | Omit<RuntimeSnapshotManifest, "contentHash">,
): Promise<string> {
  return sha256OfText(canonicalRuntimeSnapshotJson(draft));
}

export async function sha256OfText(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function normalizeResource(resource: RuntimeResource): RuntimeResource {
  return {
    key: resource.key,
    kind: resource.kind,
    schemaVersion: resource.schemaVersion,
    body: resource.body,
    ...(resource.requiredCapabilities ? { requiredCapabilities: sortedUnique(resource.requiredCapabilities) } : {}),
    ...(resource.assetHashes ? { assetHashes: sortedUnique(resource.assetHashes) } : {}),
    ...(resource.labels ? { labels: resource.labels } : {}),
  };
}

function normalizeAsset(asset: RuntimeAsset): RuntimeAsset {
  return {
    hash: asset.hash,
    mediaType: asset.mediaType,
    sizeBytes: asset.sizeBytes,
    ...(asset.logicalPath ? { logicalPath: asset.logicalPath } : {}),
  };
}

function sortedUnique(values: string[]): string[] {
  return [...new Set(values)].sort(compareCodeUnits);
}

function canonicalize(value: unknown, options: CanonicalJsonOptions, path: string[]): unknown {
  if (typeof value === "number" && !Number.isFinite(value))
    throw new TypeError("Canonical JSON requires finite numbers");
  if (Array.isArray(value)) {
    const items = value.map((item, index) => canonicalize(item, options, [...path, String(index)]));
    if (!isSetArray(path, options.setArrayPaths ?? [])) return items;
    return [...items].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const omitKeys = new Set(options.omitKeys ?? []);
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort(compareCodeUnits)) {
      if (omitKeys.has(key)) continue;
      out[key] = canonicalize(source[key], options, [...path, key]);
    }
    return out;
  }
  return value;
}

function isSetArray(path: string[], setArrayPaths: string[]): boolean {
  const normalized = path.filter((part) => !/^\d+$/.test(part)).join(".");
  return setArrayPaths.includes(normalized);
}
