import { npcEntityAuthoringProfile, type NpcSkinSource } from "@apeyron-engineering/shared-types";
import { DEFAULT_STEVE_SKIN_URL } from "@/components/minecraft/npc-skin-assets";
import type { NpcPointSettings } from "@/features/authoring-kernel/world-model/domain/marker";

export type NpcHeadSource =
  | { type: "mojang-account"; username: string }
  | { type: "preset"; key: string };

/** A head as it is drawn: a rendered head image, or a skin atlas the face is cropped from. */
export interface NpcHeadImageValue {
  url: string;
  skinAtlas: boolean;
}

export const DEFAULT_NPC_HEAD: NpcHeadImageValue = { url: DEFAULT_STEVE_SKIN_URL, skinAtlas: true };

export function npcHeadSource(npc: {
  skin: string | null;
  skinSource?: NpcSkinSource | null;
}): NpcHeadSource | null {
  if (npc.skinSource?.type === "preset") {
    return { type: "preset", key: npc.skinSource.presetKey };
  }
  const username =
    npc.skinSource?.type === "mojang-account"
      ? npc.skinSource.username
      : npc.skin;
  return username ? { type: "mojang-account", username } : null;
}

/** Returns the default head for humanoids and null for other NPCs. */
export function defaultNpcHead(npc: Pick<NpcPointSettings, "properties">): NpcHeadImageValue | null {
  const property = npc.properties["theatron:npc.identity.entity-type"];
  const entityType = property && "value" in property && typeof property.value === "string" ? property.value : null;
  return entityType && npcEntityAuthoringProfile(entityType)?.families.includes("humanoid") ? DEFAULT_NPC_HEAD : null;
}

export function liveNpcHeadSource(
  live: { key?: string; skin?: string },
  authored?: { skin: string | null; skinSource?: NpcSkinSource | null } | null,
): NpcHeadSource | null {
  if (authored) return npcHeadSource(authored);
  return live.skin
    ? { type: "mojang-account", username: live.skin }
    : null;
}
