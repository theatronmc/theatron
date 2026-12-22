"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/components/ui/utils";

const PRESET_VALUES = ["0", "10", "20", "30", "40", "50"] as const;
const CUSTOM_VALUE = "__custom__";

export function PermissionWeightField(props: Readonly<Omit<PermissionPresetNumberFieldProps, "kind">>) {
  return <PermissionPresetNumberField {...props} kind="weight" />;
}

export function PermissionPriorityField(props: Readonly<Omit<PermissionPresetNumberFieldProps, "kind">>) {
  return <PermissionPresetNumberField {...props} kind="priority" />;
}

interface PermissionPresetNumberFieldProps {
  id: string;
  kind: "weight" | "priority";
  value: string;
  onChange: (value: string) => void;
}

function PermissionPresetNumberField({ id, kind, value, onChange }: Readonly<PermissionPresetNumberFieldProps>) {
  const t = useTranslations("PermissionNumberField");
  const label = t(kind);
  const initialMode = getMode(value);
  const [customSelected, setCustomSelected] = useState(initialMode === CUSTOM_VALUE);
  const mode = customSelected ? CUSTOM_VALUE : getMode(value);
  const customLabel = t("custom", { kind });

  return (
    <div className="grid gap-2">
      <Label>{label}</Label>
      <div role="group" aria-label={label} className="flex flex-wrap gap-2">
        {PRESET_VALUES.map((preset) => {
          const selected = mode === preset;
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={selected}
              aria-label={t("preset", { label, value: preset })}
              onClick={() => {
                setCustomSelected(false);
                onChange(preset);
              }}
              className={cn(
                "bg-surface-raised text-muted-foreground flex size-10 items-center justify-center rounded-full text-xs font-medium transition-colors",
                selected && "bg-primary text-primary-foreground",
              )}
            >
              {preset}
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={mode === CUSTOM_VALUE}
          aria-label={customLabel}
          onClick={() => setCustomSelected(true)}
          className={cn(
            "bg-surface-raised text-muted-foreground flex size-10 items-center justify-center rounded-full text-base font-medium transition-colors",
            mode === CUSTOM_VALUE && "bg-primary text-primary-foreground",
          )}
        >
          …
        </button>
      </div>
      {mode === CUSTOM_VALUE && (
        <Input
          id={`${id}-custom`}
          type="number"
          aria-label={t("customValue", { kind })}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  );
}

function getMode(value: string): string {
  if (!value) return "";
  return PRESET_VALUES.includes(value as (typeof PRESET_VALUES)[number]) ? value : CUSTOM_VALUE;
}
