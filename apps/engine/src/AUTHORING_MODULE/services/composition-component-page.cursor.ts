import { BadRequestException } from "@nestjs/common";

export interface CompositionComponentCursor {
  label: string;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Encodes the keyset position without exposing a query representation to callers. */
export function encodeCompositionComponentCursor(value: CompositionComponentCursor): string {
  return Buffer.from(
    JSON.stringify({ v: 1, label: value.label, id: value.id }),
    "utf8",
  ).toString("base64url");
}

/** Decodes only the current cursor version and validates every value used in SQL. */
export function decodeCompositionComponentCursor(value?: string): CompositionComponentCursor | null {
  if (!value) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    ) as Record<string, unknown>;
    if (
      parsed.v !== 1
      || typeof parsed.label !== "string"
      || parsed.label.length > 160
      || typeof parsed.id !== "string"
      || !UUID.test(parsed.id)
    ) {
      throw new Error("Malformed cursor");
    }
    return { label: parsed.label, id: parsed.id };
  } catch {
    throw new BadRequestException("Invalid component cursor.");
  }
}
