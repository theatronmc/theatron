"use client";

import { useTranslations } from "next-intl";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/components/ui/utils";
import {
  MINECRAFT_COLORS,
  minecraftColorCss,
  type MinecraftColor,
} from "@/lib/minecraft-colors";

const PRESET_VALUE = "__preset__";

export function MinecraftColorSelect({
  value,
  presetColor,
  onValueChange,
  className,
}: {
  value?: MinecraftColor;
  presetColor?: string;
  onValueChange: (value: MinecraftColor | undefined) => void;
  className?: string;
}) {
  const t = useTranslations("AuthoringChrome");
  const selected = MINECRAFT_COLORS.find(([color]) => color === value);
  const selectedCss = selected ? minecraftColorCss(selected[0]) : presetColor;
  const selectedLabel = selected ? t(`colors.${selected[0]}`) : t("presetColor");

  return (
    <Select
      value={value ?? PRESET_VALUE}
      onValueChange={(next) => onValueChange(
        next === PRESET_VALUE ? undefined : next as MinecraftColor,
      )}
    >
      <SelectTrigger className={cn("w-full", className)}>
        <span className="flex min-w-0 items-center gap-2">
          {selectedCss ? <MinecraftColorDot color={selectedCss} /> : null}
          <span className="truncate">{selectedLabel}</span>
        </span>
      </SelectTrigger>
      <SelectContent align="end" className="!shadow-none">
        {presetColor ? (
          <SelectItem value={PRESET_VALUE}>
            <span className="flex items-center gap-2">
              <MinecraftColorDot color={presetColor} />
              {t("presetColor")}
            </span>
          </SelectItem>
        ) : null}
        {MINECRAFT_COLORS.map(([color]) => (
          <SelectItem key={color} value={color}>
            <span className="flex items-center gap-2">
              <MinecraftColorDot color={minecraftColorCss(color)} />
              {t(`colors.${color}`)}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function MinecraftColorDot({ color }: { color: string }) {
  return (
    <span
      className="border-border/60 inline-block size-3 shrink-0 rounded-full border"
      style={{ backgroundColor: color }}
      aria-hidden
    />
  );
}
