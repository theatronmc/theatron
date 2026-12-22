import { createHash, createPublicKey, verify } from "node:crypto";
import { canonicalDigest } from "./canonical.ts";
import { STORE_CONTRACT_VERSION } from "./index.ts";
import { hasUniquePaths, isManifestPath, isStoreUrlPath } from "./paths.ts";
import type { StoreKeys } from "./schemas.ts";

/**
 * What decides whether a delivered item is exactly what was sold. A store signs a manifest and an
 * engine checks it here. Every check returns a result and never throws on bad input.
 */

export { canonicalDigest, canonicalJson } from "./canonical.ts";
export { hasUniquePaths, isManifestPath, isStoreUrlPath } from "./paths.ts";

/** The fields of a manifest file the checks read. */
export interface VerifiableFile {
  path: string;
  size: number;
  sha256: string;
  url: string;
}

/**
 * A signed manifest as received. The caller parses it with `signedManifestSchema` first, which
 * checks every field's shape (including `size` and the `sha256` format); `verifyManifest` checks
 * what the schema cannot: the digest and the signature.
 */
export interface VerifiableManifest {
  files: readonly VerifiableFile[];
  keyId: string;
  digest: string;
  signature: string;
  [field: string]: unknown;
}

export type ManifestFailure =
  /** A path breaks the path rules, two paths differ only by case, a url is not a store path, or the document has no canonical form. */
  | "malformed"
  /** `contract` is not `STORE_CONTRACT_VERSION`. */
  | "contract-unsupported"
  /** `keyId` is not among the published keys. */
  | "key-unknown"
  /** The received `digest` is not the digest of the document. */
  | "digest-mismatch"
  /** The published key is not 32 raw Ed25519 bytes. */
  | "key-invalid"
  /** The signature is not 64 bytes of unpadded base64url, or is not valid for the digest and the key. */
  | "signature-invalid";

export type ManifestVerification = { ok: true; digest: string } | { ok: false; reason: ManifestFailure };

/** Lowercase hex SHA-256 of the manifest's canonical document, which leaves out `digest` and `signature`. */
export function manifestDigest(manifest: Record<string, unknown>): string {
  const document = Object.fromEntries(
    Object.entries(manifest).filter(([name]) => name !== "digest" && name !== "signature"),
  );
  return canonicalDigest(document);
}

// RFC 8410: the fixed prefix of an Ed25519 SubjectPublicKeyInfo, followed by the 32 raw key bytes.
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const BASE64URL = /^[A-Za-z0-9_-]+$/;
const SIGNATURE_TEXT = /^[A-Za-z0-9_-]{86}$/;

function publicKeyObject(publicKey: string) {
  const raw = BASE64URL.test(publicKey) ? Buffer.from(publicKey, "base64url") : null;
  if (raw?.length !== 32) return null;
  try {
    return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, raw]), format: "der", type: "spki" });
  } catch {
    return null;
  }
}

function filesAreWellFormed(files: unknown): files is readonly VerifiableFile[] {
  return (
    Array.isArray(files) &&
    files.every((file) => file && isManifestPath(file.path) && isStoreUrlPath(file.url)) &&
    hasUniquePaths(files)
  );
}

/**
 * Verifies a signed manifest against the keys its store publishes (`STORE_KEYS_PATH`). It selects
 * the key by `keyId` (a retired key still verifies what it signed), recomputes the digest from the
 * canonical document without `digest` and `signature`, rejects a received `digest` that differs,
 * then verifies the Ed25519 signature over the 32 raw digest bytes. On success it returns the
 * recomputed digest. It never throws.
 */
export function verifyManifest(manifest: VerifiableManifest, published: StoreKeys): ManifestVerification {
  try {
    if (!manifest || typeof manifest !== "object" || !filesAreWellFormed(manifest.files)) {
      return { ok: false, reason: "malformed" };
    }
    if (manifest.contract !== STORE_CONTRACT_VERSION) return { ok: false, reason: "contract-unsupported" };
    const listed: unknown[] = Array.isArray(published?.keys) ? published.keys : [];
    const entry = listed.find((key) => (key as { keyId?: unknown } | null)?.keyId === manifest.keyId) as
      StoreKeys["keys"][number] | undefined;
    // A list with an entry that is not an object cannot be trusted to hold the key it should.
    if (!entry)
      return {
        ok: false,
        reason: listed.some((key) => !key || typeof key !== "object") ? "key-invalid" : "key-unknown",
      };

    const digest = manifestDigest(manifest);
    if (manifest.digest !== digest) return { ok: false, reason: "digest-mismatch" };

    const key =
      entry.algorithm === "Ed25519" && typeof entry.publicKey === "string" ? publicKeyObject(entry.publicKey) : null;
    if (!key) return { ok: false, reason: "key-invalid" };
    if (typeof manifest.signature !== "string" || !SIGNATURE_TEXT.test(manifest.signature)) {
      return { ok: false, reason: "signature-invalid" };
    }
    const signature = Buffer.from(manifest.signature, "base64url");
    const valid = signature.length === 64 && verify(null, Buffer.from(digest, "hex"), key, signature);
    return valid ? { ok: true, digest } : { ok: false, reason: "signature-invalid" };
  } catch {
    return { ok: false, reason: "malformed" };
  }
}

export type FileFailure = "size-mismatch" | "sha256-mismatch";

export type FileVerification = { ok: true } | { ok: false; reason: FileFailure };

/** Checks downloaded bytes against what the manifest (or any signed record) says: size, then SHA-256. */
export function verifyFile(bytes: Uint8Array, expected: { size: number; sha256: string }): FileVerification {
  if (bytes.byteLength !== expected.size) return { ok: false, reason: "size-mismatch" };
  if (createHash("sha256").update(bytes).digest("hex") !== expected.sha256) {
    return { ok: false, reason: "sha256-mismatch" };
  }
  return { ok: true };
}
