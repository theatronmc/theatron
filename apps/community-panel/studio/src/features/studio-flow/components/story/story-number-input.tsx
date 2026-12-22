"use client";

import { useTranslations } from "next-intl";
import { STORY_DECIMAL_PATTERN } from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";

type NumericStoryType = "integer" | "decimal";

export function storyNumberDraft(type: NumericStoryType, text: string): number | string {
  const isFinishedInteger = type === "integer" && /^-?(?:0|[1-9]\d*)$/.test(text);
  const value = isFinishedInteger ? Number(text) : Number.NaN;
  return Number.isSafeInteger(value) ? value : text;
}

export function StoryNumberInput({
  type,
  value,
  onChange,
}: Readonly<{
  type: NumericStoryType;
  value: unknown;
  onChange: (value: number | string) => void;
}>) {
  const t = useTranslations("StoryNumberInput");
  const text = typeof value === "number" || typeof value === "string" ? String(value) : "";
  const valid =
    type === "decimal"
      ? typeof value === "string" && STORY_DECIMAL_PATTERN.test(value)
      : typeof value === "number" && Number.isSafeInteger(value);
  return (
    <Input
      aria-label={t("value")}
      aria-invalid={!valid}
      type="text"
      inputMode={type === "decimal" ? "decimal" : "numeric"}
      value={text}
      onChange={(event) => onChange(storyNumberDraft(type, event.target.value))}
    />
  );
}
