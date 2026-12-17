"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import { Store } from "lucide-react";
import { useStoreStatus } from "@/api/store";
import type { RailItem } from "@/components/layouts/sidebar/rail-items";

/** The rail's Store entry, only while this engine has a store. */
export function useStoreNavItem(href = "/workspace/store"): RailItem | null {
  const label = useTranslations("Store")("nav");
  const enabled = useStoreStatus().data?.enabled ?? false;
  return useMemo(() => (enabled ? { href, label, icon: Store } : null), [enabled, href, label]);
}
