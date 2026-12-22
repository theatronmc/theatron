"use client";

import type { ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Combobox, type ComboboxItem } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { useItemCatalogue, type Pickable } from "@/components/minecraft/item-picker";
import { MINECRAFT_ITEM_KEYS, minecraftItemName } from "@/config/minecraft/minecraft-items";
import { FlowSelect } from "./flow-select";

const VANILLA_ITEMS: Pickable[] = MINECRAFT_ITEM_KEYS.map((key) => ({
  key: `minecraft:${key}`,
  label: minecraftItemName(key),
  custom: false,
}));

export function InspectorField({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium">{label}</p>
      {children}
    </div>
  );
}

export function FlowResourceSelect({
  label,
  value,
  options,
  onChange,
  emptyLabel,
}: Readonly<{
  label: string;
  value: string;
  options: ComboboxItem[];
  onChange: (value: string) => void;
  emptyLabel?: string;
}>) {
  const t = useTranslations("FlowControls");
  const locale = useLocale();
  const missing = !!value && !options.some((option) => option.value === value);
  return (
    <InspectorField label={label}>
      <Combobox
        ariaLabel={label}
        value={value}
        items={missing ? [{ value, label: t("selectionUnavailable") }, ...options] : options}
        onValueChange={onChange}
        placeholder={emptyLabel ?? t("choose")}
        searchPlaceholder={t("searchField", { label: label.toLocaleLowerCase(locale) })}
        emptyMessage={t("noResults")}
      />
      {missing ? (
        <p role="alert" className="text-destructive-text text-xs">
          {t("savedSelectionUnavailable")}
        </p>
      ) : null}
    </InspectorField>
  );
}

type ItemProps = {
  value: string;
  onChange: (key: string) => void;
  serverId?: string;
  label?: string;
  ariaLabel?: string;
  className?: string;
};
export function FlowItemSelect(props: ItemProps) {
  return props.serverId ? <ServerItemSelect {...props} /> : <ItemSelect {...props} catalogue={VANILLA_ITEMS} />;
}
function ServerItemSelect(props: Readonly<ItemProps>) {
  const { catalogue } = useItemCatalogue(props.serverId);
  return <ItemSelect {...props} catalogue={catalogue} />;
}
function ItemSelect({
  value,
  onChange,
  catalogue,
  label,
  ariaLabel,
  className,
}: ItemProps & { catalogue: Pickable[] }) {
  const t = useTranslations("FlowControls");
  const items: ComboboxItem[] = catalogue.map((item) => ({
    value: item.key,
    label: item.label,
    keywords: [item.key],
    group: item.custom ? t("serverItems") : "Minecraft",
  }));
  const missing = !!value && !items.some((item) => item.value === value);
  const row = (item: ComboboxItem) => {
    const selected = catalogue.find((entry) => entry.key === item.value);
    return (
      <span className="flex items-center gap-2">
        <MinecraftItemIcon
          itemKey={item.value}
          textureHash={selected?.textureHash}
          textureHashes={selected?.textureHashes}
          modelHash={selected?.modelHash}
          fallbackItemKey={selected?.material}
          className="size-6 shrink-0"
        />
        <span className="truncate">{item.label}</span>
      </span>
    );
  };
  return (
    <InspectorField label={label ?? t("item")}>
      <Combobox
        className={className}
        ariaLabel={ariaLabel ?? t("item")}
        value={value}
        items={missing ? [{ value, label: t("itemUnavailable") }, ...items] : items}
        onValueChange={onChange}
        placeholder={t("chooseItem")}
        searchPlaceholder={t("searchItems")}
        emptyMessage={t("noItems")}
        renderItem={row}
        renderSelectedItem={row}
      />
      {missing ? (
        <p role="alert" className="text-destructive-text text-xs">
          {t("savedItemMissing")}
        </p>
      ) : null}
    </InspectorField>
  );
}

export function FlowNumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  allowEmpty = false,
}: Readonly<{
  label: string;
  value: unknown;
  onChange: (value: number | undefined) => void;
  min: number;
  max: number;
  step?: number;
  allowEmpty?: boolean;
}>) {
  const t = useTranslations("FlowControls");
  const invalid =
    !allowEmpty &&
    (typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < min ||
      value > max ||
      (step === 1 && !Number.isInteger(value)));
  return (
    <label className="grid gap-1 text-xs font-medium">
      {label}
      <Input
        aria-label={label}
        type="number"
        min={min}
        max={max}
        step={step}
        aria-invalid={invalid}
        value={typeof value === "number" && Number.isFinite(value) ? value : ""}
        onChange={(event) => onChange(event.currentTarget.value === "" ? undefined : Number(event.currentTarget.value))}
      />
      {invalid ? (
        <span role="alert" className="text-destructive-text">
          {t(step === 1 ? "wholeNumberRange" : "numberRange", { min: String(min), max: String(max) })}
        </span>
      ) : null}
    </label>
  );
}

export function FlowRepeatability({
  value,
  onChange,
}: Readonly<{ value: unknown; onChange: (value: unknown) => void }>) {
  const t = useTranslations("FlowControls");
  const policy = value && typeof value === "object" ? (value as Record<string, unknown>) : { mode: "always" };
  const units = [
    { value: "seconds", label: t("units.seconds") },
    { value: "minutes", label: t("units.minutes") },
    { value: "hours", label: t("units.hours") },
    { value: "days", label: t("units.days") },
  ];
  const multiplier: Record<string, number> = { seconds: 1, minutes: 60, hours: 3600, days: 86400 };
  return (
    <InspectorField label={t("repeatability")}>
      <FlowSelect
        ariaLabel={t("repeatability")}
        value={String(policy.mode)}
        options={[
          { value: "always", label: t("repeatAlways") },
          { value: "once-per-publication", label: t("repeatOnce") },
          { value: "cooldown-per-player", label: t("repeatCooldown") },
        ]}
        onValueChange={(mode) =>
          onChange(mode === "cooldown-per-player" ? { mode, duration: 1, unit: "minutes" } : { mode })
        }
      />
      {policy.mode === "cooldown-per-player" ? (
        <div className="space-y-2">
          <FlowNumberField
            label={t("wait")}
            value={policy.duration}
            min={1}
            max={2592000 / (multiplier[String(policy.unit)] ?? 60)}
            onChange={(duration) => onChange({ ...policy, duration })}
          />
          <FlowSelect
            ariaLabel={t("waitUnit")}
            value={String(policy.unit)}
            options={units}
            onValueChange={(unit) =>
              onChange({
                ...policy,
                unit,
                duration: Math.min(Number(policy.duration) || 1, 2592000 / (multiplier[unit] ?? 60)),
              })
            }
          />
        </div>
      ) : null}
    </InspectorField>
  );
}
