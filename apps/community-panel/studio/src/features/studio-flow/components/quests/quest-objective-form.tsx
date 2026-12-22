"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { CheckCircle2 } from "lucide-react";
import { STORY_TEXT_CONTEXT, type StoryCondition } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import type {
  StoryAuthoringResource,
  StoryResourceCreationRequest,
} from "@/features/studio-flow/components/story/story-authoring-model";
import type { QuestObjective, ReachLocationTarget } from "./quest-editor-model";
import { GuidedQuestCondition } from "./quest-condition-inspector";
import { QuestEntityPicker } from "./quest-entity-picker";
import type { ObjectiveProgress } from "./quest-objective-model";
import { QuestLocationPicker, QuestPlacementPicker } from "./quest-placement-picker";

type DraftChange = (next: QuestObjective) => void;
type CreateResource = ((request: StoryResourceCreationRequest) => void) | undefined;

function Field({ label, hint, children }: Readonly<{ label: string; hint?: string; children: ReactNode }>) {
  return (
    <label className="space-y-2">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="text-muted-foreground block text-xs">{hint}</span> : null}
    </label>
  );
}

function ObjectiveTypeFields({
  draft,
  onDraftChange,
  compositionId,
  serverId,
  availableResources,
  onCreateResource,
  onLocationTargetValidChange,
}: Readonly<{
  draft: QuestObjective;
  onDraftChange: DraftChange;
  compositionId?: string;
  serverId: string;
  availableResources: StoryAuthoringResource[];
  onCreateResource: CreateResource;
  onLocationTargetValidChange: (valid: boolean) => void;
}>) {
  const t = useTranslations("QuestObjectiveInspector");
  return (
    <>
      {draft.type === "condition" ? (
        <GuidedQuestCondition
          value={draft.completedWhen as StoryCondition | undefined}
          resources={availableResources}
          onCreateResource={onCreateResource}
          onChange={(completedWhen) => onDraftChange({ ...draft, completedWhen })}
        />
      ) : null}
      {draft.type === "kill-entity" ? (
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
          <Field label={t("creature")}>
            <QuestEntityPicker
              value={String(draft.entityType ?? "")}
              onValueChange={(entityType) => onDraftChange({ ...draft, entityType })}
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
                onDraftChange({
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
            onValueChange={(npcKey) => onDraftChange({ ...draft, npcKey })}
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
              onLocationTargetValidChange(!!target);
              onDraftChange({ ...draft, target });
            }}
            onValidityChange={onLocationTargetValidChange}
          />
        </Field>
      ) : null}
    </>
  );
}

function ObjectiveProgressField({
  draft,
  onDraftChange,
  progress,
  variables,
}: Readonly<{
  draft: QuestObjective;
  onDraftChange: DraftChange;
  progress: ObjectiveProgress;
  variables: StoryAuthoringResource[];
}>) {
  const t = useTranslations("QuestObjectiveInspector");
  return (
    <Field label={t("progressVariable")} hint={t("progressHint")}>
      <Select
        value={draft[progress.field] ? `variable:${draft[progress.field]}` : "automatic"}
        onValueChange={(value) =>
          onDraftChange({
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
  );
}

function unlockButtonClass(active: boolean): string {
  return `rounded-2xl px-4 py-3 text-left text-sm font-medium transition-colors ${active ? "bg-primary/12 text-primary" : "text-muted-foreground hover:text-foreground"}`;
}

function ObjectiveUnlockSection({
  draft,
  onDraftChange,
  conditionalUnlock,
  onConditionalUnlockChange,
  availableResources,
  onCreateResource,
}: Readonly<{
  draft: QuestObjective;
  onDraftChange: DraftChange;
  conditionalUnlock: boolean;
  onConditionalUnlockChange: (value: boolean) => void;
  availableResources: StoryAuthoringResource[];
  onCreateResource: CreateResource;
}>) {
  const t = useTranslations("QuestObjectiveInspector");
  return (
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
          className={unlockButtonClass(!conditionalUnlock)}
          onClick={() => {
            onConditionalUnlockChange(false);
            onDraftChange({ ...draft, visibleWhen: undefined });
          }}
        >
          {t("unlockNow")}
        </button>
        <button
          type="button"
          aria-pressed={conditionalUnlock}
          className={unlockButtonClass(conditionalUnlock)}
          onClick={() => onConditionalUnlockChange(true)}
        >
          {t("unlockWhen")}
        </button>
      </div>
      {conditionalUnlock ? (
        <GuidedQuestCondition
          value={draft.visibleWhen}
          resources={availableResources}
          onCreateResource={onCreateResource}
          onChange={(visibleWhen) => onDraftChange({ ...draft, visibleWhen })}
          complexTitle={t("unlockRuleTitle")}
          complexDescription={t("unlockRuleDescription")}
        />
      ) : null}
    </section>
  );
}

export function QuestObjectiveForm({
  draft,
  onDraftChange,
  flowNative,
  compositionId,
  serverId,
  variables,
  availableResources,
  progress,
  conditionalUnlock,
  onConditionalUnlockChange,
  onCreateResource,
  onLocationTargetValidChange,
  onRequestRemove,
}: Readonly<{
  draft: QuestObjective;
  onDraftChange: DraftChange;
  flowNative: boolean;
  compositionId?: string;
  serverId: string;
  variables: StoryAuthoringResource[];
  availableResources: StoryAuthoringResource[];
  progress: ObjectiveProgress | undefined;
  conditionalUnlock: boolean;
  onConditionalUnlockChange: (value: boolean) => void;
  onCreateResource: CreateResource;
  onLocationTargetValidChange: (valid: boolean) => void;
  onRequestRemove: (() => void) | undefined;
}>) {
  const t = useTranslations("QuestObjectiveInspector");
  return (
    <div data-testid="objective-config" className="space-y-6">
      <ObjectiveTypeFields
        draft={draft}
        onDraftChange={onDraftChange}
        compositionId={compositionId}
        serverId={serverId}
        availableResources={availableResources}
        onCreateResource={onCreateResource}
        onLocationTargetValidChange={onLocationTargetValidChange}
      />
      {flowNative ? (
        <Field label={t("objectiveName")}>
          <Input
            aria-label={t("objectiveName")}
            maxLength={128}
            value={draft.name}
            onInput={(event) => onDraftChange({ ...draft, name: event.currentTarget.value })}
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
            onDraftChange({
              ...draft,
              display: event.currentTarget.value,
              name: flowNative ? draft.name : event.currentTarget.value,
            })
          }
        />
      </Field>
      {flowNative && progress ? (
        <ObjectiveProgressField draft={draft} onDraftChange={onDraftChange} progress={progress} variables={variables} />
      ) : null}
      <p className="text-primary flex items-start gap-2 text-xs leading-5">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
        {t(`types.${draft.type}.completion`)}
      </p>
      <ObjectiveUnlockSection
        draft={draft}
        onDraftChange={onDraftChange}
        conditionalUnlock={conditionalUnlock}
        onConditionalUnlockChange={onConditionalUnlockChange}
        availableResources={availableResources}
        onCreateResource={onCreateResource}
      />
      {onRequestRemove ? (
        <Button type="button" variant="ghost" className="text-destructive-text" onClick={onRequestRemove}>
          {t("remove")}
        </Button>
      ) : null}
    </div>
  );
}
