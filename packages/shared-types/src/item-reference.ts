import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { canonicalJson } from "./runtime-snapshot";

/** Identity of the canonical authored Item, not the storage row or presentation artifact. */
export function itemDefinitionDigest(key: string, body: unknown): string {
  if (
    !body ||
    typeof body !== "object" ||
    !("schemaVersion" in body) ||
    body.schemaVersion !== 2 ||
    !("id" in body) ||
    body.id !== key
  )
    throw new Error("Item reference requires its canonical schema-2 definition");
  return bytesToHex(sha256(new TextEncoder().encode(canonicalJson({ key, schemaVersion: 2, body }))));
}
