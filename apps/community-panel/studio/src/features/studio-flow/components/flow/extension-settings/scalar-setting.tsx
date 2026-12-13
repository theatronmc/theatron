"use client";

import type { ExtensionSchemaNode } from "@apeyron-engineering/shared-types/extensions";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { SettingSelect } from "./setting-select";

/** Scalars stay canonical: decimals are strings and invalid integer text is never rounded. */
export function ScalarSetting({
  schema,
  enumLabels,
  value,
  id,
  helpId,
  disabled,
  onChange,
}: {
  schema: ExtensionSchemaNode;
  enumLabels?: ReadonlyMap<string, string>;
  value: unknown;
  id: string;
  helpId?: string;
  disabled: boolean;
  onChange: (value: unknown) => void;
}) {
  const t = useTranslations("ExtGraphSettings");
  if (schema.kind === "string")
    return (
      <Input
        id={id}
        aria-describedby={helpId}
        disabled={disabled}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  if (schema.kind === "integer" || schema.kind === "decimal")
    return (
      <Input
        id={id}
        aria-describedby={helpId}
        disabled={disabled}
        inputMode={schema.kind === "integer" ? "numeric" : "decimal"}
        value={
          typeof value === "string" || typeof value === "number" ? value : ""
        }
        onChange={(event) => {
          const text = event.target.value;
          const integer =
            /^-?(0|[1-9][0-9]*)$/.test(text) &&
            Number.isSafeInteger(Number(text));
          onChange(schema.kind === "integer" && integer ? Number(text) : text);
        }}
      />
    );
  if (schema.kind === "boolean") {
    return (
      <SettingSelect
        id={id}
        helpId={helpId}
        disabled={disabled}
        value={typeof value === "boolean" ? String(value) : null}
        placeholder={t("choose")}
        clearLabel={t("choose")}
        options={[
          { value: "true", label: t("yes") },
          { value: "false", label: t("no") },
        ]}
        onChange={(next) => onChange(next === null ? null : next === "true")}
      />
    );
  }
  if (schema.kind === "enum") {
    const saved = typeof value === "string" ? value : null;
    const available = saved === null || schema.values.includes(saved);
    return (
      <SettingSelect
        id={id}
        helpId={helpId}
        disabled={disabled}
        value={available ? saved : null}
        placeholder={available ? t("choose") : t("savedValueUnavailable")}
        clearLabel={t("choose")}
        options={schema.values.map((option) => ({ value: option, label: enumLabels?.get(option) ?? option }))}
        onChange={onChange}
      />
    );
  }
  return null;
}
