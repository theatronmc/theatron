"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Check, ChevronLeft, Pencil } from "lucide-react";
import {
  isFlowValueRef,
  type StoryScalar,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { StoryNumberInput } from "./story-number-input";

import { ConditionResourcePicker } from "./story-condition-builder";
import {
  FlowValueField,
  type FlowEventValue,
} from "@/features/studio-flow/components/flow/flow-value-field";
import {
  initialStoryValue,
  type StoryAuthoringResource,
  type StoryResourceCreationRequest,
} from "./story-authoring-model";

export function StoryVariableMutationEditor({
  config,
  resources,
  eventValues = [],
  onChange,
  onCreateResource,
}: {
  config: Record<string, unknown>;
  resources: StoryAuthoringResource[];
  eventValues?: FlowEventValue[];
  onChange: (config: Record<string, unknown>) => void;
  onCreateResource?: (request: StoryResourceCreationRequest) => void;
}) {
  const t = useTranslations("StoryVariableMutation");
  const [choosingResource, setChoosingResource] = useState(false);
  const variables = resources.filter(
    (resource) => resource.kind === "variable",
  );
  const selected = variables.find(
    (resource) => resource.key === config.variableKey,
  );

  const chooseResource = (resource: StoryAuthoringResource) =>
    onChange({
      variableKey: resource.key,
      operation: "set",
      value: resource.enumValues?.[0] ?? initialStoryValue(resource.type),
    });

  if (!selected || choosingResource)
    return (
      <ResourceChoice
        resources={variables}
        label={t("whichState")}
        changing={!!selected}
        onCancel={() => setChoosingResource(false)}
        onSelect={(resource) => {
          chooseResource(resource);
          setChoosingResource(false);
        }}
        onCreate={
          onCreateResource
            ? () =>
                onCreateResource({
                  allowExternal: false,
                  allowedTypes: ["boolean", "integer", "decimal", "enum"],
                  allowedScopes: ["player", "server"],
                  useResource: chooseResource,
                })
            : undefined
        }
      />
    );

  const operation = config.operation === "add" ? "add" : "set";
  const value = isFlowValueRef(config.value)
    ? config.value
    : mutationValue(config.value, selected);
  const numeric = selected.type === "integer" || selected.type === "decimal";

  return (
    <div className="space-y-5">
      <SelectedStateCard
        resource={selected}
        onChange={() => setChoosingResource(true)}
      />

      <section className="space-y-3" aria-labelledby="mutation-value-label">
        <div>
          <h3 id="mutation-value-label" className="text-sm font-semibold">
            {t("valueToSave")}
          </h3>
        </div>
        {numeric ? (
          <div className="space-y-3">
            <fieldset className="space-y-2">
              <legend className="text-xs font-medium text-muted-foreground">
                {t("operation")}
              </legend>
              <div className="bg-surface-raised grid grid-cols-2 rounded-full p-1">
                {(["set", "add"] as const).map((next) => (
                  <button
                    key={next}
                    type="button"
                    aria-pressed={operation === next}
                    className={`min-h-10 rounded-full px-3 text-sm font-medium transition-colors ${operation === next ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
                    onClick={() => onChange({ ...config, operation: next })}
                  >
                    {next === "set" ? t("set") : t("add")}
                  </button>
                ))}
              </div>
            </fieldset>
            <label className="block space-y-2">
              <span className="text-xs font-medium text-muted-foreground">
                {t("value")}
              </span>
              <StoryNumberInput
                type={selected.type as "integer" | "decimal"}
                value={value}
                onChange={(value) => onChange({ ...config, operation, value })}
              />
            </label>
          </div>
        ) : (
          <FlowValueField
            label={t("value")}
            value={value}
            expected={selected.type === "boolean" ? "boolean" : "string"}
            eventValues={eventValues}
            onChange={(next) =>
              onChange({ ...config, operation: "set", value: next })
            }
          >
            {(next, update) => (
              <ChoiceRows
                type={selected.type as "boolean" | "enum"}
                value={next as StoryScalar}
                options={
                  selected.type === "boolean"
                    ? [false, true]
                    : (selected.enumValues ?? [])
                }
                onChange={update}
              />
            )}
          </FlowValueField>
        )}
      </section>
    </div>
  );
}

function SelectedStateCard({
  resource,
  onChange,
}: {
  resource: StoryAuthoringResource;
  onChange: () => void;
}) {
  const t = useTranslations("StoryVariableMutation");
  const conditions = useTranslations("StoryConditions");
  return (
    <section className="space-y-2" aria-label={t("selectedState")}>
      <p className="text-muted-foreground text-[11px] font-semibold tracking-[0.12em] uppercase">
        {t("selectedState")}
      </p>
      <div className="bg-surface-raised/70 flex items-center gap-3 rounded-sm p-3">
        <span className="bg-primary/12 text-primary grid size-9 shrink-0 place-items-center rounded-xs">
          <Check className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-sm">{resource.label}</strong>
          <span className="text-muted-foreground mt-0.5 block text-xs">
            {conditions(`types.${resource.type}`)} · {conditions(`scopes.${resource.scope}`)}
          </span>
        </span>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="text-primary gap-1.5"
          aria-label={t("changeStateAria")}
          onClick={onChange}
        >
          <Pencil className="size-3.5" /> {t("change")}
        </Button>
      </div>
    </section>
  );
}

function ChoiceRows({
  type,
  value,
  options,
  onChange,
}: {
  type: "boolean" | "enum";
  value: StoryScalar;
  options: StoryScalar[];
  onChange: (value: StoryScalar) => void;
}) {
  const t = useTranslations("StoryVariableMutation");
  return (
    <div className="space-y-2">
      {options.map((option) => {
        const selected = option === value;
        const label = typeof option === "boolean" ? (option ? t("yes") : t("no")) : String(option);
        return (
          <button
            key={String(option)}
            type="button"
            aria-label={label}
            aria-pressed={selected}
            className={`flex min-h-14 w-full items-center gap-3 rounded-2xl border px-4 text-left transition-colors focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:outline-none ${selected ? "border-primary/45 bg-primary/10" : "border-border bg-surface-raised/50 hover:bg-surface-raised"}`}
            onClick={() => onChange(option)}
          >
            <span
              className={`grid size-5 shrink-0 place-items-center rounded-full border ${selected ? "border-primary bg-primary text-primary-foreground" : "border-border-strong"}`}
            >
              {selected ? <Check className="size-3" /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <strong className="block text-sm">{label}</strong>
              {type === "boolean" ? (
                <span className="text-muted-foreground mt-0.5 block text-xs">
                  {option ? t("stateOn") : t("stateOff")}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function ResourceChoice({
  resources,
  label,
  changing,
  onSelect,
  onCreate,
  onCancel,
}: {
  resources: StoryAuthoringResource[];
  label: string;
  changing: boolean;
  onSelect: (resource: StoryAuthoringResource) => void;
  onCreate?: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("StoryVariableMutation");
  return (
    <div className="space-y-3">
      {changing ? (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
          onClick={onCancel}
        >
          <ChevronLeft className="size-4" /> {t("backToSelected")}
        </button>
      ) : null}
      <ConditionResourcePicker
        compact
        resources={resources}
        label={label}
        onSelect={onSelect}
        onCreate={onCreate}
      />
    </div>
  );
}

function mutationValue(
  value: unknown,
  resource: StoryAuthoringResource,
): StoryScalar {
  if (
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string"
  )
    return value;
  return resource.enumValues?.[0] ?? initialStoryValue(resource.type);
}
