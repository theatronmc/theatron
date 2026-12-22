"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/components/ui/utils";

export function ImmediateSettingBadge({ className }: Readonly<{ className?: string }>) {
  const t = useTranslations("UiImmediateSetting");
  return (
    <Badge tone="info" appearance="soft" className={cn("shrink-0", className)}>
      {t("label")}
    </Badge>
  );
}
