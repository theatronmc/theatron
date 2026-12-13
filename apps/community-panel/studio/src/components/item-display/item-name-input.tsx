"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import type { ItemNameStyle } from "@apeyron-engineering/shared-types";
import { Palette, RotateCcw } from "lucide-react";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import { MINECRAFT_COLOR_HEX } from "@/lib/minecraft-colors";
import { TextDecorationToolbar } from "@/components/ui/text-decoration-toolbar";
import { PermissionPaintSelect } from "@/components/ui/permission-styled-text-controls";

export function ItemNameInput({
  value,
  style,
  onChange,
  onStyleChange,
  id = "item-name",
  placeholder: placeholderProp,
  formatLabel: formatLabelProp,
  required = true,
  minLength = 2,
  maxLength = 120,
}: {
  value: string;
  style?: ItemNameStyle;
  onChange: (value: string) => void;
  onStyleChange: (style: ItemNameStyle | undefined) => void;
  /** A second use of the input (a lore line) needs its own id, copy and bounds. */
  id?: string;
  placeholder?: string;
  formatLabel?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
}) {
  const t = useTranslations("ItemNameInput");
  const placeholder = placeholderProp ?? t("placeholder");
  const formatLabel = formatLabelProp ?? t("formatLabel");
  const [open, setOpen] = useState(false);
  const current = style ?? {
    paint: { kind: "solid" as const, color: MINECRAFT_COLOR_HEX.white },
  };
  return (
    <div className="relative">
      <Input
        id={id}
        required={required}
        minLength={minLength}
        maxLength={maxLength}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        className="pr-12"
        style={{
          color:
            current.paint.kind === "solid" ? current.paint.color : undefined,
          ...(current.paint.kind === "rainbow"
            ? {
                backgroundImage: `linear-gradient(90deg,${[MINECRAFT_COLOR_HEX.red, MINECRAFT_COLOR_HEX.gold, MINECRAFT_COLOR_HEX.yellow, MINECRAFT_COLOR_HEX.green, MINECRAFT_COLOR_HEX.aqua, MINECRAFT_COLOR_HEX.blue, MINECRAFT_COLOR_HEX.light_purple].join(",")})`,
                backgroundClip: "text",
                WebkitBackgroundClip: "text",
                color: "transparent",
                caretColor: MINECRAFT_COLOR_HEX.white,
              }
            : {}),
          fontWeight: current.decorations?.bold ? 700 : undefined,
          fontStyle: current.decorations?.italic ? "italic" : undefined,
          textDecorationLine:
            [
              current.decorations?.underline && "underline",
              current.decorations?.strikethrough && "line-through",
            ]
              .filter(Boolean)
              .join(" ") || undefined,
        }}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={formatLabel}
            aria-expanded={open}
            aria-controls={`${id}-toolbar`}
            className="absolute right-1 top-1 flex size-9 items-center justify-center rounded-full text-muted-foreground hover:bg-primary/10 hover:text-primary"
          >
            <Palette className="size-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          id={`${id}-toolbar`}
          side="top"
          align="end"
          sideOffset={12}
          className="glass flex w-auto max-w-[calc(100vw-2rem)] items-center gap-3 rounded-full border-0 p-2 shadow-float backdrop-blur-xl"
        >
          <TextDecorationToolbar
            value={current.decorations}
            onChange={(decorations) =>
              onStyleChange({ ...current, decorations })
            }
          />
          <div className="flex items-center gap-1 border-l border-border/50 pl-2">
            <button
              type="button"
              aria-label={t("reset")}
              title={t("reset")}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-overlay hover:text-foreground"
              onClick={() => onStyleChange(undefined)}
            >
              <RotateCcw className="size-4" />
            </button>
            <PermissionPaintSelect
              value={current.paint}
              onChange={(paint) => onStyleChange({ ...current, paint })}
            />
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
