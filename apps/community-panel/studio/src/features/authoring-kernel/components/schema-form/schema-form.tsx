"use client";

import { useMemo } from "react";
import { Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { ItemPicker, type Pickable } from "@/components/minecraft/item-picker";
import { MinecraftItemIcon } from "@/components/minecraft/minecraft-item-icon";
import { MultiCombobox, type ComboboxItem } from "@/components/ui/combobox";
import {
  addItemListValue,
  itemListValue,
  modelSchema,
  removeItemListValue,
  type FieldModel,
  type FormPresentation,
  type JsonSchema,
} from "./model";
import {
  BooleanControl,
  EnumControl,
  JsonField,
  NumberControl,
  NumberSelectControl,
  RangeControl,
  StringControl,
} from "./schema-form-controls";
import { useFieldTitle } from "./use-field-title";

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
}: Readonly<SchemaFormProps>) {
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

function FieldRow({
  field,
  path,
  value,
  onChange,
  issueByPath,
  disabled,
  itemCatalogue,
  roleOptions,
}: Readonly<FieldRowProps>) {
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

function FieldControl({ field, id, value, onChange, disabled, itemCatalogue, roleOptions }: Readonly<ControlProps>) {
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
  const scalar = { field, id, value, onChange, disabled };
  if (field.control === "number-select") return <NumberSelectControl {...scalar} />;
  if (field.control === "range") return <RangeControl {...scalar} />;
  switch (field.base) {
    case "boolean":
      return <BooleanControl {...scalar} />;
    case "enum":
      return <EnumControl {...scalar} />;
    case "integer":
    case "number":
      return <NumberControl {...scalar} />;
    case "json":
      return <JsonField id={id} value={value} onChange={onChange} disabled={disabled} />;
    case "string":
    default:
      return <StringControl {...scalar} />;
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
}: Readonly<{
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  roles: ComboboxItem[];
}>) {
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
}: Readonly<{
  field: FieldModel;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  catalogue: Pickable[];
}>) {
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
}: Readonly<{
  field: FieldModel;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  catalogue: Pickable[];
}>) {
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
}: Readonly<{
  id: string;
  value: unknown;
  onChange: (value: unknown) => void;
  disabled?: boolean;
  nullable: boolean;
}>) {
  const defaultTicks = nullable ? 1000 : 0;
  const ticks = typeof value === "number" ? value : defaultTicks;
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
