"use client";

import { useTranslations } from "next-intl";
import { Store } from "lucide-react";
import { useStoreStatus } from "@/api/store";
import type { RailItem } from "@/components/layouts/sidebar/rail-items";

/** The rail's Store entry, only while this engine has a store. */
export function useStoreNavItem(href = "/workspace/store"): RailItem | null {
  const t = useTranslations("Store");
  const status = useStoreStatus();
  return status.data?.enabled ? { href, label: t("nav"), icon: Store } : null;
}
