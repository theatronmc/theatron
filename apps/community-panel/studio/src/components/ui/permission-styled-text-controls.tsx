"use client";

import { useTranslations } from "next-intl";
import type { PermissionStyledText, StyledTextPaint } from "@apeyron-engineering/shared-types";
export { TextDecorationToolbar as PermissionDecorationToolbar } from "@/components/ui/text-decoration-toolbar";
import { MINECRAFT_COLORS, MINECRAFT_COLOR_HEX, MINECRAFT_RAINBOW_GRADIENT } from "@/lib/minecraft-colors";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/components/ui/utils";

const RAINBOW = "__rainbow__";
const CUSTOM = "__custom__";

export function PermissionPaintSelect({
  value,
  onChange,
}: Readonly<{
  value: StyledTextPaint;
  onChange: (paint: StyledTextPaint) => void;
}>) {
  const t = useTranslations("PermissionPaint");
  const tColors = useTranslations("AuthoringChrome");
  const preset = value.kind === "solid" && Object.values(MINECRAFT_COLOR_HEX).includes(value.color.toUpperCase());
  const solidValue = preset ? value.color.toUpperCase() : CUSTOM;
  const selectValue = value.kind === "rainbow" ? RAINBOW : solidValue;
  const label = value.kind === "rainbow" ? t("rainbow") : value.color.toUpperCase();
  return (
    <div className="flex shrink-0 items-center gap-2">
      <Select
        value={selectValue}
        onValueChange={(next) => {
          if (next === RAINBOW) onChange({ kind: "rainbow" });
          else if (next === CUSTOM)
            onChange(value.kind === "solid" ? value : { kind: "solid", color: MINECRAFT_COLOR_HEX.white });
          else onChange({ kind: "solid", color: next });
        }}
      >
        <SelectTrigger
          aria-label={t("textColor", { color: label })}
          className="size-11 justify-center rounded-full px-0 [&>svg]:hidden"
        >
          <PaintDot paint={value} />
        </SelectTrigger>
        <SelectContent align="end" className="!shadow-none">
          {MINECRAFT_COLORS.map(([name]) => (
            <SelectItem key={name} value={MINECRAFT_COLOR_HEX[name]}>
              <span className="flex items-center gap-2">
                <PaintDot paint={{ kind: "solid", color: MINECRAFT_COLOR_HEX[name] }} />
                {tColors(`colors.${name}`)}
              </span>
            </SelectItem>
          ))}
          <SelectItem value={RAINBOW}>
            <span className="flex items-center gap-2">
              <PaintDot paint={{ kind: "rainbow" }} />
              {t("rainbowGradient")}
            </span>
          </SelectItem>
          <SelectItem value={CUSTOM}>{t("customRgb")}</SelectItem>
        </SelectContent>
      </Select>
      {selectValue === CUSTOM && (
        <input
          type="color"
          aria-label={t("customRgb")}
          className="size-9 cursor-pointer rounded-full bg-transparent"
          value={value.kind === "solid" ? value.color : MINECRAFT_COLOR_HEX.white}
          onChange={(event) => onChange({ kind: "solid", color: event.target.value.toUpperCase() })}
        />
      )}
    </div>
  );
}

export function PermissionStyledText({
  value,
  fallback,
}: Readonly<{ value?: PermissionStyledText; fallback: string }>) {
  if (!value) return <span>{fallback}</span>;
  const style =
    value.paint.kind === "rainbow"
      ? {
          backgroundImage: MINECRAFT_RAINBOW_GRADIENT,
          backgroundClip: "text",
          WebkitBackgroundClip: "text",
          color: "transparent",
        }
      : { color: value.paint.color };
  return (
    <span
      data-slot="permission-styled-text"
      className={cn(
        value.decorations?.bold && "font-bold",
        value.decorations?.italic && "italic",
        value.decorations?.underline && "underline",
        value.decorations?.strikethrough && "line-through",
      )}
      style={style}
    >
      {value.text}
    </span>
  );
}

function PaintDot({ paint }: Readonly<{ paint: StyledTextPaint }>) {
  return (
    <span
      aria-hidden
      className="border-border/60 inline-block size-3 rounded-full border"
      style={
        paint.kind === "rainbow" ? { backgroundImage: MINECRAFT_RAINBOW_GRADIENT } : { backgroundColor: paint.color }
      }
    />
  );
}
