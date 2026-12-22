"use client";

import { AnimatePresence, motion } from "framer-motion";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDotDashed,
  Flag,
  Gift,
  MapPin,
  MessageCircle,
  Pencil,
  Plus,
  Swords,
  Sparkles,
  Workflow,
} from "lucide-react";
import type { CSSProperties, MouseEvent, ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { StoryCondition } from "@apeyron-engineering/shared-types";
import Link from "@/components/navigation/guarded-link";
import { Button } from "@/components/ui/button";
import { STORY_TEXT_CONTEXT } from "@apeyron-engineering/shared-types";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { Presence } from "@apeyron-engineering/shared-components/motion";
import { cn } from "@/components/ui/utils";
import { minecraftItemName } from "@/config/minecraft/minecraft-items";
import { MinecraftIcon } from "@/components/item-editor/minecraft-registry-picker";
import { questConditionItems } from "./quest-editor-model";
import type { ObjectiveType, QuestDraft, QuestObjective, QuestReward } from "./quest-editor-model";
import { QuestConditionSummary } from "./quest-condition-summary";
import type { GuidedQuestRewardAction } from "@/features/studio-flow/components/flow/quest-reward-actions";
import { guidedRewardActionChainMatches } from "@/features/studio-flow/components/flow/quest-reward-actions";
import { QuestObjectiveModeTabs } from "./quest-objective-mode-tabs";

const ICON: Record<ObjectiveType, typeof Flag> = {
  condition: CheckCircle2,
  "kill-entity": Swords,
  "interact-npc": MessageCircle,
  "reach-location": MapPin,
};
const LAYOUT_TRANSITION = { duration: 0.28, ease: [0.25, 1, 0.5, 1] as const };
const ITEM_TRANSITION = { duration: 0.22, ease: [0.25, 1, 0.5, 1] as const };

type ConditionField = "activation" | "completion";
type GridWidth = "full" | "half" | "third";

export function questConditionGridWidth(total: number, index: number): GridWidth {
  const rowStart = Math.floor(index / 3) * 3;
  const rowSize = Math.min(3, total - rowStart);
  if (rowSize === 1) return "full";
  if (rowSize === 2) return "half";
  return "third";
}

export function QuestOverview({
  draft,
  resourceLabels,
  onAddCondition,
  onEditCondition,
  onAddObjective,
  onEditObjective,
  onMoveObjective,
  onAddReward = () => undefined,
  onEditReward = () => undefined,
  onMoveReward = () => undefined,
  onCompletionDisplayChange,
  onObjectiveModeChange,
  rewardActions,
  objectiveFlowHref,
}: Readonly<{
  draft: QuestDraft;
  resourceLabels: ReadonlyMap<string, string>;
  onAddCondition: (field: ConditionField, event: MouseEvent<HTMLButtonElement>) => void;
  onEditCondition: (field: ConditionField, index: number, event: MouseEvent<HTMLButtonElement>) => void;
  onAddObjective: (event: MouseEvent<HTMLButtonElement>) => void;
  onEditObjective: (index: number, event: MouseEvent<HTMLButtonElement>) => void;
  onMoveObjective: (index: number, offset: number) => void;
  onAddReward?: (event: MouseEvent<HTMLButtonElement>) => void;
  onEditReward?: (index: number, event: MouseEvent<HTMLButtonElement>) => void;
  onMoveReward?: (index: number, offset: number) => void;
  onCompletionDisplayChange: (value: string) => void;
  onObjectiveModeChange?: (value: "any-order" | "sequential") => void;
  rewardActions?: readonly GuidedQuestRewardAction[];
  objectiveFlowHref?: (key: string) => string | undefined;
}>) {
  const t = useTranslations("QuestOverview");
  const activation = questConditionItems(draft.activation);
  const completion = questConditionItems(draft.completion);

  return (
    <div data-testid="quest-overview-grid" className="flex flex-col gap-5">
      <ConditionSection
        field="activation"
        step={1}
        title={t("start.title")}
        eyebrow={t("start.eyebrow")}
        description={t("start.description")}
        conditions={activation}
        resourceLabels={resourceLabels}
        onAdd={onAddCondition}
        onEdit={onEditCondition}
      />
      <ObjectivesSection
        objectives={draft.objectives}
        objectiveFlowHref={objectiveFlowHref}
        mode={draft.objectiveMode}
        onModeChange={onObjectiveModeChange}
        onAdd={onAddObjective}
        onEdit={onEditObjective}
        onMove={onMoveObjective}
      />
      <ConditionSection
        field="completion"
        step={3}
        title={t("end.title")}
        eyebrow={t("end.eyebrow")}
        description={t("end.description")}
        conditions={completion}
        resourceLabels={resourceLabels}
        onAdd={onAddCondition}
        onEdit={onEditCondition}
        managed={draft.objectives.length > 0}
        footer={
          !draft.objectives.length ? (
            <CompletionDisplayField value={draft.completionDisplay ?? ""} onChange={onCompletionDisplayChange} />
          ) : undefined
        }
      />
      <RewardsSection
        rewards={draft.rewards ?? []}
        rewardActions={rewardActions}
        onAdd={onAddReward}
        onEdit={onEditReward}
        onMove={onMoveReward}
      />
    </div>
  );
}

function ConditionSection({
  field,
  step,
  title,
  eyebrow,
  description,
  conditions,
  resourceLabels,
  onAdd,
  onEdit,
  footer,
  managed = false,
}: Readonly<{
  field: ConditionField;
  step: number;
  title: string;
  eyebrow: string;
  description: string;
  conditions: StoryCondition[];
  resourceLabels: ReadonlyMap<string, string>;
  onAdd: (field: ConditionField, event: MouseEvent<HTMLButtonElement>) => void;
  onEdit: (field: ConditionField, index: number, event: MouseEvent<HTMLButtonElement>) => void;
  footer?: ReactNode;
  managed?: boolean;
}>) {
  const t = useTranslations("QuestOverview");
  return (
    <motion.section
      layout
      transition={{ layout: LAYOUT_TRANSITION }}
      className="bg-surface flex min-h-0 flex-col rounded-[28px] p-5 sm:p-6"
      aria-labelledby={`quest-${field}-title`}
    >
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="border-primary/55 text-primary grid size-10 shrink-0 place-items-center rounded-full border text-base font-semibold">
            {step}
          </span>
          <div className="min-w-0">
            <p className="text-primary text-[11px] font-semibold uppercase tracking-[0.13em]">{eyebrow}</p>
            <h2 id={`quest-${field}-title`} className="mt-1 text-lg font-semibold">
              {title}
            </h2>
            <p className="text-muted-foreground mt-1 text-sm leading-5">{description}</p>
          </div>
        </div>
        {!managed ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-primary/45 text-primary hover:bg-primary/10 shrink-0"
            onClick={(event) => onAdd(field, event)}
          >
            <Plus className="size-4" /> {t("addCondition")}
          </Button>
        ) : null}
      </header>

      <div data-testid={`quest-section-scroll-${field}`} className="border-border/70 mt-5 flex-1 border-t pt-4">
        {managed ? (
          <div className="text-muted-foreground flex min-h-20 items-center gap-3 rounded-2xl border border-dashed px-4 text-sm">
            <CheckCircle2 className="text-primary size-4" />
            {t("managed")}
          </div>
        ) : (
          <div className="relative grid grid-cols-6 gap-3">
            <AnimatePresence initial={false} mode="popLayout">
              {conditions.map((condition, index) => {
                const width = questConditionGridWidth(conditions.length, index);
                return (
                  <motion.div
                    layout
                    key={conditionMotionKey(field, conditions, condition, index)}
                    initial={{ opacity: 0, y: 10, scale: 0.985 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -6, scale: 0.985 }}
                    transition={{ layout: LAYOUT_TRANSITION, ...ITEM_TRANSITION }}
                    data-condition-field={field}
                    data-grid-width={width}
                    className={cn(
                      "col-span-6 min-w-0",
                      width === "half" && "md:col-span-3",
                      width === "third" && "md:col-span-2",
                    )}
                  >
                    <QuestConditionSummary
                      field={field}
                      condition={condition}
                      index={index}
                      resourceLabels={resourceLabels}
                      onEdit={(event) => onEdit(field, index, event)}
                    />
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}
        {!managed && !conditions.length ? (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            className="text-muted-foreground flex min-h-20 items-center gap-3 rounded-2xl border border-dashed px-4 text-sm"
          >
            {field === "activation" ? (
              <CircleDotDashed className="text-primary size-4" />
            ) : (
              <CheckCircle2 className="text-primary size-4" />
            )}
            {field === "activation" ? t("start.none") : t("end.none")}
          </motion.div>
        ) : null}
        {footer}
      </div>
    </motion.section>
  );
}

function ObjectivesSection({
  objectives,
  objectiveFlowHref,
  mode,
  onModeChange,
  onAdd,
  onEdit,
  onMove,
}: Readonly<{
  objectives: QuestObjective[];
  objectiveFlowHref?: (key: string) => string | undefined;
  mode?: "any-order" | "sequential";
  onModeChange?: (value: "any-order" | "sequential") => void;
  onAdd: (event: MouseEvent<HTMLButtonElement>) => void;
  onEdit: (index: number, event: MouseEvent<HTMLButtonElement>) => void;
  onMove: (index: number, offset: number) => void;
}>) {
  const t = useTranslations("QuestOverview");
  return (
    <section
      data-testid="quest-objectives-surface"
      className="bg-surface flex min-h-0 flex-col rounded-[28px] p-5 sm:p-6"
    >
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="border-primary/55 text-primary grid size-10 shrink-0 place-items-center rounded-full border text-base font-semibold">
            2
          </span>
          <div className="min-w-0">
            <p className="text-primary text-[11px] font-semibold uppercase tracking-[0.13em]">
              {t("objectives.eyebrow")}
            </p>
            <h2 className="mt-1 text-lg font-semibold">{t("objectives.heading")}</h2>
            <p className="text-muted-foreground mt-1 text-sm leading-5">{t("objectives.subtitle")}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {onModeChange ? <QuestObjectiveModeTabs value={mode} onChange={onModeChange} /> : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-primary/45 text-primary hover:bg-primary/10 shrink-0"
            onClick={onAdd}
          >
            <Plus className="size-4" /> {t("objectives.add")}
          </Button>
        </div>
      </header>
      <div data-testid="quest-section-scroll-objectives" className="border-border/70 mt-5 flex-1 border-t pt-4">
        {objectives.length ? (
          <div data-objective-layout="list" className="stagger-children relative flex flex-col gap-3">
            {objectives.map((objective, index) => (
              <ObjectiveSummary
                key={objective.key}
                objective={objective}
                flowHref={objectiveFlowHref?.(objective.key)}
                sequential={mode === "sequential"}
                index={index}
                lastIndex={objectives.length - 1}
                onEdit={(event) => onEdit(index, event)}
                onMove={(offset) => onMove(index, offset)}
                onDropObjective={(source) => onMove(source, index - source)}
              />
            ))}
          </div>
        ) : (
          <div className="text-muted-foreground flex min-h-20 items-center gap-3 rounded-2xl border border-dashed px-4 text-sm">
            <Flag className="text-primary size-4" />
            {t("objectives.none")}
          </div>
        )}
      </div>
    </section>
  );
}

function CompletionDisplayField({ value, onChange }: Readonly<{ value: string; onChange: (value: string) => void }>) {
  const t = useTranslations("QuestOverview");
  return (
    <label className="bg-surface-raised/55 mt-4  flex flex-col gap-3 rounded-md p-5">
      <span className="text-sm font-semibold">{t("hud.label")}</span>
      <StoryTextField
        context={STORY_TEXT_CONTEXT["quest-title"]}
        aria-label={t("hud.label")}
        maxLength={256}
        value={value}
        placeholder={t("hud.placeholder")}
        onChange={(event) => onChange(event.target.value)}
      />
      <span className="text-muted-foreground block text-xs leading-5">{t("hud.hint")}</span>
    </label>
  );
}

function RewardsSection({
  rewards,
  rewardActions,
  onAdd,
  onEdit,
  onMove,
}: Readonly<{
  rewards: QuestReward[];
  rewardActions?: readonly GuidedQuestRewardAction[];
  onAdd: (event: MouseEvent<HTMLButtonElement>) => void;
  onEdit: (index: number, event: MouseEvent<HTMLButtonElement>) => void;
  onMove: (index: number, offset: number) => void;
}>) {
  const t = useTranslations("QuestOverview");
  const parity = rewardActions ? guidedRewardActionChainMatches(rewardActions, rewards) : true;
  const actionsByKey = new Map((rewardActions ?? []).map((action) => [action.key, action]));
  return (
    <section
      data-testid="quest-rewards-surface"
      data-reward-chain-parity={parity ? "same" : "mismatch"}
      className="bg-surface flex min-h-0 flex-col rounded-[28px] p-5 sm:p-6"
    >
      <header className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="border-primary/55 text-primary grid size-10 shrink-0 place-items-center rounded-full border text-base font-semibold">
            4
          </span>
          <div className="min-w-0">
            <p className="text-primary text-[11px] font-semibold uppercase tracking-[0.13em]">{t("rewards.eyebrow")}</p>
            <h2 className="mt-1 text-lg font-semibold">{t("rewards.heading")}</h2>
            <p className="text-muted-foreground mt-1 text-sm leading-5">{t("rewards.subtitle")}</p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="border-primary/45 text-primary hover:bg-primary/10 shrink-0"
          onClick={onAdd}
        >
          <Plus className="size-4" /> {t("rewards.add")}
        </Button>
      </header>
      {rewardActions ? (
        <p className="text-muted-foreground border-border/70 mt-4 border-t pt-4 text-xs leading-5">
          {t("rewards.chainNote")}
        </p>
      ) : null}
      <Presence show={!parity}>
        <p
          role="alert"
          className="text-status-warning border-status-warning/35 bg-status-warning/10 mt-4 rounded-xs border px-3 py-2 text-xs leading-5"
        >
          {t("rewards.mismatch")}
        </p>
      </Presence>
      <div data-testid="quest-section-scroll-rewards" className="border-border/70 mt-5 flex-1 border-t pt-4">
        {rewards.length ? (
          <div className="stagger-children relative flex flex-col gap-3">
            {rewards.map((reward, index) => (
              <RewardSummary
                key={reward.key}
                reward={reward}
                action={actionsByKey.get(reward.key)}
                index={index}
                lastIndex={rewards.length - 1}
                onEdit={(event) => onEdit(index, event)}
                onMove={(offset) => onMove(index, offset)}
              />
            ))}
          </div>
        ) : (
          <div className="text-muted-foreground flex min-h-20 items-center gap-3 rounded-2xl border border-dashed px-4 text-sm">
            <Gift className="text-primary size-4" />
            {t("rewards.none")}
          </div>
        )}
      </div>
    </section>
  );
}

export function RewardSummary({
  reward,
  action,
  index,
  lastIndex,
  onEdit,
  onMove,
}: Readonly<{
  reward: QuestReward;
  action?: GuidedQuestRewardAction;
  index: number;
  lastIndex: number;
  onEdit: (event: MouseEvent<HTMLButtonElement>) => void;
  onMove: (offset: number) => void;
}>) {
  const t = useTranslations("QuestOverview");
  const experienceKey = reward.type !== "item" && reward.mode === "points" ? "rewards.points" : "rewards.levels";
  const label =
    reward.type === "item"
      ? `${reward.amount} × ${minecraftItemName(reward.itemKey.replace(/^minecraft:/, ""))}`
      : t(experienceKey, { amount: String(reward.amount), count: reward.amount });
  return (
    <article
      style={{ "--stagger-index": index } as CSSProperties}
      data-reward-key={reward.key}
      data-reward-action-key={action?.key ?? reward.key}
      data-reward-node-id={action?.nodeId}
      className="bg-surface-raised/60 flex min-h-20 items-center gap-4 rounded-md p-4 sm:px-5"
    >
      <span className="text-primary/75 w-8 shrink-0 text-center text-sm font-semibold tabular-nums">
        {String(index + 1).padStart(2, "0")}
      </span>
      <span className="bg-primary/12 text-primary grid size-11 shrink-0 place-items-center rounded-xs">
        {reward.type === "item" ? (
          <MinecraftIcon id={reward.itemKey || "minecraft:paper"} />
        ) : (
          <Sparkles className="size-[18px]" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-[11px] font-semibold uppercase tracking-[0.12em]">
          {reward.type === "item" ? t("rewards.kindItem") : t("rewards.kindExperience")}
        </p>
        <strong className="mt-1 block truncate text-[15px]">{label}</strong>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("rewards.edit", { index: String(index + 1) })}
          onClick={onEdit}
        >
          <Pencil className="size-3.5" />
        </Button>
        <span className="flex">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("rewards.moveUp")}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ChevronUp className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("rewards.moveDown")}
            disabled={index === lastIndex}
            onClick={() => onMove(1)}
          >
            <ChevronDown className="size-4" />
          </Button>
        </span>
      </div>
    </article>
  );
}

function conditionMotionKey(
  field: ConditionField,
  conditions: StoryCondition[],
  condition: StoryCondition,
  index: number,
): string {
  const serialized = JSON.stringify(condition);
  const occurrence = conditions.slice(0, index).filter((item) => JSON.stringify(item) === serialized).length;
  return `${field}:${serialized}:${occurrence}`;
}

function ObjectiveSummary({
  objective,
  flowHref,
  sequential,
  index,
  lastIndex,
  onEdit,
  onMove,
  onDropObjective,
}: Readonly<{
  objective: QuestObjective;
  flowHref?: string;
  sequential: boolean;
  index: number;
  lastIndex: number;
  onEdit: (event: MouseEvent<HTMLButtonElement>) => void;
  onMove: (offset: number) => void;
  onDropObjective: (source: number) => void;
}>) {
  const t = useTranslations("QuestOverview");
  const Icon = ICON[objective.type];
  return (
    <article
      draggable
      style={{ "--stagger-index": index } as CSSProperties}
      onDragStart={(event) => event.dataTransfer.setData("application/theatron-objective-index", String(index))}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("application/theatron-objective-index")) event.preventDefault();
      }}
      onDrop={(event) => {
        const value = event.dataTransfer.getData("application/theatron-objective-index");
        if (!value) return;
        event.preventDefault();
        const source = Number(value);
        if (Number.isInteger(source) && source >= 0 && source <= lastIndex) onDropObjective(source);
      }}
      className="bg-surface-raised/60 flex min-h-24 items-center gap-4 rounded-md p-4 sm:px-5"
    >
      {sequential ? (
        <span
          data-objective-step
          className="text-primary/75 w-8 shrink-0 text-center text-sm font-semibold tabular-nums"
        >
          {String(index + 1).padStart(2, "0")}
        </span>
      ) : null}
      <span className="bg-primary/12 text-primary grid size-11 shrink-0 place-items-center rounded-xs">
        <Icon className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-muted-foreground text-[11px] font-semibold uppercase tracking-[0.12em]">
          {t(`objectiveTypes.${objective.type}`)}
        </p>
        <strong className="mt-1 block truncate text-[15px]">
          {objective.name || t(`objectiveTypes.${objective.type}`)}
        </strong>
        <p className="text-muted-foreground mt-1 truncate text-sm">
          {String(objective.display ?? t("objectives.notSet"))}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {flowHref ? (
          <Button asChild variant="ghost" size="icon-sm">
            <Link href={flowHref} aria-label={t("objectives.openInFlow")}>
              <Workflow className="size-3.5" />
            </Link>
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("objectives.edit", { name: objective.name || String(index + 1) })}
          onClick={onEdit}
        >
          <Pencil className="size-3.5" />
        </Button>
        <span className="flex">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("objectives.moveUp")}
            disabled={index === 0}
            onClick={() => onMove(-1)}
          >
            <ChevronUp className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("objectives.moveDown")}
            disabled={index === lastIndex}
            onClick={() => onMove(1)}
          >
            <ChevronDown className="size-4" />
          </Button>
        </span>
      </div>
    </article>
  );
}
