"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";

export function SettingGroup({
  id,
  label,
  hint,
  alwaysOpen,
  open,
  onToggle,
  children,
}: Readonly<{
  id: string;
  label: string;
  hint: ReactNode;
  alwaysOpen: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}>) {
  const t = useTranslations("ExtGraphSettings");
  return (
    <fieldset className="border-border min-w-0 space-y-3 rounded-xs border p-3">
      <legend className="max-w-full px-1 text-sm font-medium [overflow-wrap:anywhere]">{label}</legend>
      {hint}
      {alwaysOpen ? null : (
        <Button
          className="h-auto min-h-11 max-w-full whitespace-normal text-left [overflow-wrap:anywhere]"
          variant="ghost"
          aria-expanded={open}
          aria-controls={`${id}-fields`}
          onClick={onToggle}
        >
          {open ? t("close", { label }) : t("open", { label })}
        </Button>
      )}
      {alwaysOpen || open ? <div id={`${id}-fields`}>{children}</div> : null}
    </fieldset>
  );
}
