"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { PluginTargetDownload } from "@apeyron-engineering/shared-types";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export function MinecraftVersionPicker({
  targets,
  value,
  onChange,
  label,
  className,
}: Readonly<{
  targets: PluginTargetDownload[];
  value: string;
  onChange: (targetId: string) => void;
  label?: string;
  className?: string;
}>) {
  const t = useTranslations("PluginVersionPicker");
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label ?? t("label")} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {targets.map((target) => (
          <SelectItem key={target.targetId} value={target.targetId}>
            {t("option", { version: target.minecraftVersion })}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Falls back to the newest build when the selected target disappears on refetch. */
export function useSelectedTarget(targets: PluginTargetDownload[]) {
  const [selectedId, setSelectedId] = useState(targets[0]?.targetId);
  const target = targets.find((candidate) => candidate.targetId === selectedId) ?? targets[0];
  return [target, setSelectedId] as const;
}
