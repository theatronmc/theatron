"use client";

import type { StyledTextDecoration, StyledTextDecorations } from "@apeyron-engineering/shared-types";
import { Bold, Italic, Strikethrough, Underline } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/components/ui/utils";

export function TextDecorationToolbar({
  value,
  onChange,
}: Readonly<{
  value: StyledTextDecorations | undefined;
  onChange: (value: StyledTextDecorations | undefined) => void;
}>) {
  const t = useTranslations("UiTextFormatting");
  const actions: Array<[StyledTextDecoration, string, typeof Bold]> = [
    ["bold", t("bold"), Bold],
    ["italic", t("italic"), Italic],
    ["underline", t("underline"), Underline],
    ["strikethrough", t("strikethrough"), Strikethrough],
  ];
  return (
    <div role="group" aria-label={t("group")} className="flex gap-2">
      {actions.map(([key, label, Icon]) => {
        const selected = value?.[key] === true;
        return (
          <button
            key={key}
            type="button"
            aria-label={label}
            aria-pressed={selected}
            onClick={() => {
              const next = { ...value };
              if (selected) delete next[key];
              else next[key] = true;
              onChange(Object.keys(next).length ? next : undefined);
            }}
            className={cn(
              "bg-surface-raised text-muted-foreground flex size-10 items-center justify-center rounded-full",
              selected && "bg-primary text-primary-foreground",
            )}
          >
            <Icon className="size-4" />
          </button>
        );
      })}
    </div>
  );
}
