"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useFormatLocale } from "@/i18n/use-format-locale";
import { ChevronLeft, Gift, Package, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FlowItemSelect } from "@/features/studio-flow/components/flow/flow-inspector-controls";
import { blankReward, type QuestReward } from "./quest-editor-model";
import { QuestInspectorShell } from "./quest-inspector-shell";
import { questRewardAmountRange, questRewardAmountValid, questRewardReady } from "./quest-reward-policy";

const REWARD_ICONS = { experience: Sparkles, item: Package } as const;

export function QuestRewardInspector({
  open = true,
  reward,
  serverId,
  hasExperienceReward,
  returnFocusTo,
  onApply,
  onCancel,
  onRemove,
  onExitComplete,
  applyError,
}: Readonly<{
  open?: boolean;
  applyError?: string | null;
  reward: QuestReward | null;
  serverId?: string;
  hasExperienceReward: boolean;
  returnFocusTo: HTMLElement | null;
  onApply: (reward: QuestReward) => void;
  onCancel: () => void;
  onRemove?: () => void;
  onExitComplete?: () => void;
}>) {
  const t = useTranslations("QuestRewardInspector");
  const [draft, setDraft] = useState<QuestReward | null>(() => reward && structuredClone(reward));
  const [choosingType, setChoosingType] = useState(() => !reward);
  const [removeOpen, setRemoveOpen] = useState(false);
  const dirty = draft !== null && (reward === null || JSON.stringify(reward) !== JSON.stringify(draft));
  const canApply = !!draft && questRewardReady(draft);
  let title = t("experienceTitle");
  if (choosingType) title = t("addTitle");
  else if (draft?.type === "item") title = t("itemTitle");
  const RewardIcon = (draft ? REWARD_ICONS[draft.type] : undefined) ?? Gift;

  return (
    <>
      <QuestInspectorShell
        open={open}
        title={title}
        description={choosingType ? t("chooseDescription") : t("givenDescription")}
        icon={RewardIcon}
        dirty={dirty}
        applyLabel={reward ? t("save") : t("add")}
        applyDisabled={!canApply || choosingType}
        returnFocusTo={returnFocusTo}
        onApply={() => {
          if (draft && canApply) onApply(structuredClone(draft));
        }}
        onCancel={onCancel}
        onExitComplete={onExitComplete}
      >
        <div className="space-y-7">
          {applyError ? (
            <p role="alert" className="text-destructive-text text-sm">
              {applyError}
            </p>
          ) : null}
          {!choosingType && !reward ? (
            <button
              type="button"
              className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
              onClick={() => {
                setDraft(null);
                setChoosingType(true);
              }}
            >
              <ChevronLeft className="size-4" /> {t("changeType")}
            </button>
          ) : null}
          {choosingType ? (
            <div className="space-y-4" aria-label={t("typesAria")}>
              <div className="grid gap-3 sm:grid-cols-2">
                <RewardTypeButton
                  icon={Package}
                  title={t("itemTitle")}
                  description={t("itemDescription")}
                  onClick={() => {
                    setDraft(blankReward("item"));
                    setChoosingType(false);
                  }}
                />
                <RewardTypeButton
                  icon={Sparkles}
                  title={t("experienceTitle")}
                  description={t("experienceDescription")}
                  disabled={hasExperienceReward}
                  onClick={() => {
                    setDraft(blankReward("experience"));
                    setChoosingType(false);
                  }}
                />
              </div>
              {hasExperienceReward ? <p className="text-status-warning text-sm">{t("alreadyExperience")}</p> : null}
            </div>
          ) : null}
          {!choosingType && draft?.type === "item" ? (
            <ItemRewardFields reward={draft} serverId={serverId} onChange={setDraft} />
          ) : null}
          {!choosingType && draft && draft.type !== "item" ? (
            <ExperienceRewardFields reward={draft} onChange={setDraft} />
          ) : null}
          {reward && onRemove ? (
            <div className="border-border/70 border-t pt-5">
              <Button
                type="button"
                variant="ghost"
                className="text-destructive-text hover:text-destructive-text"
                onClick={() => setRemoveOpen(true)}
              >
                {t("remove")}
              </Button>
            </div>
          ) : null}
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

function RewardTypeButton({
  icon: Icon,
  title,
  description,
  disabled = false,
  onClick,
}: Readonly<{
  icon: typeof Gift;
  title: string;
  description: string;
  disabled?: boolean;
  onClick: () => void;
}>) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="bg-surface-raised/60 hover:bg-surface-raised focus-visible:ring-primary/60 flex min-h-36 flex-col items-start justify-center gap-3 rounded-md p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-45"
      onClick={onClick}
    >
      <span className="bg-primary/12 text-primary grid size-10 place-items-center rounded-2xl">
        <Icon className="size-5" />
      </span>
      <span>
        <strong className="block text-sm">{title}</strong>
        <span className="text-muted-foreground mt-1 block text-xs leading-5">{description}</span>
      </span>
    </button>
  );
}

export function ItemRewardFields({
  reward,
  serverId,
  onChange,
}: Readonly<{
  reward: Extract<QuestReward, { type: "item" }>;
  serverId?: string;
  onChange: (reward: QuestReward) => void;
}>) {
  const t = useTranslations("QuestRewardInspector");
  const amountValid = questRewardAmountValid(reward);
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <FlowItemSelect
          value={reward.itemKey}
          serverId={serverId}
          label={t("item")}
          ariaLabel={t("itemAria")}
          className="rounded-full"
          onChange={(itemKey) => onChange({ ...reward, itemKey })}
        />
        <p className="text-muted-foreground text-xs">
          {t.rich("canonicalKey", { code: (chunks) => <code>{chunks}</code> })}
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="quest-reward-item-amount">{t("amount")}</Label>
        <Input
          id="quest-reward-item-amount"
          aria-label={t("itemAmountAria")}
          type="number"
          min={1}
          max={64}
          step={1}
          value={String(reward.amount)}
          onInput={(event) => onChange({ ...reward, amount: numberFromInput(event.currentTarget.value) })}
        />
        {!amountValid ? (
          <p className="text-destructive-text text-xs">{t("amountInvalid")}</p>
        ) : (
          <p className="text-muted-foreground text-xs">{t("amountHint")}</p>
        )}
      </div>
    </div>
  );
}

export function ExperienceRewardFields({
  reward,
  onChange,
}: Readonly<{
  reward: Extract<QuestReward, { type: "experience" }>;
  onChange: (reward: QuestReward) => void;
}>) {
  const t = useTranslations("QuestRewardInspector");
  const locale = useFormatLocale();
  const { maximum } = questRewardAmountRange(reward);
  const amountValid = questRewardAmountValid(reward);
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="quest-reward-xp-mode">{t("unit")}</Label>
        <Select
          value={reward.mode}
          onValueChange={(mode) => onChange({ ...reward, mode: mode as "points" | "levels" })}
        >
          <SelectTrigger id="quest-reward-xp-mode" aria-label={t("unitAria")} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start">
            <SelectItem value="points">{t("points")}</SelectItem>
            <SelectItem value="levels">{t("levels")}</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">{t("unitHint")}</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="quest-reward-xp-amount">{t("amount")}</Label>
        <Input
          id="quest-reward-xp-amount"
          aria-label={t("xpAmountAria")}
          type="number"
          min={1}
          max={maximum}
          step={1}
          value={String(reward.amount)}
          onInput={(event) => onChange({ ...reward, amount: numberFromInput(event.currentTarget.value) })}
        />
        {!amountValid ? (
          <p className="text-destructive-text text-xs">
            {t(reward.mode === "points" ? "xpRangePoints" : "xpRangeLevels", { max: maximum.toLocaleString(locale) })}
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">
            {t(reward.mode === "points" ? "xpRangePoints" : "xpRangeLevels", { max: maximum.toLocaleString(locale) })}
          </p>
        )}
      </div>
    </div>
  );
}

function numberFromInput(value: string): number {
  return value === "" ? Number.NaN : Number(value);
}
