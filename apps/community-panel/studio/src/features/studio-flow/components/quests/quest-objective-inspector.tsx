"use client";

import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, Flag } from "lucide-react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type {
  StoryAuthoringResource,
  StoryResourceCreationRequest,
} from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import type { QuestObjective } from "./quest-editor-model";
import { QuestInspectorShell } from "./quest-inspector-shell";
import { QuestObjectiveForm } from "./quest-objective-form";
import { OBJECTIVE_CHOICES, objectiveForType, objectiveReadyForApply, prepareObjective } from "./quest-objective-model";
import { QuestObjectiveTypeChooser } from "./quest-objective-type-chooser";
import { QuestStoryStateCreator } from "./quest-story-state-creator";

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
}: Readonly<{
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
}>) {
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
  const currentChoice = draft && OBJECTIVE_CHOICES.find((choice) => choice.type === draft.type);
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

  const startCreation = flowNative
    ? undefined
    : (request: StoryResourceCreationRequest) => {
        setCreationDraft(null);
        setCreationRequest(request);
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
                <QuestObjectiveTypeChooser
                  onChoose={(type) => {
                    setDraft((current) => objectiveForType(type, current));
                    setLocationTargetValid(type !== "reach-location");
                    setChoosingType(false);
                  }}
                />
              ) : null}
              {!choosingType && draft ? (
                <QuestObjectiveForm
                  draft={draft}
                  onDraftChange={setDraft}
                  flowNative={flowNative}
                  compositionId={compositionId}
                  serverId={serverId}
                  variables={variables}
                  availableResources={availableResources}
                  progress={progress}
                  conditionalUnlock={conditionalUnlock}
                  onConditionalUnlockChange={setConditionalUnlock}
                  onCreateResource={startCreation}
                  onLocationTargetValidChange={setLocationTargetValid}
                  onRequestRemove={onRemove ? () => setRemoveOpen(true) : undefined}
                />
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

function ObjectiveStage({ current }: Readonly<{ current: 1 | 2 }>) {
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
}: Readonly<{
  step: 1 | 2;
  label: string;
  current: boolean;
  complete: boolean;
}>) {
  let tone = "border-border-strong text-muted-foreground border";
  if (current) tone = "bg-primary text-primary-foreground";
  else if (complete) tone = "bg-primary/12 text-primary";
  return (
    <li aria-current={current ? "step" : undefined} className="flex items-center gap-2">
      <span aria-hidden="true" className={`grid size-7 place-items-center rounded-full text-xs font-semibold ${tone}`}>
        {step}
      </span>
      <span className={current ? "text-primary text-xs font-semibold" : "text-muted-foreground text-xs"}>{label}</span>
    </li>
  );
}
