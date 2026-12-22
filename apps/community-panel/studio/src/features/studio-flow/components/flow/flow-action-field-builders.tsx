import type { ReactNode } from "react";
import { isFlowValueRef } from "@apeyron-engineering/shared-types";
import { FlowNumberField, FlowResourceSelect } from "./flow-inspector-controls";
import type { FlowPlayerAvailability } from "./flow-inspector-presentation";
import { FlowValueField, type FlowEventValue, type FlowStoryValue } from "./flow-value-field";

export type FlowActionStoryResource = {
  kind: string;
  key: string;
  label: string;
  scope?: string;
  body?: Record<string, unknown>;
};

export interface FlowActionBuilders {
  set(key: string, value: unknown): void;
  field(key: string, children: (value: unknown, onChange: (value: unknown) => void) => ReactNode): ReactNode;
  number(
    key: string,
    label: string,
    min: number,
    max: number,
    step?: number,
    scale?: number,
    offset?: number,
  ): ReactNode;
  registry(key: string, label: string, options: readonly { value: string; label: string }[]): ReactNode;
}

export interface FlowActionSectionProps {
  nodeType: string;
  config: Record<string, unknown>;
  builders: FlowActionBuilders;
  onChange: (config: Record<string, unknown>) => void;
}

function storyValueType(type: unknown): FlowStoryValue["valueType"] {
  if (type === "boolean") return "boolean";
  if (type === "integer") return "integer";
  if (type === "decimal") return "number";
  return "string";
}

export function flowStoryValues(storyResources: readonly FlowActionStoryResource[]): FlowStoryValue[] {
  return storyResources
    .filter((resource) => resource.kind === "variable")
    .map((resource) => ({
      key: resource.key,
      label: resource.label,
      valueType: storyValueType(resource.body?.type),
      scope: resource.scope ?? String(resource.body?.scope ?? ""),
      example: resource.body?.initialValue === undefined ? undefined : String(resource.body.initialValue),
    }));
}

export function createFlowActionBuilders({
  config,
  onChange,
  eventValues,
  storyValues,
  playerAvailability,
}: {
  config: Record<string, unknown>;
  onChange: (config: Record<string, unknown>) => void;
  eventValues: FlowEventValue[];
  storyValues: FlowStoryValue[];
  playerAvailability: FlowPlayerAvailability;
}): FlowActionBuilders {
  const set = (key: string, value: unknown) => onChange({ ...config, [key]: value });
  const field: FlowActionBuilders["field"] = (key, children) => children(config[key], (value) => set(key, value));
  return {
    set,
    field,
    number(key, label, min, max, step = 1, scale = 1, offset = 0) {
      const value = config[key];
      const dynamic = isFlowValueRef(value) && value.kind !== "literal";
      const expected =
        step < 1 || ["amount", "count", "durationSeconds", "amplifier"].includes(key) === false
          ? ("number" as const)
          : ("integer" as const);
      return (
        <div key={key}>
          <FlowValueField
            label={label}
            value={value}
            expected={expected}
            eventValues={eventValues}
            storyValues={storyValues}
            playerAvailability={playerAvailability}
            onChange={(next) => set(key, next)}
          >
            {(current, update) => (
              <FlowNumberField
                label={label}
                value={typeof current === "number" ? (current + offset) / scale : undefined}
                min={min}
                max={max}
                step={step}
                allowEmpty={dynamic}
                onChange={(next) => update(next === undefined ? undefined : next * scale - offset)}
              />
            )}
          </FlowValueField>
        </div>
      );
    },
    registry: (key, label, options) =>
      field(key, (value, update) => (
        <FlowResourceSelect
          label={label}
          value={typeof value === "string" ? value : ""}
          options={[...options]}
          onChange={update}
        />
      )),
  };
}
