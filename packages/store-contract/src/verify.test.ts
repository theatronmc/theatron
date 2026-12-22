import { describe, expect, test } from "bun:test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { signedManifestSchema } from "./schemas.ts";
import type { StoreKeys } from "./schemas.ts";
import {
  hasUniquePaths,
  isManifestPath,
  isStoreUrlPath,
  manifestDigest,
  verifyFile,
  verifyManifest,
} from "./verify.ts";
import type { VerifiableManifest } from "./verify.ts";

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = String(publicKey.export({ format: "jwk" }).x);
  return { privateKey, publicKey: raw };
}

const pair = keyPair();

/** What a store publishes at `STORE_KEYS_PATH`. */
const published = (...entries: { keyId: string; publicKey: string; retiredAt?: string | null }[]): StoreKeys => ({
  keys: entries.map((entry) => ({ algorithm: "Ed25519" as const, retiredAt: null, ...entry })),
});
const keys = { ...pair, list: published({ keyId: "key-1", publicKey: pair.publicKey }) };

function nth<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Expected an item at index ${index}`);
  return item;
}

function document() {
  return {
    contract: 1,
    product: { productId: "sword", version: 2 },
    files: [
      { path: "models/sword.json", size: 5, sha256: sha("hello"), url: "/v1/store/files/sword/2/models/sword.json" },
      { path: "textures/é.png", size: 3, sha256: sha("png"), url: "/v1/store/files/sword/2/textures/e.png" },
    ],
    issuedAt: "2026-01-02T03:04:05.000Z",
    keyId: "key-1",
  };
}

/** Signs as an issuer does: the 32 raw digest bytes, unpadded base64url. */
function signed(doc: Record<string, unknown> = document(), privateKey = keys.privateKey): VerifiableManifest {
  const digest = manifestDigest(doc);
  const signature = sign(null, Buffer.from(digest, "hex"), privateKey).toString("base64url");
  return { ...doc, digest, signature } as VerifiableManifest;
}

describe("verifyManifest", () => {
  test("accepts a signed manifest and returns the recomputed digest", () => {
    const manifest = signed();
    expect(signedManifestSchema.safeParse(manifest).success).toBe(true);
    expect(verifyManifest(manifest, keys.list)).toEqual({ ok: true, digest: manifest.digest });
  });

  test("selects the key by keyId among several; a retired key still verifies what it signed", () => {
    const other = keyPair();
    const list = published(
      { keyId: "key-0", publicKey: other.publicKey },
      { keyId: "key-1", publicKey: pair.publicKey, retiredAt: "2026-02-01T00:00:00.000Z" },
    );
    expect(verifyManifest(signed(), list).ok).toBe(true);
    expect(verifyManifest(signed({ ...document(), keyId: "key-0" }), list)).toEqual({
      ok: false,
      reason: "signature-invalid",
    });
  });

  test("rejects a keyId the store does not publish", () => {
    expect(verifyManifest(signed({ ...document(), keyId: "key-9" }), keys.list)).toEqual({
      ok: false,
      reason: "key-unknown",
    });
    expect(verifyManifest(signed(), published())).toEqual({ ok: false, reason: "key-unknown" });
  });

  test("rejects a contract version it does not speak, even when signed", () => {
    expect(verifyManifest(signed({ ...document(), contract: 2 }), keys.list)).toEqual({
      ok: false,
      reason: "contract-unsupported",
    });
  });

  test("a malformed keys list returns a key reason and never throws", () => {
    const entry = (fields: Record<string, unknown>) => ({
      keyId: "key-1",
      algorithm: "Ed25519",
      publicKey: pair.publicKey,
      retiredAt: null,
      ...fields,
    });
    const cases: [unknown, string][] = [
      [{ keys: [null] }, "key-invalid"],
      [{ keys: [3, entry({})] }, "ok"],
      [{ keys: [entry({ publicKey: 5 })] }, "key-invalid"],
      [{ keys: [entry({ algorithm: "RSA" })] }, "key-invalid"],
      [{ keys: [entry({ publicKey: "AAAA" })] }, "key-invalid"],
    ];
    for (const [list, expected] of cases) {
      const result = verifyManifest(signed(), list as never);
      expect(result.ok ? "ok" : result.reason).toBe(expected);
    }
  });

  test("never throws on input that is not a manifest or key list", () => {
    for (const manifest of [null, undefined, 3, "x", {}, { files: 3 }, { files: [null] }]) {
      expect(verifyManifest(manifest as never, keys.list).ok).toBe(false);
    }
    for (const list of [null, undefined, {}, { keys: 3 }]) {
      expect(verifyManifest(signed(), list as never)).toEqual({ ok: false, reason: "key-unknown" });
    }
  });

  test("does not depend on member order or whitespace of the received JSON", () => {
    const manifest = signed();
    const reordered = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(manifest).reverse())));
    expect(verifyManifest(reordered, keys.list).ok).toBe(true);
  });

  test("rejects a tampered file list", () => {
    const manifest = signed();
    const files = [{ ...nth(manifest.files, 0), sha256: sha("evil") }, nth(manifest.files, 1)];
    expect(verifyManifest({ ...manifest, files }, keys.list)).toEqual({ ok: false, reason: "digest-mismatch" });
  });

  test("rejects reordered files: the order is the issuer's", () => {
    const manifest = signed();
    const files = [...manifest.files].reverse();
    expect(verifyManifest({ ...manifest, files }, keys.list)).toEqual({ ok: false, reason: "digest-mismatch" });
  });

  test("a tampered file list with a recomputed digest still fails the signature", () => {
    const manifest = signed();
    const files = [{ ...nth(manifest.files, 0), sha256: sha("evil") }, nth(manifest.files, 1)];
    const forged = { ...manifest, files, digest: manifestDigest({ ...manifest, files }) };
    expect(verifyManifest(forged, keys.list)).toEqual({ ok: false, reason: "signature-invalid" });
  });

  test("rejects the wrong key", () => {
    expect(verifyManifest(signed(), published({ keyId: "key-1", publicKey: keyPair().publicKey }))).toEqual({
      ok: false,
      reason: "signature-invalid",
    });
  });

  test("rejects a published key that is not 32 bytes", () => {
    for (const publicKey of [Buffer.alloc(31).toString("base64url"), "not a key!", ""]) {
      expect(verifyManifest(signed(), published({ keyId: "key-1", publicKey }))).toEqual({
        ok: false,
        reason: "key-invalid",
      });
    }
  });

  test("a received digest that is not the recomputed one is rejected, and never signed over", () => {
    const manifest = signed();
    const other = sha("something else");
    // The signature is valid for `other`, but the verifier recomputes the digest from the document.
    const signature = sign(null, Buffer.from(other, "hex"), keys.privateKey).toString("base64url");
    expect(verifyManifest({ ...manifest, digest: other, signature }, keys.list)).toEqual({
      ok: false,
      reason: "digest-mismatch",
    });
    expect(verifyManifest({ ...manifest, digest: other }, keys.list)).toEqual({
      ok: false,
      reason: "digest-mismatch",
    });
  });

  test("the digest and signature fields are outside what is digested", () => {
    const doc = document();
    expect(manifestDigest({ ...doc, digest: "x", signature: "y" })).toBe(manifestDigest(doc));
    expect(manifestDigest(signed())).toBe(signed().digest);
  });

  test("rejects a malformed signature", () => {
    const manifest = signed();
    for (const signature of ["", "A".repeat(86), manifest.signature.slice(1), `${manifest.signature}=`]) {
      expect(verifyManifest({ ...manifest, signature }, keys.list).ok).toBe(false);
    }
  });

  test("rejects unsafe paths and addresses even when signed", () => {
    for (const path of ["../x", "/abs", "a\\b", "C:/x", "a//b", "con.txt", "a/./b"]) {
      const doc = document();
      nth(doc.files, 0).path = path;
      expect(verifyManifest(signed(doc), keys.list)).toEqual({ ok: false, reason: "malformed" });
    }
    for (const url of ["https://evil.test/x", "//evil.test/x", "x", "/a b"]) {
      const doc = document();
      nth(doc.files, 0).url = url;
      expect(verifyManifest(signed(doc), keys.list)).toEqual({ ok: false, reason: "malformed" });
    }
    const doc = document();
    nth(doc.files, 1).path = "MODELS/sword.json";
    expect(verifyManifest(signed(doc), keys.list)).toEqual({ ok: false, reason: "malformed" });
  });

  test("rejects a document with no canonical form", () => {
    expect(verifyManifest({ ...signed(), extra: Number.NaN }, keys.list)).toEqual({ ok: false, reason: "malformed" });
  });
});

describe("verifyFile", () => {
  const bytes = new TextEncoder().encode("hello");

  test("accepts the exact size and hash", () => {
    expect(verifyFile(bytes, { size: 5, sha256: sha("hello") })).toEqual({ ok: true });
  });

  test("rejects a wrong size before hashing", () => {
    expect(verifyFile(bytes, { size: 6, sha256: sha("hello") })).toEqual({ ok: false, reason: "size-mismatch" });
    expect(verifyFile(bytes, { size: 4, sha256: sha("hello") })).toEqual({ ok: false, reason: "size-mismatch" });
  });

  test("rejects a wrong hash of the right size", () => {
    expect(verifyFile(bytes, { size: 5, sha256: sha("hellO") })).toEqual({ ok: false, reason: "sha256-mismatch" });
    expect(verifyFile(bytes, { size: 5, sha256: sha("hello").toUpperCase() }).ok).toBe(false);
  });

  test("an empty file has the empty hash", () => {
    expect(verifyFile(new Uint8Array(), { size: 0, sha256: sha("") }).ok).toBe(true);
  });
});

describe("path rules", () => {
  test("accept relative, portable paths", () => {
    for (const path of ["a", "models/sword.json", "a b/é/ü.png", "x.y.z", "console/log", "a".repeat(512)]) {
      expect(isManifestPath(path)).toBe(true);
    }
  });

  test("refuse traversal, absolute, drive, backslash, NUL and reserved names", () => {
    for (const path of [
      "",
      "..",
      "a/../b",
      "./a",
      "a/",
      "/a",
      "a//b",
      "a\\b",
      "a:b",
      "a\0b",
      "NUL",
      "aux.txt",
      "dir/COM1",
      "a".repeat(513),
    ]) {
      expect(isManifestPath(path)).toBe(false);
    }
    expect(isManifestPath(3)).toBe(false);
  });

  test("paths that differ only by case are not unique", () => {
    expect(hasUniquePaths([{ path: "a/B" }, { path: "a/b2" }])).toBe(true);
    expect(hasUniquePaths([{ path: "a/B" }, { path: "A/b" }])).toBe(false);
  });

  test("a file address is a path on the store origin", () => {
    expect(isStoreUrlPath("/v1/store/files/a")).toBe(true);
    for (const url of ["", "v1/a", "//host/a", "https://host/a", "/a\\b", "/a b", "/a\0", `/${"a".repeat(2048)}`]) {
      expect(isStoreUrlPath(url)).toBe(false);
    }
  });
});
