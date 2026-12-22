"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2, ChevronLeft, Flag, Info, MapPin, MessageCircle, Swords } from "lucide-react";
import type { StoryCondition } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { STORY_TEXT_CONTEXT } from "@apeyron-engineering/shared-types";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  contextualResourceIdentity,
  type StoryAuthoringResource,
  type StoryResourceCreationRequest,
} from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import {
  blankObjective,
  type ObjectiveType,
  type QuestObjective,
  type ReachLocationTarget,
} from "./quest-editor-model";
import { conditionReferencesExist, GuidedQuestCondition } from "./quest-condition-inspector";
import { QuestInspectorShell } from "./quest-inspector-shell";
import { QuestEntityPicker } from "./quest-entity-picker";
import { QuestLocationPicker, QuestPlacementPicker } from "./quest-placement-picker";
import { QuestStoryStateCreator } from "./quest-story-state-creator";

type ObjectiveConfig = {
  type: ObjectiveType;
  icon: typeof Flag;
  tone: string;
  ready: (objective: QuestObjective, resources: StoryAuthoringResource[]) => boolean;
  progress?: { field: "progressVariableKey" | "completionVariableKey"; type: "integer" | "boolean" };
};

const OBJECTIVE_CONFIG: Record<ObjectiveType, ObjectiveConfig> = {
  "reach-location": {
    type: "reach-location",
    icon: MapPin,
    tone: "bg-info/12 text-info",
    ready: (objective) => {
      const target = objective.target as ReachLocationTarget | undefined;
      return !!target && (target.kind === "region" || target.kind === "poi") && !!target.key.trim();
    },
    progress: { field: "completionVariableKey", type: "boolean" },
  },
  "interact-npc": {
    type: "interact-npc",
    icon: MessageCircle,
    tone: "bg-status-online/12 text-status-online",
    ready: (objective) => !!String(objective.npcKey ?? "").trim(),
    progress: { field: "completionVariableKey", type: "boolean" },
  },
  "kill-entity": {
    type: "kill-entity",
    icon: Swords,
    tone: "bg-status-warning/12 text-status-warning",
    ready: (objective) =>
      /^([a-z0-9_.-]+):([a-z0-9_./-]+)$/.test(String(objective.entityType ?? "")) &&
      Number.isInteger(objective.target) &&
      Number(objective.target) > 0 &&
      Number(objective.target) <= 1_000_000,
    progress: { field: "progressVariableKey", type: "integer" },
  },
  condition: {
    type: "condition",
    icon: CheckCircle2,
    tone: "bg-primary/12 text-primary",
    ready: (objective, resources) =>
      !!objective.completedWhen && conditionReferencesExist(objective.completedWhen as StoryCondition, resources),
  },
};

const CHOICES = Object.values(OBJECTIVE_CONFIG);

export function QuestObjectiveInspector({
  open = true,
  objective,
  resources,
  compositionId,
  serverId = "",
  returnFocusTo = null,
  onApply,
  onCancel,
  onRemove,
  onExitComplete,
  flowNative = false,
  applyError,
}: {
  open?: boolean;
  flowNative?: boolean;
  applyError?: string | null;
  objective: QuestObjective | null;
  resources: StoryAuthoringResource[];
  compositionId?: string;
  serverId?: string;
  returnFocusTo?: HTMLElement | null;
  onApply: (objective: QuestObjective, pending: PendingStoryResource[]) => void;
  onCancel: () => void;
  onRemove?: () => void;
  onExitComplete?: () => void;
}) {
  const t = useTranslations("QuestObjectiveInspector");
  const [draft, setDraft] = useState<QuestObjective | null>(() => objective && structuredClone(objective));
  const [choosingType, setChoosingType] = useState(() => !objective);
  const [creationRequest, setCreationRequest] = useState<StoryResourceCreationRequest | null>(null);
  const [creationDraft, setCreationDraft] = useState<PendingStoryResource | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [conditionalUnlock, setConditionalUnlock] = useState(() => !!objective?.visibleWhen);
  const [locationTargetValid, setLocationTargetValid] = useState(() => objective?.type !== "reach-location");
  const variables = useMemo(() => resources.filter((resource) => resource.kind === "variable"), [resources]);
  const dirty = draft !== null && (objective === null || JSON.stringify(objective) !== JSON.stringify(draft));
  const currentChoice = draft && CHOICES.find((choice) => choice.type === draft.type);
  const progress = currentChoice?.progress;
  const availableResources = [...variables, ...(creationDraft ? [creationDraft] : [])];
  const canApply =
    !choosingType &&
    !!draft &&
    (!creationRequest || !!creationDraft) &&
    (!conditionalUnlock || !!draft.visibleWhen) &&
    objectiveReadyForApply(draft, availableResources, locationTargetValid);

  const apply = () => {
    if (!draft || !canApply) return;
    const creationResources = creationDraft ? [creationDraft] : [];
    const prepared = flowNative
      ? { objective: { ...draft, name: draft.name.trim() || String(draft.display ?? "").trim() }, pending: [] }
      : prepareObjective(draft, [...resources, ...creationResources], t);
    onApply(prepared.objective, [...creationResources, ...prepared.pending]);
  };

  return (
    <>
      <QuestInspectorShell
        open={open}
        title={!choosingType && draft && currentChoice ? t(`types.${currentChoice.type}.label`) : t("addTitle")}
        description={!choosingType && draft ? t(`types.${draft.type}.completion`) : t("chooseDescription")}
        icon={currentChoice?.icon ?? Flag}
        dirty={dirty}
        applyLabel={objective ? t("save") : t("add")}
        applyDisabled={!canApply}
        returnFocusTo={returnFocusTo}
        onApply={apply}
        onCancel={onCancel}
        onExitComplete={onExitComplete}
      >
        <div className="space-y-8">
          {applyError ? (
            <p role="alert" className="text-destructive-text text-sm">
              {applyError}
            </p>
          ) : null}
          {creationRequest ? (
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
          ) : (
            <>
              {!choosingType && draft && (!flowNative || !objective) ? (
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
                  onClick={() => setChoosingType(true)}
                >
                  <ChevronLeft className="size-4" /> {t("changeType")}
                </button>
              ) : null}
              <ObjectiveStage current={choosingType ? 1 : 2} />
              {choosingType ? (
                <div className="space-y-4" aria-label={t("addAria")}>
                  <div className="grid grid-cols-1 gap-3 min-[390px]:grid-cols-2">
                    {CHOICES.map(({ type, icon: Icon, tone }) => (
                      <button
                        key={type}
                        type="button"
                        className="bg-surface-raised/60 hover:bg-surface-raised focus-visible:ring-primary/60 flex min-h-36 flex-col items-start justify-center gap-3 rounded-md p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
                        onClick={() => {
                          setDraft((current) => objectiveForType(type, current));
                          setLocationTargetValid(type !== "reach-location");
                          setChoosingType(false);
                        }}
                      >
                        <span className={`grid size-10 shrink-0 place-items-center rounded-2xl ${tone}`}>
                          <Icon className="size-5" />
                        </span>
                        <span className="min-w-0">
                          <strong className="block text-sm">{t(`types.${type}.label`)}</strong>
                          <span className="text-muted-foreground mt-1 block text-xs leading-5">
                            {t(`types.${type}.description`)}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                  <p className="bg-surface-raised/55 text-muted-foreground flex items-start gap-2 rounded-2xl p-3 text-xs leading-5">
                    <Info className="mt-0.5 size-4 shrink-0" />
                    {t("autoCompletion")}
                  </p>
                </div>
              ) : draft ? (
                <div data-testid="objective-config" className="space-y-6">
                  {draft.type === "condition" ? (
                    <GuidedQuestCondition
                      value={draft.completedWhen as StoryCondition | undefined}
                      resources={availableResources}
                      onCreateResource={
                        flowNative
                          ? undefined
                          : (request) => {
                              setCreationDraft(null);
                              setCreationRequest(request);
                            }
                      }
                      onChange={(completedWhen) => setDraft({ ...draft, completedWhen })}
                    />
                  ) : null}
                  {draft.type === "kill-entity" ? (
                    <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
                      <Field label={t("creature")}>
                        <QuestEntityPicker
                          value={String(draft.entityType ?? "")}
                          onValueChange={(entityType) => setDraft({ ...draft, entityType })}
                        />
                      </Field>
                      <Field label={t("amount")}>
                        <Input
                          aria-label={t("amount")}
                          type="number"
                          min={1}
                          max={1_000_000}
                          value={draft.target === undefined ? "" : String(draft.target)}
                          onInput={(event) =>
                            setDraft({
                              ...draft,
                              target: event.currentTarget.value === "" ? undefined : Number(event.currentTarget.value),
                            })
                          }
                        />
                      </Field>
                    </div>
                  ) : null}
                  {draft.type === "interact-npc" ? (
                    <Field label={t("character")}>
                      <QuestPlacementPicker
                        compositionId={compositionId}
                        serverId={serverId}
                        kind="npc"
                        value={String(draft.npcKey ?? "")}
                        onValueChange={(npcKey) => setDraft({ ...draft, npcKey })}
                      />
                    </Field>
                  ) : null}
                  {draft.type === "reach-location" ? (
                    <Field label={t("location")}>
                      <QuestLocationPicker
                        compositionId={compositionId}
                        serverId={serverId}
                        value={draft.target as ReachLocationTarget | undefined}
                        onValueChange={(target) => {
                          setLocationTargetValid(!!target);
                          setDraft({ ...draft, target });
                        }}
                        onValidityChange={setLocationTargetValid}
                      />
                    </Field>
                  ) : null}
                  {flowNative ? (
                    <Field label={t("objectiveName")}>
                      <Input
                        aria-label={t("objectiveName")}
                        maxLength={128}
                        value={draft.name}
                        onInput={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
                      />
                    </Field>
                  ) : null}
                  <Field label={t("playerText")} hint={t("playerTextHint")}>
                    <StoryTextField
                      context={STORY_TEXT_CONTEXT["quest-display"]}
                      aria-label={t("playerText")}
                      maxLength={256}
                      value={String(draft.display ?? "")}
                      placeholder={t(`types.${draft.type}.placeholder`)}
                      onInput={(event) =>
                        setDraft({
                          ...draft,
                          display: event.currentTarget.value,
                          name: flowNative ? draft.name : event.currentTarget.value,
                        })
                      }
                    />
                  </Field>
                  {flowNative && progress ? (
                    <Field label={t("progressVariable")} hint={t("progressHint")}>
                      <Select
                        value={draft[progress.field] ? `variable:${draft[progress.field]}` : "automatic"}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            [progress.field]: value === "automatic" ? undefined : value.slice("variable:".length),
                          })
                        }
                      >
                        <SelectTrigger aria-label={t("progressVariable")} className="w-full">
                          <SelectValue placeholder={t("generateAuto")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="automatic">{t("generateAuto")}</SelectItem>
                          {variables
                            .filter((resource) => resource.scope === "player" && resource.type === progress.type)
                            .map((resource) => (
                              <SelectItem key={resource.key} value={`variable:${resource.key}`}>
                                {resource.label}
                              </SelectItem>
                            ))}
                        </SelectContent>
                      </Select>
                    </Field>
                  ) : null}
                  <p className="text-primary flex items-start gap-2 text-xs leading-5">
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                    {t(`types.${draft.type}.completion`)}
                  </p>
                  <section className="space-y-4 pt-2" aria-labelledby="objective-unlock-title">
                    <div className="space-y-1">
                      <h3 id="objective-unlock-title" className="text-sm font-semibold">
                        {t("unlockTitle")}
                      </h3>
                      <p className="text-muted-foreground text-xs leading-5">{t("unlockHint")}</p>
                    </div>
                    <div className="bg-surface-raised/55 grid gap-1 rounded-md p-1">
                      <button
                        type="button"
                        aria-pressed={!conditionalUnlock}
                        className={`rounded-2xl px-4 py-3 text-left text-sm font-medium transition-colors ${!conditionalUnlock ? "bg-primary/12 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                        onClick={() => {
                          setConditionalUnlock(false);
                          setDraft({ ...draft, visibleWhen: undefined });
                        }}
                      >
                        {t("unlockNow")}
                      </button>
                      <button
                        type="button"
                        aria-pressed={conditionalUnlock}
                        className={`rounded-2xl px-4 py-3 text-left text-sm font-medium transition-colors ${conditionalUnlock ? "bg-primary/12 text-primary" : "text-muted-foreground hover:text-foreground"}`}
                        onClick={() => setConditionalUnlock(true)}
                      >
                        {t("unlockWhen")}
                      </button>
                    </div>
                    {conditionalUnlock ? (
                      <GuidedQuestCondition
                        value={draft.visibleWhen}
                        resources={availableResources}
                        onCreateResource={
                          flowNative
                            ? undefined
                            : (request) => {
                                setCreationDraft(null);
                                setCreationRequest(request);
                              }
                        }
                        onChange={(visibleWhen) => setDraft({ ...draft, visibleWhen })}
                        complexTitle={t("unlockRuleTitle")}
                        complexDescription={t("unlockRuleDescription")}
                      />
                    ) : null}
                  </section>
                  {onRemove ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-destructive-text"
                      onClick={() => setRemoveOpen(true)}
                    >
                      {t("remove")}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </QuestInspectorShell>
      <ConfirmDialog
        open={removeOpen}
        onOpenChange={setRemoveOpen}
        title={t("removeTitle")}
        description={t("removeDescription")}
        confirmLabel={t("removeConfirm")}
        onConfirm={() => onRemove?.()}
      />
    </>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="space-y-2">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="text-muted-foreground block text-xs">{hint}</span> : null}
    </label>
  );
}

function ObjectiveStage({ current }: { current: 1 | 2 }) {
  const t = useTranslations("QuestObjectiveInspector");
  return (
    <ol className="flex items-center gap-3" aria-label={t("stepAria", { current: String(current) })}>
      <ObjectiveStageItem step={1} label={t("stepChoose")} current={current === 1} complete={current > 1} />
      <li aria-hidden="true" className="bg-border h-px flex-1" />
      <ObjectiveStageItem step={2} label={t("stepConfigure")} current={current === 2} complete={false} />
    </ol>
  );
}

function ObjectiveStageItem({
  step,
  label,
  current,
  complete,
}: {
  step: 1 | 2;
  label: string;
  current: boolean;
  complete: boolean;
}) {
  return (
    <li aria-current={current ? "step" : undefined} className="flex items-center gap-2">
      <span
        aria-hidden="true"
        className={`grid size-7 place-items-center rounded-full text-xs font-semibold ${current ? "bg-primary text-primary-foreground" : complete ? "bg-primary/12 text-primary" : "border-border-strong text-muted-foreground border"}`}
      >
        {step}
      </span>
      <span className={current ? "text-primary text-xs font-semibold" : "text-muted-foreground text-xs"}>{label}</span>
    </li>
  );
}

function objectiveForType(type: ObjectiveType, current: QuestObjective | null): QuestObjective {
  if (!current) return blankObjective(type);
  if (current.type === type) return structuredClone(current);
  return {
    ...blankObjective(type),
    key: current.key,
    publicAlias: current.publicAlias,
    type,
    name: current.name,
    display: current.display,
    visibleWhen: current.visibleWhen && structuredClone(current.visibleWhen),
  };
}

function objectiveReadyForApply(
  objective: QuestObjective,
  resources: StoryAuthoringResource[],
  locationTargetValid: boolean,
): boolean {
  if (!String(objective.display ?? "").trim()) return false;
  if (objective.visibleWhen && !conditionReferencesExist(objective.visibleWhen, resources)) return false;
  if (objective.type === "reach-location" && !locationTargetValid) return false;
  return OBJECTIVE_CONFIG[objective.type].ready(objective, resources);
}

function prepareObjective(
  objective: QuestObjective,
  resources: StoryAuthoringResource[],
  t: ReturnType<typeof useTranslations<"QuestObjectiveInspector">>,
): { objective: QuestObjective; pending: PendingStoryResource[] } {
  const next: QuestObjective = { ...objective, name: objective.name.trim() || String(objective.display ?? "").trim() };
  const progress = OBJECTIVE_CONFIG[next.type].progress;
  if (!progress) return { objective: next, pending: [] };
  const { field, type } = progress;
  const currentKey = String(next[field] ?? "").trim();
  const currentResource = resources.find((resource) => resource.key === currentKey);
  if (currentResource?.kind === "variable" && currentResource.scope === "player" && currentResource.type === type)
    return { objective: next, pending: [] };

  const label = t(type === "integer" ? "autoProgress" : "autoCompletionName", { name: next.name });
  const aliases = new Set(
    resources.map((resource) => resource.publicAlias).filter((alias): alias is string => !!alias),
  );
  const identity = contextualResourceIdentity(label, "variable", aliases);
  let key = identity.key;
  let suffix = 2;
  while (resources.some((resource) => resource.key === key)) key = `${identity.key}-${suffix++}`;
  const body =
    type === "integer"
      ? {
          type,
          scope: "player",
          initialValue: 0,
          constraints: { min: 0, max: 1_000_000 },
          publicAlias: identity.publicAlias,
        }
      : { type, scope: "player", initialValue: false, publicAlias: identity.publicAlias };
  const resource: PendingStoryResource = {
    ...identity,
    key,
    label,
    kind: "variable",
    type,
    scope: "player",
    pending: true,
    body,
  };
  return { objective: { ...next, [field]: key }, pending: [resource] };
}
