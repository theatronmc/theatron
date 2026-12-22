import { BadRequestException } from "@nestjs/common";

export interface PlacementPageCursor {
  label: string;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const PAGE_PLACEMENT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[^/\s]{1,160}$/i;
export const LOCATION_PICKER_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}(\/[^/\s]{1,160})?$/i;

export function encodePlacementPageCursor(value: PlacementPageCursor): string {
  return Buffer.from(JSON.stringify({ v: 1, label: value.label, id: value.id }), "utf8").toString("base64url");
}

export function decodePlacementPageCursor(value?: string, id: RegExp = UUID): PlacementPageCursor | null {
  if (!value) return null;

  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    if (
      parsed.v !== 1 ||
      typeof parsed.label !== "string" ||
      parsed.label.length > 160 ||
      typeof parsed.id !== "string" ||
      !id.test(parsed.id)
    )
      throw new Error("Malformed cursor");
    return { label: parsed.label, id: parsed.id };
  } catch {
    throw new BadRequestException("Invalid placement cursor.");
  }
}
