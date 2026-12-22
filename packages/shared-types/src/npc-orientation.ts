/** The placement-owned facing direction of a humanoid NPC. */
export interface NpcOrientation {
  /** Minecraft yaw in degrees. Zero faces due south. */
  yaw: number;
  /** Minecraft pitch in degrees. Negative looks up; positive looks down. */
  pitch: number;
}

export const DEFAULT_NPC_ORIENTATION: NpcOrientation = { yaw: 0, pitch: 0 };

export const NPC_ORIENTATION_YAW_MIN = -180;
export const NPC_ORIENTATION_YAW_MAX = 180;
export const NPC_ORIENTATION_PITCH_MIN = -90;
export const NPC_ORIENTATION_PITCH_MAX = 90;
export const NPC_ADVANCED_ORIENTATION_KEYS = [
  "theatron:npc.orientation.body",
  "theatron:npc.orientation.head-yaw",
  "theatron:npc.orientation.head-pitch",
  "theatron:npc.orientation.look-target",
] as const;

/** Normalize equivalent horizontal angles into the portable Minecraft interval. */
export function normalizeNpcYaw(yaw: number): number {
  if (!Number.isFinite(yaw)) throw new RangeError("NPC yaw must be finite");
  const normalized = ((((yaw + 180) % 360) + 360) % 360) - 180;
  return Object.is(normalized, -0) ? 0 : normalized;
}

/** Validate and return the portable vertical look angle. */
export function normalizeNpcPitch(pitch: number): number {
  if (!Number.isFinite(pitch) || pitch < NPC_ORIENTATION_PITCH_MIN || pitch > NPC_ORIENTATION_PITCH_MAX) {
    throw new RangeError("NPC pitch must be between -90 and 90 degrees");
  }
  return Object.is(pitch, -0) ? 0 : pitch;
}

export function normalizeNpcOrientation(orientation: NpcOrientation): NpcOrientation {
  return {
    yaw: normalizeNpcYaw(orientation.yaw),
    pitch: normalizeNpcPitch(orientation.pitch),
  };
}
