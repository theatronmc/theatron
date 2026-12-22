"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { isFlowValueRef, type FlowValueType } from "@apeyron-engineering/shared-types";
import { FlowSelect } from "./flow-select";

export interface FlowEventValue {
  key: string;
  label: string;
  valueType: FlowValueType;
  example?: string;
}
export interface FlowStoryValue {
  key: string;
  label: string;
  valueType: FlowValueType;
  scope?: string;
  example?: string;
}

type FlowValueT = ReturnType<typeof useTranslations<"FlowInspectorValue">>;

function valueTypeLabel(t: FlowValueT, type: FlowValueType): string {
  return t.has(`valueTypes.${type}` as never) ? t(`valueTypes.${type}` as never) : type;
}

/** Return the fallback for dynamic references so literal inputs never display them as text. */
export function FlowValueField({
  label,
  value,
  onChange,
  children,
  expected,
  eventValues = [],
  storyValues = [],
  playerAvailability = "required",
}: Readonly<{
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
  children: (value: unknown, onChange: (value: unknown) => void) => ReactNode;
  expected?: FlowValueType;
  eventValues?: FlowEventValue[];
  storyValues?: FlowStoryValue[];
  playerAvailability?: "required" | "optional" | "unavailable";
}>) {
  const t = useTranslations("FlowInspectorValue");
  const ref = isFlowValueRef(value) ? value : undefined;
  const savedReference = ref && ref.kind !== "literal";
  const semanticTypes = ["item-key", "block-key", "npc-key", "region-key", "point-key", "variable-key", "entity-type"];
  const accepts = (actual: FlowValueType, source: "context" | "event" | "story") =>
    expected === undefined ||
    expected === "any" ||
    expected === "story-value" ||
    expected === actual ||
    (expected === "string" && (actual === "string" || semanticTypes.includes(actual))) ||
    (semanticTypes.includes(expected) &&
      ((source === "story" && actual === "string") || (source !== "story" && actual === expected))) ||
    (expected === "number" && actual === "integer");
  const contexts: FlowEventValue[] = [
    { key: "player", label: t("context.player"), valueType: "player", example: "player" },
    { key: "player.name", label: t("context.playerName"), valueType: "string", example: "Alex" },
    { key: "player_uuid", label: t("context.playerId"), valueType: "string", example: "uuid" },
    { key: "player.uuid", label: t("context.playerId"), valueType: "string", example: "uuid" },
    { key: "world", label: t("context.world"), valueType: "string", example: "world" },
    { key: "x", label: t("context.x"), valueType: "number", example: "0" },
    { key: "y", label: t("context.y"), valueType: "number", example: "64" },
    { key: "z", label: t("context.z"), valueType: "number", example: "0" },
  ];
  const playerContextKeys = new Set(["player", "player.name", "player_uuid", "player.uuid"]);
  const options = [
    ...contexts
      .filter((item) => !playerContextKeys.has(item.key) || playerAvailability !== "unavailable")
      .filter((item) => accepts(item.valueType, "context"))
      .map((item) => ({
        id: `context:${item.key}`,
        label: t("option", {
          label: item.label,
          type: valueTypeLabel(t, item.valueType),
          example: item.example ?? "—",
        }),
        ref: { kind: "context" as const, key: item.key },
      })),
    ...eventValues
      .filter((item) => accepts(item.valueType, "event"))
      .map((item) => ({
        id: `event:${item.key}`,
        label: t("eventOption", {
          label: item.label,
          type: valueTypeLabel(t, item.valueType),
          example: item.example ?? "—",
        }),
        ref: { kind: "event" as const, key: item.key },
      })),
    ...storyValues
      .filter((item) => item.scope !== "player" || playerAvailability !== "unavailable")
      .filter((item) => accepts(item.valueType, "story"))
      .map((item) => ({
        id: `story-variable:${item.key}`,
        label: t("variableOption", {
          label: item.label,
          type: valueTypeLabel(t, item.valueType),
          example: item.example ?? "—",
        }),
        ref: { kind: "story-variable" as const, variableKey: item.key },
      })),
  ];
  let selected = "";
  if (ref?.kind === "context" || ref?.kind === "event") selected = `${ref.kind}:${ref.key}`;
  else if (ref?.kind === "story-variable") selected = `story-variable:${ref.variableKey}`;
  let fixedValue = value;
  if (savedReference) fixedValue = undefined;
  else if (ref?.kind === "literal") fixedValue = ref.value;
  const selectedPlayerRef = ref?.kind === "context" && playerContextKeys.has(ref.key);
  const selectedPlayerStory =
    ref?.kind === "story-variable" &&
    storyValues.some((item) => item.key === ref.variableKey && item.scope === "player");
  return (
    <div className="space-y-2">
      {children(fixedValue, onChange)}
      {options.length > 0 ? (
        <FlowSelect
          ariaLabel={t("dynamicReference", { label })}
          value={selected}
          placeholder={t("fixedValue")}
          options={options.map((option) => ({ value: option.id, label: option.label }))}
          onValueChange={(id) => {
            const option = options.find((candidate) => candidate.id === id);
            onChange(option?.ref);
          }}
        />
      ) : null}
      {playerAvailability !== "required" && (selectedPlayerRef || selectedPlayerStory) ? (
        <p role="alert" className="text-status-warning text-xs">
          {t("needsPlayer")}
        </p>
      ) : null}
      {savedReference ? <p className="text-muted-foreground text-xs">{t("savedReference", { label })}</p> : null}
    </div>
  );
}
