"use client";

import { missingSuggestions } from "@apeyron-engineering/shared-types/extensions";
import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { ExtensionEntry, ExtensionSchemaNode } from "@apeyron-engineering/shared-types/extensions";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldHelp, FieldLabel } from "@/components/ui/field";
import { ScalarSetting } from "./scalar-setting";
import { SettingSelect } from "./setting-select";
import { emptySetting, settingObject } from "./setting-values";

import { renderSettingList } from "./list-setting";
import { ResourceSetting } from "./resource-setting";
import { useResourceNames } from "./use-resource-names";
const DISPLAY_BUDGET = 1024;

export function NodeSettings({
  serverId,
  entry,
  value,
  disabled,
  onChange,
}: Readonly<{
  serverId: string;
  entry: Pick<ExtensionEntry, "configuration" | "presentation">;
  value: unknown;
  disabled: boolean;
  onChange: (value: unknown) => void;
}>) {
  const t = useTranslations("ExtGraphSettings");
  const prefix = useId();
  const resourceName = useResourceNames(serverId, entry, value);
  const [groups, setGroups] = useState<Record<string, boolean>>({});
  const [pages, setPages] = useState<Record<string, number>>({});
  const nodes = new Map(entry.configuration.nodes.map((row) => [row.id, row]));
  let remaining = DISPLAY_BUDGET;

  function renderSuggestion(
    schema: ExtensionSchemaNode,
    suggested: unknown,
    label: string,
    apply: (next: unknown) => void,
  ) {
    if (suggested === undefined || suggested === null) return null;
    let preview: string | undefined;
    if (typeof suggested === "boolean") preview = t(suggested ? "yes" : "no");
    else if (schema.kind === "enum")
      preview = entry.presentation.enumValues?.find(
        (row) => row.schema === schema.id && row.value === suggested,
      )?.label;
    if (preview === undefined && (typeof suggested === "number" || typeof suggested === "string"))
      preview = String(suggested);
    let suggestionText: string;
    if (preview === undefined) suggestionText = t("applyFieldDefault", { label });
    else if (preview === "") suggestionText = t("insertEmptyText");
    else suggestionText = t("insertSuggestion", { value: preview });
    return (
      <div className="pt-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="h-auto min-h-8 max-w-full whitespace-pre-wrap text-left [overflow-wrap:anywhere]"
          disabled={disabled}
          onClick={() => apply(structuredClone(suggested))}
        >
          {suggestionText}
        </Button>
      </div>
    );
  }

  function renderObject(
    schema: Extract<ExtensionSchemaNode, { kind: "object" }>,
    current: unknown,
    path: string,
    change: (value: unknown) => void,
  ): ReactNode {
    const settings = current === undefined || current === null ? {} : settingObject(current);
    if (!settings) return <p role="alert">{t("notEditableView")}</p>;
    const controls = entry.presentation.controls.filter((control) => control.schema === schema.id);
    const suggestions = missingSuggestions(schema, settings, nodes);
    const fields: ReactNode[] = [];
    for (const control of controls) {
      if (remaining <= 0) break;
      if (control.visibleWhen && settings[control.visibleWhen.field] !== control.visibleWhen.equals) continue;
      const field = schema.fields.find((row) => row.key === control.field);
      const child = field ? nodes.get(field.schema) : undefined;
      if (!field || !child) continue;
      const fieldPath = `${path}.${field.key}`;
      const unit = control.unit ? ` (${control.unit})` : "";
      const fieldLabel = `${control.label}${unit}${field.required ? " *" : ""}`;
      const currentValue = settings[field.key];
      const isInput = child.kind === "string" || child.kind === "integer" || child.kind === "decimal";
      const removeLabel = t("removeValue", { label: control.label });
      const remove =
        !field.required && Object.hasOwn(settings, field.key) ? (
          <Button
            type="button"
            variant="destructive"
            size="icon"
            className="size-7 shrink-0 rounded-full"
            aria-label={removeLabel}
            title={removeLabel}
            disabled={disabled}
            onClick={() => {
              const next = { ...settings };
              delete next[field.key];
              change(next);
              document.getElementById(`${prefix}-${fieldPath}`)?.focus();
            }}
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        ) : null;
      let suggested: unknown;
      if (Object.hasOwn(suggestions, field.key)) suggested = suggestions[field.key];
      else if (currentValue === null || currentValue === undefined) suggested = child.default;
      const content = (
        <div key={field.key} className="space-y-2">
          {renderValue(
            child,
            currentValue,
            fieldPath,
            fieldLabel,
            (next) => change({ ...settings, [field.key]: next }),
            control.help,
            false,
            isInput ? remove : null,
          )}
          {!isInput && remove}
          {renderSuggestion(child, suggested, control.label, (next) => change({ ...settings, [field.key]: next }))}
        </div>
      );
      fields.push(content);
    }
    return (
      <div className="space-y-5">
        {fields}
        {schema.fields.some(
          (field) =>
            field.required &&
            !controls.some((control) => control.field === field.key) &&
            settings[field.key] === undefined,
        ) && <p role="alert">{t("hiddenRequired")}</p>}
        {schema.fields.length === 0 && <p className="text-muted-foreground text-sm">{t("noSettings")}</p>}
      </div>
    );
  }

  /** @returns The editor for the value, or nothing once the render budget is spent. */
  function renderValue(
    schema: ExtensionSchemaNode,
    current: unknown,
    path: string,
    label: string,
    change: (value: unknown) => void,
    help?: string,
    inlineObject = false,
    clearInput: ReactNode = null,
  ): ReactNode {
    if (remaining-- <= 0) return null;
    const id = `${prefix}-${path}`;
    const helpId = help ? `${id}-help` : undefined;
    const hint = help ? <FieldHelp id={helpId}>{help}</FieldHelp> : null;
    if (schema.kind === "object")
      return (
        <fieldset className="border-border min-w-0 space-y-3 rounded-xs border p-3">
          <legend className="max-w-full px-1 text-sm font-medium [overflow-wrap:anywhere]">{label}</legend>
          {hint}
          {!inlineObject && (
            <Button
              className="h-auto min-h-11 max-w-full whitespace-normal text-left [overflow-wrap:anywhere]"
              variant="ghost"
              aria-expanded={!!groups[path]}
              aria-controls={`${id}-fields`}
              onClick={() =>
                setGroups((previous) => ({
                  ...previous,
                  [path]: !previous[path],
                }))
              }
            >
              {groups[path] ? t("close", { label }) : t("open", { label })}
            </Button>
          )}
          {(inlineObject || groups[path]) && (
            <div id={`${id}-fields`}>{renderObject(schema, current, path, change)}</div>
          )}
        </fieldset>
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
          itemSchema
            ? renderValue(itemSchema, item, `${path}[${index}]`, t("item", { index: index + 1 }), next, undefined, true)
            : null,
      });
    }
    if (schema.kind === "choice") {
      const choice = settingObject(current);
      const variant = schema.variants.find((row) => row.key === choice?.tag);
      const variantSchema = variant ? nodes.get(variant.schema) : undefined;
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
            placeholder={
              current !== null && current !== undefined && !variant ? t("savedOptionUnavailable") : t("chooseOption")
            }
            options={schema.variants.map((row, index) => ({
              value: row.key,
              label:
                entry.presentation.variants?.find(
                  (binding) => binding.schema === schema.id && binding.variant === row.key,
                )?.label ?? t("option", { index: index + 1 }),
            }))}
            onChange={(next) => {
              const selected = schema.variants.find((row) => row.key === next);
              if (selected) change({ tag: selected.key, value: emptySetting(nodes.get(selected.schema)) });
            }}
          />
          <p className="text-muted-foreground text-sm">{t("changingOption")}</p>
          {binding?.help && <p className="text-muted-foreground text-sm">{binding.help}</p>}
          {variant &&
            variantSchema &&
            renderValue(
              variantSchema,
              choice?.value,
              `${path}.value`,
              binding?.label ?? t("optionSettings"),
              (next) => change({ ...choice, tag: variant.key, value: next }),
              undefined,
              true,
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
        <FieldLabel htmlFor={id} className="[overflow-wrap:anywhere]">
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
            onChange={change}
          />
          {clearInput && <div className="absolute right-2 top-1/2 -translate-y-1/2">{clearInput}</div>}
        </div>
        {hint}
        {inlineObject &&
          (current === null || current === undefined) &&
          renderSuggestion(schema, schema.default, label, change)}
      </div>
    );
  }

  const root = nodes.get(entry.configuration.root);
  if (root?.kind !== "object" || !settingObject(value)) return <p role="alert">{t("notEditableEditor")}</p>;
  const content = renderObject(root, value, "settings", onChange);
  return (
    <div className="space-y-5">
      {content}
      {remaining <= 0 && <p role="status">{t("budget")}</p>}
    </div>
  );
}
