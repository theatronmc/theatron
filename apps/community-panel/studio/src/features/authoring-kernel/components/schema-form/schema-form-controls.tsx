"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { MinecraftRegistryPicker } from "@/components/item-editor/minecraft-registry-picker";
import { Input } from "@/components/ui/input";
import { RangeSlider } from "@/components/ui/range-slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { FieldModel } from "./model";
import { useFieldTitle } from "./use-field-title";

interface ScalarControlProps {
  field: FieldModel;
  id: string;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
}

const NULL_OPTION = "__null__";

export function NumberSelectControl({ field, id, value, onChange, disabled }: Readonly<ScalarControlProps>) {
  const t = useTranslations("SchemaForm");
  const current = typeof value === "number" ? String(value) : "";
  return (
    <Select value={current || undefined} onValueChange={(next) => onChange(Number(next))} disabled={disabled}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={field.placeholder ?? t("choose")} />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(field.numberLabels ?? {}).map(([stored, label]) => (
          <SelectItem key={stored} value={stored}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function RangeControl({ field, id, value, onChange, disabled }: Readonly<ScalarControlProps>) {
  const current = typeof value === "number" ? value : Number(field.default ?? field.min ?? 0);
  return (
    <div className="flex items-center gap-3">
      <RangeSlider
        id={id}
        className="flex-1"
        min={field.min}
        max={field.max}
        step={field.step ?? 1}
        value={current}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
      />
      <span className="text-muted-foreground min-w-14 text-right text-sm tabular-nums">
        {current}
        {field.suffix ?? ""}
      </span>
    </div>
  );
}

export function BooleanControl({ field, id, value, onChange, disabled }: Readonly<ScalarControlProps>) {
  const title = useFieldTitle(field);
  const checked = value === true || (value === undefined && field.default === true);
  return <Switch id={id} checked={checked} disabled={disabled} aria-label={title} onCheckedChange={onChange} />;
}

export function EnumControl({ field, id, value, onChange, disabled }: Readonly<ScalarControlProps>) {
  const t = useTranslations("SchemaForm");
  const valueLabel = useEnumValueLabel();
  const emptyOption = field.nullable ? NULL_OPTION : "";
  const current = typeof value === "string" ? value : emptyOption;
  return (
    <Select
      value={current || undefined}
      onValueChange={(v) => onChange(v === NULL_OPTION ? null : v)}
      disabled={disabled}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={field.placeholder ?? t("choose")} />
      </SelectTrigger>
      <SelectContent>
        {field.nullable ? <SelectItem value={NULL_OPTION}>{t("none")}</SelectItem> : null}
        {(field.enumValues ?? []).map((opt) => (
          <SelectItem key={opt} value={opt}>
            {field.enumLabels?.[opt] ?? valueLabel(field.key, opt)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function NumberControl({ field, id, value, onChange, disabled }: Readonly<ScalarControlProps>) {
  const display = typeof value === "number" ? String(value) : "";
  return (
    <div className="bg-surface-raised flex items-center rounded-[28px]">
      <Input
        id={id}
        type="number"
        inputMode={field.base === "integer" ? "numeric" : "decimal"}
        step={field.step ?? (field.base === "integer" ? 1 : "any")}
        min={field.min}
        max={field.max}
        value={display}
        disabled={disabled}
        placeholder={field.placeholder}
        className="bg-transparent"
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === "") return onChange(field.nullable ? null : undefined);
          const n = field.base === "integer" ? parseInt(raw, 10) : parseFloat(raw);
          onChange(Number.isNaN(n) ? undefined : n);
        }}
      />
      {field.suffix ? <span className="text-muted-foreground shrink-0 pr-4 text-sm">{field.suffix}</span> : null}
    </div>
  );
}

export function StringControl({ field, id, value, onChange, disabled }: Readonly<ScalarControlProps>) {
  const t = useTranslations("SchemaForm");
  const title = useFieldTitle(field);
  const display = typeof value === "string" ? value : "";
  if (isMinecraftRegistryField(field)) {
    return (
      <MinecraftRegistryPicker
        value={display}
        onChange={onChange}
        minecraftOptions={registryFallbackForField(field)}
        placeholder={t("chooseElement")}
        ariaLabel={title}
        disabled={disabled}
      />
    );
  }
  const isLong = /(description|text|message|body|content)$/i.test(field.key);
  const emptyValue = field.nullable ? null : undefined;
  const set = (raw: string) => onChange(raw === "" ? emptyValue : raw);
  return isLong ? (
    <Textarea
      id={id}
      value={display}
      disabled={disabled}
      maxLength={field.maxLength}
      placeholder={field.placeholder}
      onChange={(e) => set(e.target.value)}
    />
  ) : (
    <Input
      id={id}
      value={display}
      disabled={disabled}
      maxLength={field.maxLength}
      placeholder={field.placeholder ?? (field.pattern ? t("patternFormat", { pattern: field.pattern }) : undefined)}
      onChange={(e) => set(e.target.value)}
    />
  );
}

function useEnumValueLabel(): (fieldKey: string, value: string) => string {
  const t = useTranslations("SchemaForm");
  return (fieldKey, value) => {
    const key = fieldKey.toLowerCase();
    if (key === "animal" || key === "entitytype" || key === "entity") {
      const normalized = value.replace(/^minecraft:/, "");
      return t.has(`animals.${normalized}` as never) ? t(`animals.${normalized}` as never) : humanLabel(normalized);
    }
    return t.has(`valueLabels.${value}` as never) ? t(`valueLabels.${value}` as never) : humanLabel(value);
  };
}

function humanLabel(value: string): string {
  return value
    .replace(/^minecraft:/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function isMinecraftRegistryField(field: FieldModel): boolean {
  const key = field.key.toLowerCase();
  return ["item", "itemid", "material", "block", "blocktype", "carriedblock", "displayblock"].includes(key);
}

function registryFallbackForField(field: FieldModel): string[] {
  return field.key.toLowerCase().includes("block") ? COMMON_BLOCKS : COMMON_ITEMS;
}

const COMMON_ITEMS = [
  "minecraft:air",
  "minecraft:apple",
  "minecraft:bread",
  "minecraft:emerald",
  "minecraft:diamond",
  "minecraft:iron_ingot",
  "minecraft:gold_ingot",
  "minecraft:stick",
  "minecraft:bow",
  "minecraft:arrow",
  "minecraft:shield",
  "minecraft:iron_sword",
  "minecraft:diamond_sword",
  "minecraft:paper",
  "minecraft:book",
  "minecraft:compass",
  "minecraft:clock",
];

const COMMON_BLOCKS = [
  "minecraft:stone",
  "minecraft:dirt",
  "minecraft:grass_block",
  "minecraft:oak_planks",
  "minecraft:glass",
  "minecraft:torch",
  "minecraft:chest",
  "minecraft:crafting_table",
  "minecraft:furnace",
  "minecraft:iron_block",
  "minecraft:gold_block",
  "minecraft:diamond_block",
  "minecraft:emerald_block",
];

/** Keeps invalid JSON in local text so the parent value only receives parsed data. */
export function JsonField({
  id,
  value,
  onChange,
  disabled,
}: Readonly<{
  id: string;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
}>) {
  const t = useTranslations("SchemaForm");
  const [text, setText] = useState(() => (value === undefined ? "" : JSON.stringify(value, null, 2)));
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-1">
      <Textarea
        id={id}
        value={text}
        disabled={disabled}
        className="font-mono text-xs"
        rows={4}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (next.trim() === "") {
            setError(null);
            onChange(undefined);
            return;
          }
          try {
            onChange(JSON.parse(next));
            setError(null);
          } catch {
            setError(t("invalidJson"));
          }
        }}
      />
      {error ? <p className="text-xs text-destructive-text">{error}</p> : null}
    </div>
  );
}
