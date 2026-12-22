"use client";

import { useTranslations } from "next-intl";
import type { PageTrigger } from "@apeyron-engineering/shared-types";
import { FlowNumberField } from "./flow-inspector-controls";
import { labelSlug } from "./flow-node-text";

export function NpcTriggerFields({
  trigger,
  config,
  onChange,
}: Readonly<{
  trigger: PageTrigger;
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
}>) {
  const t = useTranslations("FlowCanvasNpc");
  const values = { ...trigger.defaultConfig, ...config };
  return (
    <section className="space-y-4" aria-label={t("triggerSettings")}>
      {trigger.fields.map((field) => (
        <FlowNumberField
          key={field.key}
          label={
            t.has(`triggerFields.${labelSlug(field.label)}` as never)
              ? t(`triggerFields.${labelSlug(field.label)}` as never)
              : field.label
          }
          min={field.bounds.min}
          max={field.bounds.max}
          step={1}
          value={typeof values[field.key] === "number" ? (values[field.key] as number) : field.bounds.min}
          onChange={(value) => onChange({ ...values, [field.key]: Math.round(value ?? field.bounds.min) })}
        />
      ))}
    </section>
  );
}
