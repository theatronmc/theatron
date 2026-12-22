"use client";

import type { ComponentProps } from "react";
import Link from "@/components/navigation/guarded-link";
import { useTranslations } from "next-intl";
import { CircleAlert, Pencil, Trash2, Workflow } from "lucide-react";
import {
  STORY_TEXT_CONTEXT,
  type ProjectedFlowQuest,
  type QuestFlowAuthoringProjection,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { InlineServerSaveButton } from "@/components/layouts/server-action-bar";
import { QuestFlowAdvancedSummary } from "@/features/studio-flow/components/flow/quest-flow-advanced-summary";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { moveReward, type QuestDraft } from "./quest-editor-model";
import { QuestOverview } from "./quest-overview";
import { questReadiness } from "./quest-readiness";
import { questFlowHref, questFlowPath, questObjectiveFlowHref, readinessSummary } from "./quest-studio-model";

export type QuestOverviewHandlers = Pick<
  ComponentProps<typeof QuestOverview>,
  | "onAddCondition"
  | "onEditCondition"
  | "onAddObjective"
  | "onEditObjective"
  | "onMoveObjective"
  | "onAddReward"
  | "onEditReward"
>;

function QuestTitleInput({ value, onChange }: Readonly<{ value: string; onChange: (title: string) => void }>) {
  const t = useTranslations("QuestStudio");
  return (
    <label className="border-border-strong group mt-1 flex min-w-0 max-w-2xl items-center gap-2 border-b transition-colors focus-within:border-primary">
      <StoryTextField
        context={STORY_TEXT_CONTEXT["quest-title"]}
        wrapperClassName="flex-1"
        value={value}
        maxLength={128}
        placeholder={t("titlePlaceholder")}
        aria-label={t("titleAria")}
        className="h-9 min-w-0 rounded-none bg-transparent px-0 text-2xl font-semibold tracking-tight shadow-none ring-0 focus-visible:ring-0 md:text-2xl"
        onChange={(event) => onChange(event.target.value)}
      />
      <Pencil
        aria-hidden
        className="text-muted-foreground group-focus-within:text-primary size-4 shrink-0 transition-colors"
      />
    </label>
  );
}

function OpenInFlowButton({
  serverId,
  projection,
  quest,
}: Readonly<{
  serverId: string;
  projection: QuestFlowAuthoringProjection | undefined;
  quest: ProjectedFlowQuest;
}>) {
  const t = useTranslations("QuestStudio");
  return (
    <Button asChild variant="ghost" size="icon">
      <Link
        aria-label={t("openInFlow")}
        title={t("openInFlow")}
        href={questFlowHref(serverId, projection, quest.pageId, quest.nodeId)}
      >
        <Workflow className="size-4" aria-hidden />
      </Link>
    </Button>
  );
}

export function QuestGuidedEditor({
  draft,
  selected,
  projection,
  serverId,
  rewardActions,
  resourceLabels,
  overviewHandlers,
  onChange,
  onDelete,
}: Readonly<{
  draft: QuestDraft;
  selected: ProjectedFlowQuest | null;
  projection: QuestFlowAuthoringProjection | undefined;
  serverId: string;
  rewardActions: ComponentProps<typeof QuestOverview>["rewardActions"];
  resourceLabels: Map<string, string>;
  overviewHandlers: QuestOverviewHandlers;
  onChange: (draft: QuestDraft) => void;
  onDelete: () => void;
}>) {
  const t = useTranslations("QuestStudio");
  const readinessT = useTranslations("QuestReadiness");
  const readiness = questReadiness(draft, readinessT);
  return (
    <>
      <header className="bg-surface/90 sticky top-0 z-10 flex shrink-0 items-center gap-3 rounded-[28px] p-4 backdrop-blur-xl">
        <div className="min-w-0 flex-1">
          <QuestTitleInput value={draft.title} onChange={(title) => onChange({ ...draft, title })} />
          {!readiness.ready ? (
            <div aria-live="polite" className="text-status-warning mt-2 flex items-start gap-2 text-xs">
              <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {readinessT("incomplete", {
                  summary: readinessSummary(readiness.missing, readinessT),
                })}
              </span>
            </div>
          ) : null}
        </div>
        {selected ? <OpenInFlowButton serverId={serverId} projection={projection} quest={selected} /> : null}
        {selected ? (
          <Button variant="ghost" size="icon" aria-label={t("deleteQuest")} onClick={onDelete}>
            <Trash2 className="size-4" />
          </Button>
        ) : null}
        <InlineServerSaveButton serverId={serverId} />
      </header>
      <QuestOverview
        {...overviewHandlers}
        objectiveFlowHref={(key) => questObjectiveFlowHref(serverId, projection, selected, key)}
        draft={draft}
        rewardActions={rewardActions}
        resourceLabels={resourceLabels}
        onObjectiveModeChange={(objectiveMode) => onChange({ ...draft, objectiveMode })}
        onMoveReward={(index, offset) => onChange(moveReward(draft, index, offset))}
        onCompletionDisplayChange={(completionDisplay) =>
          onChange({ ...draft, completionDisplay: completionDisplay || undefined })
        }
      />
    </>
  );
}

export function QuestAdvancedEditor({
  draft,
  selected,
  projection,
  serverId,
}: Readonly<{
  draft: QuestDraft;
  selected: ProjectedFlowQuest;
  projection: QuestFlowAuthoringProjection;
  serverId: string;
}>) {
  const t = useTranslations("QuestStudio");
  return (
    <>
      <header className="bg-surface/90 sticky top-0 z-10 flex shrink-0 items-center gap-3 rounded-[28px] p-4 backdrop-blur-xl">
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold">{draft.title || t("newQuest")}</h1>
        </div>
        <OpenInFlowButton serverId={serverId} projection={projection} quest={selected} />
      </header>
      <QuestFlowAdvancedSummary quest={selected} projection={projection} path={questFlowPath(serverId)} />
    </>
  );
}
