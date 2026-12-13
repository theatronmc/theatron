import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { isRegionPermissionField, normalizeRegionPolicy, type PermissionDraft, type RegionPolicy, type RegionPermissionRule } from "@apeyron-engineering/shared-types";
import { MotionConfig } from "framer-motion";
import { CloudSun, ChevronRight, DoorOpen, Hand, HeartPulse, Info, MessageSquareText, PawPrint, RotateCcw, Swords, type LucideIcon } from "lucide-react";
import { ActionBar } from "@/components/ui/action-bar";
import { Button } from "@/components/ui/button";
import { DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { countRegionPolicyChanges, REGION_POLICY_GROUPS, SECTIONS, resetAllCuratedRegionPolicy } from "@/features/studio-world/components/world-map/region-policy-catalog";
import { cn } from "@/components/ui/utils";
import { CrossFade } from "@/components/motion/cross-fade";
import { SectionErrorBoundary } from "@/components/errors/section-error-boundary";
import { PermissionRuleRow } from "@/features/studio-world/components/world-map/region-policy/permission-rule-row";
import { StateRow } from "@/features/studio-world/components/world-map/region-policy/state-row";
import { stateWarningKey } from "@/features/studio-world/components/world-map/region-policy/policy-copy";
import { RegionPolicyExtraControl } from "@/features/studio-world/components/world-map/region-policy/extra-control";

const SECTION_ICONS: Record<string, LucideIcon> = {
  permissions: DoorOpen,
  actions: Hand,
  combat: Swords,
  creatures: PawPrint,
  environment: CloudSun,
  status: HeartPulse,
  messages: MessageSquareText,
};

type SectionId = "permissions" | "actions" | "combat" | "creatures" | "environment" | "status" | "messages";

interface RegionPolicySettingsPanelProps {
  value: RegionPolicy;
  permissionDraft?: PermissionDraft;
  parentLabel?: string;
  onChange: (value: RegionPolicy) => void;
  onOpenChange: (open: boolean) => void;
  /** Notify the dialog so it can confirm before discarding staged edits. */
  onDirtyChange?: (dirty: boolean) => void;
}

export function RegionPolicySettingsPanel({ value, onDirtyChange, ...props }: RegionPolicySettingsPanelProps) {
  const t = useTranslations("MapRegionPolicy");
  const saved = normalizeRegionPolicy(value);
  const [policy, setPolicy] = useState<RegionPolicy>(saved);
  const onChange = (next: RegionPolicy) => setPolicy(next);
  const changeCount = countRegionPolicyChanges(saved, policy);
  const dirty = changeCount > 0;
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  return (
    <MotionConfig reducedMotion="user">
      <DialogHeader className="shrink-0 px-6 pb-5 pt-6 pr-14">
        <DialogTitle>{t("title")}</DialogTitle>
      </DialogHeader>
      <SectionErrorBoundary name={t("title")}>
        <RegionPolicySettingsView
          {...props}
          saved={saved}
          policy={policy}
          onEdit={onChange}
          changeCount={changeCount}
        />
      </SectionErrorBoundary>
    </MotionConfig>
  );
}

function RegionPolicySettingsView({
  saved,
  policy,
  onEdit: onChange,
  changeCount,
  permissionDraft,
  parentLabel,
  onChange: applyPolicy,
  onOpenChange,
}: Omit<RegionPolicySettingsPanelProps, "value" | "onDirtyChange"> & {
  saved: RegionPolicy;
  policy: RegionPolicy;
  onEdit: (value: RegionPolicy) => void;
  changeCount: number;
}) {
  const t = useTranslations("MapRegionPolicy");
  const [activeSectionId, setActiveSectionId] = useState(SECTIONS[0].id);
  const activeSection =
    SECTIONS.find((section) => section.id === activeSectionId) ?? SECTIONS[0];
  const activeSectionIndex = SECTIONS.indexOf(activeSection);
  const groups = REGION_POLICY_GROUPS[activeSection.id];
  const ActiveIcon = SECTION_ICONS[activeSection.id];

  const selectAdjacentSection = (offset: number) => {
    const nextIndex =
      (activeSectionIndex + offset + SECTIONS.length) % SECTIONS.length;
    setActiveSectionId(SECTIONS[nextIndex].id);
  };

  return (
      <div className="min-h-0 flex-1 overflow-hidden md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
        <nav
          role="tablist"
          aria-label={t("sectionsLabel")}
          className="bg-background/20 flex shrink-0 gap-1 overflow-x-auto px-3 py-3 md:min-h-0 md:flex-col md:overflow-x-hidden md:overflow-y-auto md:px-3 md:py-4"
        >
          {SECTIONS.map((section) => {
            const selected = section.id === activeSection.id;
            const Icon = SECTION_ICONS[section.id];
            return (
              <button
                key={section.id}
                id={`region-policy-tab-${section.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-controls={`region-policy-panel-${section.id}`}
                tabIndex={selected ? 0 : -1}
                onClick={() => setActiveSectionId(section.id)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                    event.preventDefault();
                    selectAdjacentSection(1);
                  }
                  if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                    event.preventDefault();
                    selectAdjacentSection(-1);
                  }
                }}
                className={cn(
                  "group flex min-h-11 shrink-0 items-center gap-3 rounded-2xl px-3 py-2.5 text-left text-sm font-medium transition-colors duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)] md:w-full",
                  selected
                    ? "text-primary"
                    : "text-muted-foreground hover:bg-background/40 hover:text-foreground",
                )}
              >
                <Icon aria-hidden className="size-5 shrink-0" />
                <span className="whitespace-nowrap md:min-w-0 md:flex-1 md:whitespace-normal">
                  {t(`section.${section.id as SectionId}.title`)}
                </span>
                <ChevronRight
                  aria-hidden
                  className={cn(
                    "hidden size-4 shrink-0 transition-transform md:block",
                    selected && "translate-x-0.5",
                  )}
                />
              </button>
            );
          })}
        </nav>

        <div className="flex min-h-0 min-w-0 flex-col overflow-hidden">
          <div className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
            <CrossFade contentKey={activeSection.id} className="min-w-0">
            <section
              id={`region-policy-panel-${activeSection.id}`}
              role="tabpanel"
              aria-labelledby={`region-policy-tab-${activeSection.id}`}
              className="min-w-0 px-5 pb-10 pt-5 sm:px-6 md:px-8 md:pt-7"
            >
              <header className="mb-8 flex items-start gap-3">
                <ActiveIcon
                  aria-hidden
                  className="text-primary mt-0.5 size-5 shrink-0"
                />
                <div className="min-w-0">
                  <h2 className="text-lg font-semibold">
                    {t(`section.${activeSection.id as SectionId}.title`)}
                  </h2>
                  <p className="text-muted-foreground mt-1 text-sm">
                    {t(`section.${activeSection.id as SectionId}.description`)}
                  </p>
                  {parentLabel ? (
                    <p className="text-muted-foreground mt-2 text-xs">
                      {t("inheritNote", { parent: parentLabel })}
                    </p>
                  ) : null}
                </div>
              </header>

              <div className="grid gap-5">
                {groups.map((group) => {
                  const itemCount =
                    group.fields.length + (group.extras?.length ?? 0);
                  const spansFullRow = (index: number) =>
                    itemCount % 2 === 1 && index === itemCount - 1;

                  return (
                    <section
                      key={group.id}
                      aria-labelledby={`region-policy-group-${activeSection.id}-${group.id}`}
                      className="bg-background/30 min-w-0 overflow-hidden rounded-2xl shadow-sm"
                    >
                      <header className="flex items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
                        <h3
                          id={`region-policy-group-${activeSection.id}-${group.id}`}
                          className="text-sm font-medium"
                        >
                          {t(`group.${activeSection.id as SectionId}.${group.id}` as never)}
                        </h3>
                        {group.id === "items" ? (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <button
                                type="button"
                                aria-label={t("vehicles.aria", { info: t("vehicles.info") })}
                                className="text-muted-foreground hover:bg-surface-raised hover:text-foreground focus-visible:ring-ring/60 grid size-7 shrink-0 place-items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2"
                              >
                                <Info aria-hidden className="size-3.5" />
                              </button>
                            </TooltipTrigger>
                            <TooltipContent
                              side="left"
                              sideOffset={8}
                              className="max-w-80 leading-relaxed"
                            >
                              <span className="font-medium">
                                {t("vehicles.included")}
                              </span>{" "}
                              {t("vehicles.info")}
                            </TooltipContent>
                          </Tooltip>
                        ) : null}
                      </header>
                      <div className="bg-surface-raised/60 min-w-0 px-5 py-5 sm:px-6 sm:py-6">
                        <div className="grid min-w-0 items-start gap-x-10 gap-y-5 xl:grid-cols-2 [&>*]:min-w-0">
                          {group.fields.map((field, index) => {
                            const spec = activeSection.states.find(
                              (item) => item.field === field,
                            );
                            if (!spec) return null;
                            return (
                              <div
                                key={field}
                                data-policy-field={field}
                                className={cn(
                                  "min-w-0",
                                  spansFullRow(index) && "xl:col-span-2",
                                )}
                              >
                                {isRegionPermissionField(field) ? (
                                  <PermissionRuleRow
                                    spec={spec}
                                    value={
                                      policy[field] as RegionPermissionRule
                                    }
                                    permissionDraft={permissionDraft}
                                    parentLabel={parentLabel}
                                    onChange={(rule) =>
                                      onChange({ ...policy, [field]: rule })
                                    }
                                  />
                                ) : (
                                  <StateRow
                                    spec={spec}
                                    value={policy[field]}
                                    fullRow={spansFullRow(index)}
                                    parentLabel={parentLabel}
                                    warning={stateWarningKey(field, policy)}
                                    onChange={(state) =>
                                      onChange({ ...policy, [field]: state })
                                    }
                                  />
                                )}
                              </div>
                            );
                          })}
                          {group.extras?.map((field, index) => (
                            <div
                              key={field}
                              data-policy-field={field}
                              className={cn(
                                "min-w-0",
                                spansFullRow(group.fields.length + index) &&
                                  "xl:col-span-2",
                              )}
                            >
                              <RegionPolicyExtraControl
                                field={field}
                                policy={policy}
                                fullRow={spansFullRow(
                                  group.fields.length + index,
                                )}
                                parentLabel={parentLabel}
                                onChange={onChange}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    </section>
                  );
                })}
              </div>
            </section>
            </CrossFade>
          </div>

          <div className="bg-background/15 flex shrink-0 flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-6 md:px-8">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-destructive-text hover:text-destructive-text"
              onClick={() => onChange(resetAllCuratedRegionPolicy(policy))}
            >
              <RotateCcw />
              {t("resetAll")}
            </Button>
            <ActionBar
              count={changeCount}
              saveLabel={t("apply")}
              onSave={() => {
                applyPolicy(policy);
                onOpenChange(false);
              }}
              onDiscard={() => onChange(saved)}
              className="shadow-none"
            />
          </div>
        </div>
      </div>
  );
}
