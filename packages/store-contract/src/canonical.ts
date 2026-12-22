import { createHash } from "node:crypto";

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function compareCodeUnits(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function serialize(value: unknown, path: string): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new TypeError(`${path}: a non-finite number has no JSON form`);
      return JSON.stringify(value);
    case "string":
      if (LONE_SURROGATE.test(value)) throw new TypeError(`${path}: string holds a lone surrogate`);
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) {
        const items = value.map((item, index) => {
          const itemPath = `${path}[${index}]`;
          return serialize(item, itemPath);
        });
        return `[${items.join(",")}]`;
      }
      const prototype = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError(`${path}: only plain objects are canonical JSON`);
      }
      const record = value as Record<string, unknown>;
      const members = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort(compareCodeUnits)
        .map((key) => {
          const memberPath = `${path}.${key}`;
          return `${serialize(key, memberPath)}:${serialize(record[key], memberPath)}`;
        });
      return `{${members.join(",")}}`;
    }
    default:
      throw new TypeError(`${path}: ${typeof value} has no JSON form`);
  }
}

/**
 * RFC 8785 (JSON Canonicalization Scheme): members sorted by UTF-16 code units, ECMAScript number
 * and string forms, arrays kept in the order given. Like `JSON.stringify`, it leaves out object
 * members that are `undefined`; an `undefined` array element or top-level value has no JSON form
 * and throws, as do non-finite numbers, lone surrogates and anything but plain objects.
 */
export function canonicalJson(value: unknown): string {
  return serialize(value, "$");
}

/** SHA-256, lowercase hex, of the canonical JSON of `value`. */
export function canonicalDigest(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value), "utf8").digest("hex");
}
