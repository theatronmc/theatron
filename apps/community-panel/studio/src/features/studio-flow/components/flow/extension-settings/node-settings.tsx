"use client";

import { missingSuggestions } from "@apeyron-engineering/shared-types/extensions";
import { useId, useState, type ReactElement, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { ExtensionEntry, ExtensionSchemaNode } from "@apeyron-engineering/shared-types/extensions";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldHelp, FieldLabel } from "@/components/ui/field";
import { ScalarSetting } from "./scalar-setting";
import { SettingGroup } from "./setting-group";
import { SettingSelect } from "./setting-select";
import { emptySetting, isUnsupportedSetting, settingObject, withSetting } from "./setting-values";
import { renderSettingList, type SettingsT } from "./list-setting";
import { ResourceSetting } from "./resource-setting";
import { SavedSetting } from "./saved-setting";
import { SettingSuggestion } from "./setting-suggestion";
import { useResourceNames } from "./use-resource-names";

const DISPLAY_BUDGET = 1024;

export interface FieldSource {
  replacesLiteral: boolean;
  content: ReactNode;
}

const NO_SOURCES: ReadonlyMap<string, FieldSource> = new Map();

function readOnlyReason(
  schema: ExtensionSchemaNode | undefined,
  value: unknown,
  nodes: ReadonlyMap<string, ExtensionSchemaNode>,
  resourceName: ReturnType<typeof useResourceNames>,
): "unsupportedValue" | "unsupportedTarget" | null {
  if (!schema || isUnsupportedSetting(schema, value, nodes)) return "unsupportedValue";
  if (schema.kind !== "reference") return null;
  const key = settingObject(value)?.key;
  return typeof key === "string" && resourceName(schema.target, key).unsupported ? "unsupportedTarget" : null;
}

function RemoveSettingButton({
  label,
  disabled,
  onRemove,
}: Readonly<{ label: string; disabled: boolean; onRemove: () => void }>) {
  return (
    <Button
      type="button"
      variant="destructive"
      size="icon"
      className="size-7 shrink-0 rounded-full"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onRemove}
    >
      <X className="size-4" aria-hidden="true" />
    </Button>
  );
}

function unsetDefault(schema: ExtensionSchemaNode, value: unknown): unknown {
  return value === null || value === undefined ? schema.default : undefined;
}

function choiceOptions(
  schema: Extract<ExtensionSchemaNode, { kind: "choice" }>,
  presentation: ExtensionEntry["presentation"],
  t: SettingsT,
) {
  return schema.variants.map((row, index) => ({
    value: row.key,
    label:
      presentation.variants?.find((binding) => binding.schema === schema.id && binding.variant === row.key)?.label ??
      t("option", { index: index + 1 }),
  }));
}

function isMissing(key: string, settings: Record<string, unknown>, sources: ReadonlyMap<string, FieldSource>): boolean {
  return settings[key] === undefined && !sources.get(key)?.replacesLiteral;
}

interface SettingFieldInput {
  control: ExtensionEntry["presentation"]["controls"][number];
  field: { key: string; required?: boolean };
  child: ExtensionSchemaNode;
  settings: Record<string, unknown>;
  suggestions: Record<string, unknown>;
  path: string;
  change: (value: unknown) => void;
}

interface ValueOptions {
  help?: string;
  inlineObject?: boolean;
  clearInput?: ReactNode;
  required?: boolean;
}

function boundHints(schema: ExtensionSchemaNode, t: SettingsT): string[] {
  if (schema.kind !== "integer" && schema.kind !== "decimal") return [];
  return [
    ...(schema.minimum === undefined ? [] : [t("minimum", { value: String(schema.minimum) })]),
    ...(schema.maximum === undefined ? [] : [t("maximum", { value: String(schema.maximum) })]),
  ];
}

export function NodeSettings({
  serverId,
  entry,
  value,
  disabled,
  rootSources = NO_SOURCES,
  onChange,
}: Readonly<{
  serverId: string;
  entry: Pick<ExtensionEntry, "configuration" | "presentation">;
  value: unknown;
  disabled: boolean;
  rootSources?: ReadonlyMap<string, FieldSource>;
  onChange: (value: unknown) => void;
}>) {
  const t = useTranslations("ExtGraphSettings");
  const prefix = useId();
  const resourceName = useResourceNames(serverId, entry, value);
  const [groups, setGroups] = useState<Record<string, boolean>>({});
  const [pages, setPages] = useState<Record<string, number>>({});
  const nodes = new Map(entry.configuration.nodes.map((row) => [row.id, row]));
  let remaining = DISPLAY_BUDGET;

  function readOnlySetting(
    schema: ExtensionSchemaNode | undefined,
    current: unknown,
    path: string,
  ): ReactElement | null {
    const reason = readOnlyReason(schema, current, nodes, resourceName);
    return reason ? <SavedSetting path={path} value={current} reason={t(reason)} /> : null;
  }

  function renderField({
    control,
    field,
    child,
    settings,
    suggestions,
    path,
    change,
  }: SettingFieldInput): ReactElement {
    const currentValue = settings[field.key];
    const unit = control.unit ? ` (${control.unit})` : "";
    const fieldLabel = `${control.label}${unit}${field.required ? " *" : ""}`;
    const isInput = child.kind === "string" || child.kind === "integer" || child.kind === "decimal";
    const offersUnset = child.kind === "boolean" && currentValue !== null;
    const remove =
      !field.required && !offersUnset && Object.hasOwn(settings, field.key) ? (
        <RemoveSettingButton
          label={t("removeValue", { label: control.label })}
          disabled={disabled}
          onRemove={() => {
            change(withSetting(settings, field.key, undefined));
            document.getElementById(`${prefix}-${path}`)?.focus();
          }}
        />
      ) : null;
    const suggested = Object.hasOwn(suggestions, field.key)
      ? suggestions[field.key]
      : unsetDefault(child, currentValue);
    const changeField = (next: unknown) => change(withSetting(settings, field.key, next));
    return (
      <>
        {renderValue(child, currentValue, path, fieldLabel, changeField, {
          help: control.help,
          clearInput: isInput ? remove : null,
          required: field.required,
        })}
        {!isInput && remove}
        <SettingSuggestion
          schema={child}
          suggested={suggested}
          label={control.label}
          presentation={entry.presentation}
          disabled={disabled}
          onApply={changeField}
        />
      </>
    );
  }

  function renderObject(
    schema: Extract<ExtensionSchemaNode, { kind: "object" }>,
    settings: Record<string, unknown>,
    path: string,
    change: (value: unknown) => void,
  ): ReactNode {
    const controls = entry.presentation.controls.filter((control) => control.schema === schema.id);
    const controlled = new Set(controls.map((control) => control.field));
    const sources = schema.id === entry.configuration.root ? rootSources : NO_SOURCES;
    const suggestions = missingSuggestions(schema, settings, nodes);
    const fields: ReactNode[] = [];
    for (const control of controls) {
      if (remaining <= 0) break;
      const fieldPath = `${path}.${control.field}`;
      const source = sources.get(control.field);
      if (source?.replacesLiteral) {
        fields.push(<div key={fieldPath}>{source.content}</div>);
        continue;
      }
      if (control.visibleWhen && settings[control.visibleWhen.field] !== control.visibleWhen.equals) continue;
      const field = schema.fields.find((row) => row.key === control.field);
      const child = field ? nodes.get(field.schema) : undefined;
      const readOnly = readOnlySetting(child, settings[control.field], fieldPath);
      if (readOnly || !field || !child) {
        fields.push(<div key={fieldPath}>{readOnly}</div>);
        continue;
      }
      fields.push(
        <div key={fieldPath} className="space-y-2">
          {renderField({ control, field, child, settings, suggestions, path: fieldPath, change })}
          {source?.content}
        </div>,
      );
    }
    for (const [key, source] of sources)
      if (!controlled.has(key)) fields.push(<div key={`${path}.${key}`}>{source.content}</div>);
    for (const key of Object.keys(settings)) {
      if (controlled.has(key) || sources.get(key)?.replacesLiteral) continue;
      if (remaining-- <= 0) break;
      const fieldPath = `${path}.${key}`;
      fields.push(
        <SavedSetting
          key={`saved:${fieldPath}`}
          path={fieldPath}
          value={settings[key]}
          reason={t("unsupportedValue")}
        />,
      );
    }
    const hiddenRequired = schema.fields.some(
      (field) => field.required && !controlled.has(field.key) && isMissing(field.key, settings, sources),
    );
    return (
      <div className="space-y-5">
        {fields}
        {hiddenRequired && <p role="alert">{t("hiddenRequired")}</p>}
        {schema.fields.length === 0 && fields.length === 0 && (
          <p className="text-muted-foreground text-sm">{t("noSettings")}</p>
        )}
      </div>
    );
  }

  function renderValue(
    schema: ExtensionSchemaNode | undefined,
    current: unknown,
    path: string,
    label: string,
    change: (value: unknown) => void,
    { help, inlineObject = false, clearInput = null, required = true }: ValueOptions = {},
  ): ReactElement | null {
    if (remaining-- <= 0) return null;
    const readOnly = readOnlySetting(schema, current, path);
    if (readOnly || !schema) return readOnly;
    const id = `${prefix}-${path}`;
    const helpText = [help, ...boundHints(schema, t)].filter(Boolean).join(" · ");
    const helpId = helpText ? `${id}-help` : undefined;
    const hint = helpText ? <FieldHelp id={helpId}>{helpText}</FieldHelp> : null;
    if (schema.kind === "object")
      return (
        <SettingGroup
          id={id}
          label={label}
          hint={hint}
          alwaysOpen={inlineObject}
          open={Boolean(groups[path])}
          onToggle={() => setGroups((previous) => ({ ...previous, [path]: !previous[path] }))}
        >
          {inlineObject || groups[path] ? renderObject(schema, settingObject(current) ?? {}, path, change) : null}
        </SettingGroup>
      );
    if (schema.kind === "list") {
      const itemSchema = nodes.get(schema.items);
      return renderSettingList({
        t,
        current,
        label,
        hint,
        disabled,
        maximum: schema.maxItems,
        pageIndex: pages[path] ?? 0,
        onPage: (page) => setPages((previous) => ({ ...previous, [path]: page })),
        emptyItem: () => emptySetting(itemSchema),
        change,
        renderItem: (item, index, next) =>
          renderValue(itemSchema, item, `${path}[${index}]`, t("item", { index: index + 1 }), next, {
            inlineObject: true,
          }),
      });
    }
    if (schema.kind === "choice") {
      const choice = settingObject(current);
      const variant = schema.variants.find((row) => row.key === choice?.tag);
      const binding = entry.presentation.variants?.find(
        (row) => row.schema === schema.id && row.variant === variant?.key,
      );
      return (
        <div className="space-y-3">
          <FieldLabel htmlFor={id} className="[overflow-wrap:anywhere]">
            {label}
          </FieldLabel>
          {hint}
          <SettingSelect
            id={id}
            helpId={helpId}
            disabled={disabled}
            value={variant?.key ?? null}
            placeholder={t("chooseOption")}
            options={choiceOptions(schema, entry.presentation, t)}
            onChange={(next) => {
              const selected = schema.variants.find((row) => row.key === next);
              if (selected) change({ tag: selected.key, value: emptySetting(nodes.get(selected.schema)) });
            }}
          />
          <p className="text-muted-foreground text-sm">{t("changingOption")}</p>
          {binding?.help && <p className="text-muted-foreground text-sm">{binding.help}</p>}
          {variant &&
            renderValue(
              nodes.get(variant.schema),
              choice?.value,
              `${path}.value`,
              binding?.label ?? t("optionSettings"),
              (next) => change({ ...choice, tag: variant.key, value: next }),
              { inlineObject: true },
            )}
        </div>
      );
    }
    if (schema.kind === "reference")
      return (
        <ResourceSetting
          serverId={serverId}
          kind={schema.target}
          value={current}
          label={label}
          help={help}
          disabled={disabled}
          name={resourceName}
          onChange={change}
        />
      );
    return (
      <div className="space-y-2">
        <FieldLabel
          id={`${id}-label`}
          htmlFor={schema.kind === "boolean" ? undefined : id}
          className="[overflow-wrap:anywhere]"
        >
          {label}
        </FieldLabel>
        <div className={clearInput ? "relative [&_input]:pr-12" : undefined}>
          <ScalarSetting
            schema={schema}
            enumLabels={
              new Map(
                entry.presentation.enumValues
                  ?.filter((row) => row.schema === schema.id)
                  .map((row) => [row.value, row.label]),
              )
            }
            value={current}
            id={id}
            helpId={helpId}
            disabled={disabled}
            required={required}
            onChange={change}
          />
          {clearInput && <div className="absolute right-2 top-1/2 -translate-y-1/2">{clearInput}</div>}
        </div>
        {hint}
        {inlineObject && (
          <SettingSuggestion
            schema={schema}
            suggested={unsetDefault(schema, current)}
            label={label}
            presentation={entry.presentation}
            disabled={disabled}
            onApply={change}
          />
        )}
      </div>
    );
  }

  const root = nodes.get(entry.configuration.root);
  const settings = settingObject(value);
  if (root?.kind !== "object" || !settings)
    return <SavedSetting path="settings" value={value} reason={t("notEditableEditor")} />;
  const content = renderObject(root, settings, "settings", onChange);
  return (
    <div className="space-y-5">
      {content}
      {remaining <= 0 && <p role="status">{t("budget")}</p>}
    </div>
  );
}
