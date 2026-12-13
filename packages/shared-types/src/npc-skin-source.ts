export const MOJANG_USERNAME_PATTERN = /^[A-Za-z0-9_]{1,16}$/;
export const PRESET_SKIN_KEY_PATTERN = /^[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_./-]*$/;

export interface MojangAccountSkinSource {
  type: "mojang-account";
  username: string;
}

export interface PresetNpcSkinSource {
  type: "preset";
  presetKey: string;
}

export type NpcSkinSource = MojangAccountSkinSource | PresetNpcSkinSource;

export function readNpcSkinSource(raw: unknown, legacySkin?: unknown): NpcSkinSource | null {
  if (raw && typeof raw === "object") {
    const source = raw as Record<string, unknown>;
    if (source.type === "mojang-account" && typeof source.username === "string") {
      const username = source.username.trim();
      return MOJANG_USERNAME_PATTERN.test(username) ? { type: "mojang-account", username } : null;
    }
    if (source.type === "preset" && typeof source.presetKey === "string") {
      const presetKey = source.presetKey.trim();
      return PRESET_SKIN_KEY_PATTERN.test(presetKey) ? { type: "preset", presetKey } : null;
    }
    return null;
  }

  if (typeof legacySkin !== "string") return null;
  const username = legacySkin.trim();
  return MOJANG_USERNAME_PATTERN.test(username) ? { type: "mojang-account", username } : null;
}
