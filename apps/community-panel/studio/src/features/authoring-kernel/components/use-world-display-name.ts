"use client";

import { useTranslations } from "next-intl";
import { baseWorldNameKey } from "@/features/authoring-kernel/world-model/domain/world-labels";

/** The base worlds' names as the map shows them; any other world keeps its own display name. */
export function useWorldDisplayName() {
  const t = useTranslations("MapWorldNames");
  return (worldKey: string, displayName: string) => {
    const key = baseWorldNameKey(worldKey);
    return key ? t(key) : displayName;
  };
}
