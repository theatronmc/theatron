"use client";

import type { ExtensionSchemaNode } from "@apeyron-engineering/shared-types/extensions";
import { useTranslations } from "next-intl";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SettingSelect } from "./setting-select";

const UNSET = "unset";

export function ScalarSetting({
  schema,
  enumLabels,
  value,
  id,
  helpId,
  disabled,
  required,
  onChange,
}: Readonly<{
  schema: ExtensionSchemaNode;
  enumLabels?: ReadonlyMap<string, string>;
  value: unknown;
  id: string;
  helpId?: string;
  disabled: boolean;
  required: boolean;
  onChange: (value: unknown) => void;
}>) {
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
        value={typeof value === "string" || typeof value === "number" ? value : ""}
        onChange={(event) => {
          const text = event.target.value;
          const integer = /^-?(0|[1-9]\d*)$/.test(text) && Number.isSafeInteger(Number(text));
          onChange(schema.kind === "integer" && integer ? Number(text) : text);
        }}
      />
    );
  if (schema.kind === "boolean")
    return (
      <SegmentedControl
        aria-labelledby={`${id}-label`}
        aria-describedby={helpId}
        size="sm"
        value={typeof value === "boolean" ? String(value) : UNSET}
        options={[
          ...(required ? [] : [{ value: UNSET, label: t("unset"), disabled }]),
          { value: "true", label: t("yes"), disabled },
          { value: "false", label: t("no"), disabled },
        ]}
        onValueChange={(next) => onChange(next === UNSET ? undefined : next === "true")}
      />
    );
  if (schema.kind === "enum")
    return (
      <SettingSelect
        id={id}
        helpId={helpId}
        disabled={disabled}
        value={typeof value === "string" ? value : null}
        placeholder={t("choose")}
        clearLabel={t("choose")}
        options={schema.values.map((option) => ({ value: option, label: enumLabels?.get(option) ?? option }))}
        onChange={onChange}
      />
    );
  return null;
}
