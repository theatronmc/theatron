"use client";

import { useMemo } from "react";
import { usePresetSkin } from "@/api/preset-skins";
import { useServerPlayerHead } from "@/api/server-runtime";
import type { NpcPointSettings } from "@/features/authoring-kernel/world-model/domain/marker";
import { defaultNpcHead, npcHeadSource, type NpcHeadImageValue, type NpcHeadSource } from "./npc-head-source";

/** Resolves the NPC's skin head, falling back to its entity type's default. */
export function useNpcHead(serverId: string, npc: NpcPointSettings | null): NpcHeadImageValue | null {
  const head = useResolvedNpcHead(serverId, npc ? npcHeadSource(npc) : null);
  return head ?? (npc ? defaultNpcHead(npc) : null);
}

export function useResolvedNpcHead(serverId: string, source: NpcHeadSource | null): NpcHeadImageValue | null {
  const username = source?.type === "mojang-account" ? source.username : undefined;
  const presetKey = source?.type === "preset" ? source.key : null;
  const accountHead = useServerPlayerHead(serverId, username, username);
  const preset = usePresetSkin(presetKey);
  const url =
    source?.type === "preset"
      ? preset.data?.sourceUrl
      : accountHead.data && username
        ? `data:${accountHead.data.contentType};base64,${accountHead.data.bytes}`
        : undefined;
  const skinAtlas = source?.type === "preset";
  return useMemo(() => (url ? { url, skinAtlas } : null), [skinAtlas, url]);
}
