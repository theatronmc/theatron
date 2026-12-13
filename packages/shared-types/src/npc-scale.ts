/** The sole authored property identity for visual and physical player NPC scale. */
export const NPC_APPEARANCE_SCALE_PROPERTY = "theatron:npc.appearance.scale" as const;

export const NPC_SCALE_MIN = 0.0625;
export const NPC_SCALE_MAX = 16;
export const NPC_SCALE_DEFAULT = 1;

export interface NpcScaleValue {
  scale: number;
}

export type NpcScaleParseResult =
  | { valid: true; value: NpcScaleValue }
  | { valid: false; reason: "type" | "scale" };

/** Validates the one persisted scale member while tolerating removable legacy members. */
export function parseNpcScale(value: unknown): NpcScaleParseResult {
  if (!isRecord(value)) return { valid: false, reason: "type" };
  if (!isNpcScale(value.scale)) return { valid: false, reason: "scale" };
  return { valid: true, value: { scale: value.scale } };
}

/** Removes legacy presentation and hitbox members from an authored scale value. */
export function canonicalNpcScale(value: unknown): NpcScaleValue | undefined {
  if (value === undefined) return undefined;
  const parsed = parseNpcScale(value);
  return parsed.valid ? parsed.value : undefined;
}

/** Resolves the runtime value without emitting an authored override for the default. */
export function resolveEffectiveNpcScale(value: unknown): number {
  return canonicalNpcScale(value)?.scale ?? NPC_SCALE_DEFAULT;
}

export function isNpcScale(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= NPC_SCALE_MIN && value <= NPC_SCALE_MAX;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
