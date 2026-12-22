"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Check, CheckCircle2, CircleDotDashed, Pencil, Trash2 } from "lucide-react";
import type { StoryCondition } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { StoryNumberInput } from "@/features/studio-flow/components/story/story-number-input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  ConditionResourcePicker,
  StoryConditionBuilder,
} from "@/features/studio-flow/components/story/story-condition-builder";
import {
  compatibleStoryOperators,
  defaultStoryCondition,
  initialStoryValue,
  type StoryAuthoringResource,
  type StoryComparisonOperator,
  type StoryResourceCreationRequest,
} from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import { QuestInspectorShell } from "./quest-inspector-shell";
import { QuestStoryStateCreator } from "./quest-story-state-creator";

export function QuestConditionInspector({
  open = true,
  field,
  value,
  resources,
  returnFocusTo = null,
  onApply,
  onCancel,
  onExitComplete,
}: Readonly<{
  open?: boolean;
  field: "activation" | "completion";
  value?: StoryCondition;
  resources: StoryAuthoringResource[];
  returnFocusTo?: HTMLElement | null;
  onApply: (condition: StoryCondition | undefined, pending: PendingStoryResource[]) => void;
  onCancel: () => void;
  onExitComplete?: () => void;
}>) {
  const t = useTranslations("QuestConditions");
  const [draft, setDraft] = useState<StoryCondition | undefined>(() => structuredClone(value));
  const [creationRequest, setCreationRequest] = useState<StoryResourceCreationRequest | null>(null);
  const [creationDraft, setCreationDraft] = useState<PendingStoryResource | null>(null);
  const variables = useMemo(() => resources.filter((resource) => resource.kind === "variable"), [resources]);
  const dirty = JSON.stringify(value) !== JSON.stringify(draft);
  const start = field === "activation";
  const availableResources = [...variables, ...(creationDraft ? [creationDraft] : [])];
  const draftReferencesExist = !draft || conditionReferencesExist(draft, availableResources);

  const apply = () => {
    if (!draft || (creationRequest && !creationDraft)) return;
    onApply(draft, creationDraft ? [creationDraft] : []);
  };

  return (
    <QuestInspectorShell
      open={open}
      title={start ? t("entryTitle") : t("exitTitle")}
      description={start ? t("entryDescription") : t("exitDescription")}
      icon={start ? CircleDotDashed : CheckCircle2}
      dirty={dirty}
      applyLabel={value ? t("saveCondition") : t("addCondition")}
      applyDisabled={!draft || !draftReferencesExist || (creationRequest !== null && !creationDraft)}
      returnFocusTo={returnFocusTo}
      onApply={apply}
      onCancel={onCancel}
      onExitComplete={onExitComplete}
    >
      {creationRequest ? (
        <div className="space-y-4">
          <QuestStoryStateCreator
            existing={variables}
            request={{ ...creationRequest, allowExternal: false }}
            title={t("createStateTitle")}
            description={t("createStateDescription")}
            onDraftChange={(resource) => {
              setCreationDraft(resource);
              if (resource) creationRequest.useResource(resource);
            }}
          />
        </div>
      ) : (
        <GuidedQuestCondition
          value={draft}
          resources={variables}
          onCreateResource={(request) => {
            setCreationDraft(null);
            setCreationRequest(request);
          }}
          onChange={setDraft}
        />
      )}
    </QuestInspectorShell>
  );
}

type GuidedComparison = Extract<StoryCondition, { left: unknown }>;
type CreateFor = (use: (condition: StoryCondition) => void) => (() => void) | undefined;

function isGuidedComparison(condition: StoryCondition): condition is GuidedComparison {
  if (!("left" in condition)) return false;
  return (
    (condition.left.kind === "variable" || condition.left.kind === "external") && condition.right.kind === "literal"
  );
}

/** A flat all/any of guided comparisons keeps the guided design instead of the raw builder. */
function guidedGroup(condition: StoryCondition): { op: "and" | "or"; items: GuidedComparison[] } | undefined {
  if (condition.op !== "and" && condition.op !== "or") return undefined;
  if (condition.conditions.length < 2 || !condition.conditions.every(isGuidedComparison)) return undefined;
  return { op: condition.op, items: condition.conditions };
}

function comparisonKey(comparison: GuidedComparison): string {
  if (comparison.left.kind === "variable") return comparison.left.variableKey;
  return comparison.left.kind === "external" ? comparison.left.externalKey : "";
}

export function GuidedQuestCondition({
  value,
  resources,
  onCreateResource,
  onChange,
  complexTitle: complexTitleProp,
  complexDescription: complexDescriptionProp,
  allowExternal = false,
}: Readonly<{
  value?: StoryCondition;
  resources: StoryAuthoringResource[];
  onCreateResource?: (request: StoryResourceCreationRequest) => void;
  onChange: (value: StoryCondition | undefined) => void;
  complexTitle?: string;
  complexDescription?: string;
  allowExternal?: boolean;
}>) {
  const t = useTranslations("QuestConditions");
  const types = useTranslations("StoryConditions");
  const complexTitle = complexTitleProp ?? t("complexTitle");
  const complexDescription = complexDescriptionProp ?? t("complexDescription");
  resources = resources.filter((resource) => allowExternal || resource.kind === "variable");
  const group = value ? guidedGroup(value) : undefined;
  const comparison = value && isGuidedComparison(value) ? value : undefined;
  const selectedKey = comparison ? comparisonKey(comparison) : undefined;
  const selected = resources.find((resource) => resource.key === selectedKey);
  const pickable = resources.filter(
    (resource) => resource.type === "boolean" || resource.type === "integer" || resource.type === "decimal",
  );
  const simpleResources = resources.filter((resource) => resource.key === selectedKey || pickable.includes(resource));
  const createFor: CreateFor = (use) =>
    onCreateResource
      ? () =>
          onCreateResource({
            allowExternal: false,
            allowedTypes: ["boolean", "integer", "decimal"],
            allowedScopes: ["player", "server"],
            useResource: (resource) => use(conditionForCreatedStoryResource(resource)),
          })
      : undefined;

  if (group)
    return (
      <GuidedConditionGroup
        op={group.op}
        items={group.items}
        resources={resources}
        pickable={pickable}
        createFor={createFor}
        onChange={onChange}
      />
    );

  if (!!value && !comparison)
    return (
      <div className="space-y-3">
        <div>
          <p className="text-sm font-semibold">{complexTitle}</p>
          <p className="text-muted-foreground mt-1 text-xs leading-5">{complexDescription}</p>
        </div>
        <StoryConditionBuilder
          label={complexTitle}
          value={value}
          resources={resources}
          allowExternal={allowExternal}
          onChange={onChange}
        />
      </div>
    );

  return (
    <div className="space-y-4">
      <section className="space-y-3" aria-labelledby="condition-step-resource">
        <div className="flex items-center gap-3">
          <span
            data-condition-step-badge
            aria-hidden="true"
            className="bg-primary text-primary-foreground grid size-7 place-items-center rounded-full text-xs font-semibold"
          >
            1
          </span>
          <h3 id="condition-step-resource" className="text-sm font-semibold">
            {t("stepChoose")}
          </h3>
        </div>
        {selected ? (
          <div className="bg-surface-raised/70 flex items-center gap-3 rounded-sm p-3">
            <span className="bg-primary/12 text-primary grid size-9 place-items-center rounded-xs">
              <Check className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <strong className="block text-sm leading-5 break-words">{selected.label}</strong>
              <span className="text-muted-foreground text-xs">{types(`types.${selected.type}`)}</span>
            </span>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={t("changeState")}
              onClick={() => onChange(undefined)}
            >
              <Pencil className="size-4" />
            </Button>
          </div>
        ) : (
          <ConditionResourcePicker
            compact
            resources={simpleResources}
            label={t("whatMustBeTrue")}
            onSelect={(resource) => onChange(defaultStoryCondition(resource.key, resource.type, resource.kind))}
            onCreate={createFor(onChange)}
          />
        )}
      </section>

      {comparison && selected ? (
        <section className="space-y-3" aria-labelledby="condition-step-value">
          <div className="flex items-center gap-3">
            <span
              data-condition-step-badge
              aria-hidden="true"
              className="border-border-strong text-muted-foreground grid size-7 place-items-center rounded-full border text-xs font-semibold"
            >
              2
            </span>
            <h3 id="condition-step-value" className="text-sm font-semibold">
              {t("stepValue")}
            </h3>
          </div>
          <ConditionValueEditor comparison={comparison} resource={selected} onChange={onChange} />
        </section>
      ) : null}

      {comparison && selected ? (
        <section className="border-border space-y-2 border-t pt-4">
          <ConditionResourcePicker
            compact
            resources={pickable}
            label={t("addAnother")}
            onSelect={(resource) =>
              onChange({
                op: "and",
                conditions: [comparison, defaultStoryCondition(resource.key, resource.type, resource.kind)],
              })
            }
            onCreate={createFor((next) => onChange({ op: "and", conditions: [comparison, next] }))}
          />
        </section>
      ) : null}
    </div>
  );
}

function GuidedConditionGroup({
  op,
  items,
  resources,
  pickable,
  createFor,
  onChange,
}: Readonly<{
  op: "and" | "or";
  items: GuidedComparison[];
  resources: StoryAuthoringResource[];
  pickable: StoryAuthoringResource[];
  createFor: CreateFor;
  onChange: (value: StoryCondition | undefined) => void;
}>) {
  const t = useTranslations("QuestConditions");
  const replace = (index: number, next: StoryCondition) =>
    onChange({ op, conditions: items.map((item, itemIndex) => (itemIndex === index ? next : item)) });
  const remove = (index: number) => {
    const rest = items.filter((_, itemIndex) => itemIndex !== index);
    onChange(rest.length === 1 ? rest[0] : { op, conditions: rest });
  };
  const append = (next: StoryCondition) => onChange({ op, conditions: [...items, next] });

  return (
    <div className="space-y-4">
      <section className="space-y-3" aria-labelledby="condition-group-mode">
        <h3 id="condition-group-mode" className="text-sm font-semibold">
          {t("whenTrue")}
        </h3>
        <div
          role="group"
          aria-label={t("combinationAria")}
          className="bg-surface-raised grid grid-cols-2 rounded-full p-1"
        >
          {(["and", "or"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={op === mode}
              className={`h-10 rounded-full text-sm font-medium transition-colors ${op === mode ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
              onClick={() => onChange({ op: mode, conditions: items })}
            >
              {mode === "and" ? t("allTrue") : t("atLeastOne")}
            </button>
          ))}
        </div>
      </section>

      <ol className="space-y-2" aria-label={t("conditionsAria")}>
        {items.map((item, index) => (
          <li key={`${index}:${comparisonKey(item)}`} className="space-y-2">
            {index > 0 ? (
              <div aria-hidden="true" className="flex items-center gap-2">
                <span className="bg-border h-px flex-1" />
                <span className="text-muted-foreground text-[11px] font-semibold tracking-wide uppercase">
                  {op === "and" ? t("and") : t("or")}
                </span>
                <span className="bg-border h-px flex-1" />
              </div>
            ) : null}
            <GuidedConditionCard
              index={index}
              comparison={item}
              resources={resources}
              pickable={pickable}
              createFor={createFor}
              onChange={(next) => replace(index, next)}
              onRemove={() => remove(index)}
            />
          </li>
        ))}
      </ol>

      <section className="border-border space-y-2 border-t pt-4">
        <ConditionResourcePicker
          compact
          resources={pickable}
          label={t("addAnother")}
          onSelect={(resource) => append(defaultStoryCondition(resource.key, resource.type, resource.kind))}
          onCreate={createFor(append)}
        />
      </section>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="text-muted-foreground"
        onClick={() => onChange(undefined)}
      >
        {t("removeAll")}
      </Button>
    </div>
  );
}

function GuidedConditionCard({
  index,
  comparison,
  resources,
  pickable,
  createFor,
  onChange,
  onRemove,
}: Readonly<{
  index: number;
  comparison: GuidedComparison;
  resources: StoryAuthoringResource[];
  pickable: StoryAuthoringResource[];
  createFor: CreateFor;
  onChange: (condition: StoryCondition) => void;
  onRemove: () => void;
}>) {
  const t = useTranslations("QuestConditions");
  const types = useTranslations("StoryConditions");
  const [changing, setChanging] = useState(false);
  const key = comparisonKey(comparison);
  const resource = resources.find((candidate) => candidate.key === key);
  const position = index + 1;

  if (changing)
    return (
      <div className="bg-surface-raised/70 space-y-2 rounded-sm p-3">
        <ConditionResourcePicker
          compact
          resources={pickable}
          label={t("chooseForCondition", { position: String(position) })}
          onSelect={(next) => {
            setChanging(false);
            onChange(defaultStoryCondition(next.key, next.type, next.kind));
          }}
          onCreate={createFor((next) => {
            setChanging(false);
            onChange(next);
          })}
        />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          onClick={() => setChanging(false)}
        >
          {t("cancel")}
        </Button>
      </div>
    );

  return (
    <div className="bg-surface-raised/70 space-y-3 rounded-sm p-3">
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="bg-primary/12 text-primary grid size-9 shrink-0 place-items-center rounded-xs text-xs font-semibold"
        >
          {position}
        </span>
        <span className="min-w-0 flex-1 pt-0.5">
          <strong className="block text-sm leading-5 break-words">{resource?.label ?? key}</strong>
          <span className="text-muted-foreground text-xs">
            {resource ? types(`types.${resource.type}`) : t("stateNotFound")}
          </span>
        </span>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("changeConditionState", { position: String(position) })}
          onClick={() => setChanging(true)}
        >
          <Pencil className="size-4" />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("removeCondition", { position: String(position) })}
          onClick={onRemove}
        >
          <Trash2 className="size-4" />
        </Button>
      </div>
      {resource ? (
        <ConditionValueEditor comparison={comparison} resource={resource} onChange={onChange} />
      ) : (
        <p className="text-destructive-text text-xs">{t("stateGone")}</p>
      )}
    </div>
  );
}

function conditionForCreatedStoryResource(resource: StoryAuthoringResource): StoryCondition {
  const condition = defaultStoryCondition(resource.key, resource.type, resource.kind);
  if (resource.type !== "boolean" || !("right" in condition)) return condition;
  return { ...condition, right: { kind: "literal", value: true } };
}

function ConditionValueEditor({
  comparison,
  resource,
  onChange,
}: Readonly<{
  comparison: Extract<StoryCondition, { left: unknown }>;
  resource: StoryAuthoringResource;
  onChange: (condition: StoryCondition) => void;
}>) {
  const t = useTranslations("QuestConditions");
  const literal = comparison.right.kind === "literal" ? comparison.right.value : initialStoryValue(resource.type);
  if (resource.type === "boolean")
    return (
      <div className="bg-surface-raised grid grid-cols-2 rounded-full p-1">
        {[false, true].map((next) => (
          <button
            key={String(next)}
            type="button"
            aria-pressed={literal === next}
            className={`h-10 rounded-full text-sm font-medium transition-colors ${literal === next ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
            onClick={() => onChange({ ...comparison, op: "eq", right: { kind: "literal", value: next } })}
          >
            {next ? t("yes") : t("no")}
          </button>
        ))}
      </div>
    );

  const operators = compatibleStoryOperators(resource.type);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Select
        value={comparison.op}
        onValueChange={(op) => onChange({ ...comparison, op: op as StoryComparisonOperator })}
      >
        <SelectTrigger className="w-full" aria-label={t("operator")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {operators.map((operator) => (
            <SelectItem key={operator} value={operator}>
              {t(`summaryOperators.${operator}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {resource.type === "enum" ? (
        <Select
          value={String(literal)}
          onValueChange={(next) => onChange({ ...comparison, right: { kind: "literal", value: next } })}
        >
          <SelectTrigger className="w-full" aria-label={t("value")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(resource.enumValues ?? []).map((item) => (
              <SelectItem key={item} value={item}>
                {item}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <StoryNumberInput
          type={resource.type}
          value={literal}
          onChange={(value) => onChange({ ...comparison, right: { kind: "literal", value } })}
        />
      )}
    </div>
  );
}

export function conditionReferencesExist(condition: StoryCondition, resources: StoryAuthoringResource[]): boolean {
  if (condition.op === "and" || condition.op === "or")
    return (
      condition.conditions.length > 0 &&
      condition.conditions.every((child) => conditionReferencesExist(child, resources))
    );
  if (condition.op === "not") return conditionReferencesExist(condition.condition, resources);
  if (!("left" in condition)) return false;
  return [condition.left, condition.right].every((operand) => {
    if (operand.kind === "literal") return true;
    const key = operand.kind === "variable" ? operand.variableKey : operand.externalKey;
    return resources.some((resource) => resource.key === key && resource.kind === operand.kind);
  });
}
