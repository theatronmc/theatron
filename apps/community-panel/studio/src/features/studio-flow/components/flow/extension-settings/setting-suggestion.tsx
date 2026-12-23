"use client";

import { useTranslations } from "next-intl";
import type { ExtensionEntry, ExtensionSchemaNode } from "@apeyron-engineering/shared-types/extensions";
import { Button } from "@/components/ui/button";
import type { SettingsT } from "./list-setting";

function suggestionPreview(
  schema: ExtensionSchemaNode,
  suggested: unknown,
  presentation: ExtensionEntry["presentation"],
  t: SettingsT,
): string | undefined {
  if (typeof suggested === "boolean") return t(suggested ? "yes" : "no");
  const enumLabel =
    schema.kind === "enum"
      ? presentation.enumValues?.find((row) => row.schema === schema.id && row.value === suggested)?.label
      : undefined;
  if (enumLabel !== undefined) return enumLabel;
  return typeof suggested === "number" || typeof suggested === "string" ? String(suggested) : undefined;
}

export function SettingSuggestion({
  schema,
  suggested,
  label,
  presentation,
  disabled,
  onApply,
}: Readonly<{
  schema: ExtensionSchemaNode;
  suggested: unknown;
  label: string;
  presentation: ExtensionEntry["presentation"];
  disabled: boolean;
  onApply: (value: unknown) => void;
}>) {
  const t = useTranslations("ExtGraphSettings");
  if (suggested === undefined || suggested === null) return null;
  const preview = suggestionPreview(schema, suggested, presentation, t);
  let text: string;
  if (preview === undefined) text = t("applyFieldDefault", { label });
  else if (preview === "") text = t("insertEmptyText");
  else text = t("insertSuggestion", { value: preview });
  return (
    <div className="pt-2">
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="h-auto min-h-8 max-w-full whitespace-pre-wrap text-left [overflow-wrap:anywhere]"
        disabled={disabled}
        onClick={() => onApply(structuredClone(suggested))}
      >
        {text}
      </Button>
    </div>
  );
}
