import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex } from "@noble/hashes/utils";
import { compareCodeUnits } from "../code-unit-order";
import { required } from "../required";

export const EXTENSION_LIMITS = Object.freeze({ bytes: 1048576, depth: 32, values: 50000, diagnostics: 64 });

/** Canonical v1 JSON: UTF-16 key order, safe integers only; decimals are typed strings. */
export function canonicalExtensionJson(input: unknown): string {
  const active = new Set<object>();
  let count = 0;
  let bytes = 0;
  const encoder = new TextEncoder();
  const charge = (value: string): string => {
    if (value.length > EXTENSION_LIMITS.bytes) throw new Error("Extension JSON exceeds byte limit");
    bytes += encoder.encode(value).length;
    if (bytes > EXTENSION_LIMITS.bytes) throw new Error("Extension JSON exceeds byte limit");
    return value;
  };
  function scalar(value: string): string {
    // Unpaired UTF-16 surrogates cannot round-trip as Unicode scalar values on every JVM codec.
    if (/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value))
      throw new Error("Extension JSON contains an unpaired surrogate");
    return charge(JSON.stringify(value));
  }
  function visit(value: unknown, depth: number): string {
    if (++count > EXTENSION_LIMITS.values || depth > EXTENSION_LIMITS.depth)
      throw new Error("Extension JSON exceeds structural limits");
    if (value === null) return charge("null");
    if (typeof value === "string") return scalar(value);
    if (typeof value === "boolean") return charge(String(value));
    if (typeof value === "number" && Number.isSafeInteger(value)) return charge(String(value === 0 ? 0 : value));
    if (typeof value !== "object") throw new Error("Extension JSON only supports JSON values and safe integers");
    if (active.has(value)) throw new Error("Extension JSON contains a cycle");
    if (
      !Array.isArray(value) &&
      Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null
    )
      throw new Error("Extension JSON requires plain objects");
    if (Object.getOwnPropertySymbols(value).length) throw new Error("Extension JSON cannot contain symbols");
    active.add(value);
    let result: string;
    if (Array.isArray(value)) {
      if (value.length > EXTENSION_LIMITS.values) throw new Error("Extension JSON exceeds structural limits");
      if (Object.getOwnPropertyNames(value).length !== value.length + 1)
        throw new Error("Extension JSON cannot contain sparse or decorated arrays");
      charge(",".repeat(Math.max(0, value.length - 1)));
      const items = Array.from({ length: value.length }, (_, index) => {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, "value"))
          throw new Error("Extension JSON cannot contain array accessors or holes");
        return visit(descriptor.value, depth + 1);
      });
      result = charge("[") + items.join(",") + charge("]");
    } else {
      if (Object.getOwnPropertyNames(value).length !== Object.keys(value).length)
        throw new Error("Extension JSON cannot contain hidden properties");
      const fields = Object.keys(value)
        .sort(compareCodeUnits)
        .map((k) => {
          const descriptor = required(Object.getOwnPropertyDescriptor(value, k), `property ${k}`);
          if (!Object.hasOwn(descriptor, "value")) throw new Error("Extension JSON cannot contain accessors");
          return scalar(k) + charge(":") + visit(descriptor.value, depth + 1);
        });
      charge(",".repeat(Math.max(0, fields.length - 1)));
      result = charge("{") + fields.join(",") + charge("}");
    }
    active.delete(value);
    return result;
  }
  return visit(input, 0);
}

export function extensionDigest(value: unknown): string {
  return bytesToHex(sha256(new TextEncoder().encode(canonicalExtensionJson(value))));
}

/** Artifact manifests are canonical bytes; rejects duplicate keys/alternate numeric encodings. */
export function parseCanonicalExtensionJson(text: string): unknown {
  if (text.length > EXTENSION_LIMITS.bytes || new TextEncoder().encode(text).length > EXTENSION_LIMITS.bytes)
    throw new Error("Extension JSON exceeds byte limit");
  const value: unknown = JSON.parse(text);
  if (canonicalExtensionJson(value) !== text) throw new Error("Extension artifact JSON must use canonical v1 encoding");
  return value;
}
