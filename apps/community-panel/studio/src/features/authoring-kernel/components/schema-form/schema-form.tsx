"use client";

import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { MinecraftRegistryPicker } from "@/components/item-editor/minecraft-registry-picker";
import { ItemPicker, type Pickable } from "@/components/minecraft/item-picker";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { RangeSlider } from "@/components/ui/range-slider";
import { MultiCombobox, type ComboboxItem } from "@/components/ui/combobox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  addItemListValue,
  itemListValue,
  knownFieldLabel,
  modelSchema,
  removeItemListValue,
  type FieldModel,
  type FormPresentation,
  type JsonSchema,
} from "./model";

export interface FieldIssue {
  /** Dot path, e.g. `anchor.x`, matching the engine's zod issue paths. */
  path: string;
  message: string;
}

interface SchemaFormProps {
  schema: JsonSchema;
  value: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
  issues?: FieldIssue[];
  disabled?: boolean;
  /** Top-level keys hidden by the form and preserved in the value. */
  hiddenKeys?: string[];
  presentation?: FormPresentation;
  itemCatalogue?: Pickable[];
  roleOptions?: ComboboxItem[];
}

export function SchemaForm({
  schema,
  value,
  onChange,
  issues,
  disabled,
  hiddenKeys,
  presentation,
  itemCatalogue = [],
  roleOptions = [],
}: SchemaFormProps) {
  const t = useTranslations("SchemaForm");
  const fields = useMemo(() => {
    const all = modelSchema(schema, presentation);
    return all.filter((field) => !hiddenKeys?.includes(field.key) && fieldIsVisible(field, value));
  }, [schema, hiddenKeys, presentation, value]);
  const issueByPath = useMemo(() => {
    const m = new Map<string, string>();
    for (const i of issues ?? []) if (!m.has(i.path)) m.set(i.path, i.message);
    return m;
  }, [issues]);

  if (fields.length === 0) {
    return <p className="text-sm text-muted-foreground">{presentation?.emptyState ?? t("emptyDefault")}</p>;
  }

  return (
    <div className="flex flex-col gap-5">
      {fields.map((f) => (
        <FieldRow
          key={f.key}
          field={f}
          path={f.key}
          value={value[f.key]}
          onChange={(v) => onChange({ ...value, [f.key]: v })}
          issueByPath={issueByPath}
          disabled={disabled}
          itemCatalogue={itemCatalogue}
          roleOptions={roleOptions}
        />
      ))}
    </div>
  );
}

interface FieldRowProps {
  field: FieldModel;
  path: string;
  value: unknown;
  onChange: (v: unknown) => void;
  issueByPath: Map<string, string>;
  disabled?: boolean;
  itemCatalogue: Pickable[];
  roleOptions: ComboboxItem[];
}

function FieldRow({ field, path, value, onChange, issueByPath, disabled, itemCatalogue, roleOptions }: FieldRowProps) {
  const t = useTranslations("SchemaForm");
  const title = useFieldTitle(field);
  const issue = issueByPath.get(path);

  if (field.base === "object" && field.properties) {
    const obj = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    return (
      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{title}</legend>
        {field.description ? <p className="text-xs text-muted-foreground">{field.description}</p> : null}
        <div className="flex flex-col gap-4">
          {field.properties.map((sub) => (
            <FieldRow
              key={sub.key}
              field={sub}
              path={`${path}.${sub.key}`}
              value={obj[sub.key]}
              onChange={(v) => onChange({ ...obj, [sub.key]: v })}
              issueByPath={issueByPath}
              disabled={disabled}
              itemCatalogue={itemCatalogue}
              roleOptions={roleOptions}
            />
          ))}
        </div>
      </fieldset>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={path}>{title}</Label>
        {field.nullable ? (
          <span className="text-[11px] text-muted-foreground">{field.nullableLabel ?? t("optional")}</span>
        ) : null}
      </div>
      {field.description ? <p className="text-xs text-muted-foreground">{field.description}</p> : null}
      <FieldControl
        field={field}
        id={path}
        value={value}
        onChange={onChange}
        disabled={disabled}
        itemCatalogue={itemCatalogue}
        roleOptions={roleOptions}
      />
      {field.warning ? <p className="text-warning text-xs">{field.warning}</p> : null}
      {field.maxLength && typeof value === "string" ? (
        <p className="text-muted-foreground text-right text-[11px]">
          {value.length}/{field.maxLength}
        </p>
      ) : null}
      {issue ? <p className="text-xs text-destructive-text">{issue}</p> : null}
    </div>
  );
}

interface ControlProps {
  field: FieldModel;
  id: string;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
  itemCatalogue: Pickable[];
  roleOptions: ComboboxItem[];
}

const NULL_OPTION = "__null__";

function FieldControl({ field, id, value, onChange, disabled, itemCatalogue, roleOptions }: ControlProps) {
  const t = useTranslations("SchemaForm");
  const title = useFieldTitle(field);
  const valueLabel = useEnumValueLabel();
  if (field.control === "item") {
    return <ItemField field={field} value={value} onChange={onChange} disabled={disabled} catalogue={itemCatalogue} />;
  }
  if (field.control === "item-list") {
    return (
      <ItemListField field={field} value={value} onChange={onChange} disabled={disabled} catalogue={itemCatalogue} />
    );
  }
  if (field.control === "minecraft-time") {
    return (
      <MinecraftTimeField id={id} value={value} onChange={onChange} disabled={disabled} nullable={field.nullable} />
    );
  }
  if (field.control === "role-multiselect") {
    return <RoleMultiSelectField value={value} onChange={onChange} disabled={disabled} roles={roleOptions} />;
  }
  if (field.control === "number-select") {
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
  if (field.control === "range") {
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
  switch (field.base) {
    case "boolean": {
      const checked = value === true || (value === undefined && field.default === true);
      return <Switch id={id} checked={checked} disabled={disabled} aria-label={title} onCheckedChange={onChange} />;
    }

    case "enum": {
      const current = typeof value === "string" ? value : field.nullable ? NULL_OPTION : "";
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

    case "integer":
    case "number": {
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

    case "json":
      return <JsonField id={id} value={value} onChange={onChange} disabled={disabled} />;

    case "string":
    default: {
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
      const set = (raw: string) => onChange(raw === "" ? (field.nullable ? null : undefined) : raw);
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
          placeholder={
            field.placeholder ?? (field.pattern ? t("patternFormat", { pattern: field.pattern }) : undefined)
          }
          onChange={(e) => set(e.target.value)}
        />
      );
    }
  }
}

function fieldIsVisible(field: FieldModel, value: Record<string, unknown>): boolean {
  if (!field.visibleWhen) return true;
  const current = value[field.visibleWhen.key];
  if (field.visibleWhen.oneOf) return field.visibleWhen.oneOf.includes(current);
  return current === field.visibleWhen.equals;
}

function RoleMultiSelectField({
  value,
  onChange,
  disabled,
  roles,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  roles: ComboboxItem[];
}) {
  const t = useTranslations("SchemaForm");
  const selected = Array.isArray(value)
    ? value.filter((candidate): candidate is string => typeof candidate === "string")
    : [];

  return (
    <MultiCombobox
      items={roles}
      values={selected}
      onValuesChange={onChange}
      placeholder={t("rolesPlaceholder")}
      searchPlaceholder={t("rolesSearch")}
      emptyMessage={t("rolesEmpty")}
      ariaLabel={t("rolesAria")}
      disabled={disabled || roles.length === 0}
    />
  );
}

function ItemField({
  field,
  value,
  onChange,
  disabled,
  catalogue,
}: {
  field: FieldModel;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  catalogue: Pickable[];
}) {
  const t = useTranslations("SchemaForm");
  const selected = typeof value === "string" ? value : null;
  const item = catalogue.find((candidate) => candidate.key === selected);
  return (
    <ItemPicker title={field.title} catalogue={catalogue} value={selected} onPick={onChange}>
      <Button
        type="button"
        variant="secondary"
        disabled={disabled}
        className="h-11 w-full justify-start gap-3 rounded-[28px] border-0 px-3 font-normal"
      >
        {selected ? (
          <MinecraftItemIcon
            itemKey={selected}
            textureHash={item?.textureHash}
            modelHash={item?.modelHash}
            fallbackItemKey={item?.material}
            className="size-7"
          />
        ) : (
          <Plus className="size-4" />
        )}
        <span className="truncate">{item?.label ?? selected ?? t("chooseItem")}</span>
      </Button>
    </ItemPicker>
  );
}

function ItemListField({
  field,
  value,
  onChange,
  disabled,
  catalogue,
}: {
  field: FieldModel;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  catalogue: Pickable[];
}) {
  const t = useTranslations("SchemaForm");
  const selected = itemListValue(value);
  return (
    <div className="space-y-2">
      {selected.map((key) => {
        const item = catalogue.find((candidate) => candidate.key === key);
        return (
          <div key={key} className="bg-surface-raised flex h-11 items-center gap-3 rounded-[28px] border-0 px-3">
            <MinecraftItemIcon
              itemKey={key}
              textureHash={item?.textureHash}
              modelHash={item?.modelHash}
              fallbackItemKey={item?.material}
              className="size-7"
            />
            <span className="min-w-0 flex-1 truncate text-sm">{item?.label ?? key}</span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              disabled={disabled}
              aria-label={t("removeItem", { name: item?.label ?? key })}
              onClick={() => onChange(removeItemListValue(selected, key))}
            >
              <X className="size-4" />
            </Button>
          </div>
        );
      })}
      <ItemPicker
        title={field.title}
        catalogue={catalogue.filter((item) => !selected.includes(item.key))}
        value={null}
        onPick={(key) => key && onChange(addItemListValue(selected, key))}
      >
        <Button
          type="button"
          variant="secondary"
          disabled={disabled}
          className="h-11 w-full justify-start gap-2 rounded-[28px] border-0"
        >
          <Plus className="size-4" />
          {t("addItem")}
        </Button>
      </ItemPicker>
    </div>
  );
}

function MinecraftTimeField({
  id,
  value,
  onChange,
  disabled,
  nullable,
}: {
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  nullable: boolean;
}) {
  const ticks = typeof value === "number" ? value : nullable ? 1000 : 0;
  const totalMinutes = Math.round(((((ticks % 24000) + 24000) % 24000) * 1440) / 24000 + 360) % 1440;
  const display = `${String(Math.floor(totalMinutes / 60)).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;
  return (
    <Input
      id={id}
      type="time"
      value={display}
      disabled={disabled}
      onChange={(event) => {
        if (!event.target.value) return onChange(nullable ? null : 0);
        const [hours = 0, minutes = 0] = event.target.value.split(":").map(Number);
        const minecraftMinutes = (hours * 60 + minutes - 360 + 1440) % 1440;
        onChange(Math.round((minecraftMinutes * 24000) / 1440));
      }}
    />
  );
}

function useFieldTitle(field: FieldModel): string {
  const t = useTranslations("SchemaForm");
  const catalogKey = `fieldLabels.${field.key.toLowerCase()}`;
  return knownFieldLabel(field.key) === field.title && t.has(catalogKey as never)
    ? t(catalogKey as never)
    : field.title;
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
function JsonField({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string;
  value: unknown;
  onChange: (v: unknown) => void;
  disabled?: boolean;
}) {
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

export { buildInitialValue, cleanBody } from "./model";
export type { FormPresentation } from "./model";
