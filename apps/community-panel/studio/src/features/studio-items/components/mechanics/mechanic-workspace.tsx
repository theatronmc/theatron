import { FlaskConical, Clock3, Settings2, Loader2, Info, Plus, Trash2, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonReveal } from "@apeyron-engineering/shared-components/motion";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type Draft } from "@/features/studio-items/components/mechanics/mechanic-types";
import { mechanicIcons } from "@/features/studio-items/components/mechanics/mechanic-icons";
import { useMechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { MechanicEmptyState } from "@/features/studio-items/components/mechanics/mechanic-empty-state";
import { MechanicList } from "@/features/studio-items/components/mechanics/mechanic-list";
import { Numeric, SectionHeading } from "@/features/studio-items/components/mechanics/mechanic-fields";
import { mechanicSummary } from "@/features/studio-items/components/mechanics/mechanic-summary";
import { LightningFields } from "@/features/studio-items/components/mechanics/presets/lightning-fields";
import { ExplosiveProjectileFields } from "@/features/studio-items/components/mechanics/presets/explosive-projectile-fields";
import { BaseAttackFields } from "@/features/studio-items/components/mechanics/presets/base-attack-fields";
import { LifeleechFields } from "@/features/studio-items/components/mechanics/presets/lifeleech-fields";
import { HitEffectFields } from "@/features/studio-items/components/mechanics/presets/hit-effect-fields";
import { HitKnockbackFields } from "@/features/studio-items/components/mechanics/presets/hit-knockback-fields";
import { BleedingFields } from "@/features/studio-items/components/mechanics/presets/bleeding-fields";
import { ComboFields } from "@/features/studio-items/components/mechanics/presets/combo-fields";
import { AreaMiningFields } from "@/features/studio-items/components/mechanics/presets/area-mining-fields";
import { HarvestReplantFields } from "@/features/studio-items/components/mechanics/presets/harvest-replant-fields";

export function ItemMechanicWorkspace({
  draft,
  material,
  disabled,
  canUndo,
}: {
  draft: Draft;
  material: string;
  disabled: boolean;
  canUndo: () => boolean;
}) {
  const selection = useMechanicSelection(draft, disabled, canUndo);
  const {
    t, number, displayName, addPreset, catalogOpen, setCatalogOpen, active, available, issues, update,
    remove, addDisabled, verifying,
  } = selection;
  const add = (location: "header" | "list" | "empty") => (
    <Popover
      open={catalogOpen === location}
      onOpenChange={(open) => setCatalogOpen(open ? location : null)}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          disabled={addDisabled}
          variant={location === "header" ? "default" : "ghost"}
          className={
            location === "list"
              ? "mt-3 h-12 w-full rounded-[28px] bg-surface"
              : undefined
          }
        >
          <Plus className="size-4" />
          {t("ui.add")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        className="w-80 rounded-[28px] border-0 bg-surface p-2"
      >
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {t("ui.choose")}
        </p>
        {available.map((type) => {
          const Icon = mechanicIcons[type];
          return (
            <button
              key={type}
              type="button"
              className="flex w-full items-center gap-3 rounded-[28px] p-3 text-left text-sm hover:bg-surface-raised"
              onClick={() => addPreset(type)}
            >
              <Icon className="size-5 text-primary" />
              <span>{displayName(type)}</span>
            </button>
          );
        })}
      </PopoverContent>
    </Popover>
  );
  return (
    <section className="flex min-h-0 flex-1 flex-col gap-4 rounded-[28px] bg-surface p-4 sm:p-5 lg:overflow-y-auto">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <FlaskConical className="size-6 text-primary" />
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">{t("ui.mechanics")}</h2>
              <span
                className="grid size-5 place-items-center"
                role="status"
                aria-label={
                  verifying ? t("ui.checking") : undefined
                }
              >
                {verifying && (
                  <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                )}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("ui.intro")}
            </p>
          </div>
        </div>
        {add("header")}
      </header>
      {(draft.stale || draft.error) && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[28px] bg-status-warning/10 p-4 text-sm"
        >
          <span>
            {draft.stale
              ? t("ui.stale")
              : draft.error}
          </span>
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || draft.loading}
            onClick={() => void draft.revalidate()}
          >
            {t("ui.revalidate")}
          </Button>
        </div>
      )}
      {draft.diagnostics
        .filter((issue) => !issue.path.startsWith("presets."))
        .map((issue) => (
          <p
            key={`${issue.path}:${issue.code}`}
            role="alert"
            className="rounded-[28px] bg-destructive/10 p-4 text-sm text-destructive-text"
          >
            {issue.message}
          </p>
        ))}
      <SkeletonReveal
        loading={draft.loading && !draft.catalog}
        className="min-h-0 flex-1 grid-rows-[minmax(0,1fr)] [&>*]:min-h-0 [&>.t-skel-content]:flex [&>.t-skel-content]:flex-col"
        skeleton={
        <div
          aria-label={t("ui.loadingAria")}
          className="grid min-h-96 gap-4 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.6fr)]"
        >
          <div className="space-y-3 rounded-[28px] bg-surface-raised p-4">
            <Skeleton className="mb-5 h-4 w-40" />
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-24 rounded-[28px]" />
            ))}
          </div>
          <div className="space-y-5 rounded-[28px] bg-surface-raised p-5">
            <Skeleton className="h-6 w-48" />
            <Skeleton className="h-20 rounded-[28px]" />
            <div className="grid grid-cols-2 gap-4">
              <Skeleton className="h-20 rounded-[28px]" />
              <Skeleton className="h-20 rounded-[28px]" />
            </div>
            <Skeleton className="h-20 rounded-[28px]" />
          </div>
        </div>
        }
      >
      {!active ? (
        <MechanicEmptyState add={add("empty")} t={t} />
      ) : (
        <div className="grid min-h-0 items-start gap-4 lg:flex-1 lg:items-stretch lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.6fr)]">
          <MechanicList active={active} draft={draft} add={add("list")} selection={selection} />
          <div className="flex min-w-0 flex-col gap-3 rounded-[28px] bg-surface-raised p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-semibold">
                  {displayName(active.type)}
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t(`descriptions.${active.type}`)}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                disabled={
                  disabled ||
                  (active.type === "base-attack" && draft.baseAttackConflict)
                }
                onClick={remove}
              >
                <Trash2 className="size-4" />
                {t("ui.remove")}
              </Button>
            </div>
            <section className="rounded-[28px] bg-surface p-4">
              <SectionHeading
                icon={Zap}
                title={t("ui.activation")}
                subtitle={t("ui.activationHint")}
              />
              <p className="mt-3 text-sm">{t(`triggers.${active.type}`)}</p>
              {[
                "lightning",
                "explosive-projectile",
                "charged-thrust",
                "harvest-replant",
              ].includes(active.type) &&
                draft.presets.filter((preset) =>
                  [
                    "lightning",
                    "explosive-projectile",
                    "charged-thrust",
                    "harvest-replant",
                  ].includes(preset.type),
                ).length > 1 && (
                  <p className="mt-3 text-xs text-status-warning">
                    {t("ui.sharedRightClick")}
                  </p>
                )}
            </section>
            <fieldset
              disabled={disabled}
              className="grid gap-3 rounded-[28px] bg-surface p-4 disabled:opacity-60"
            >
              <legend className="sr-only">{t("ui.behavior")}</legend>
              <SectionHeading
                icon={Settings2}
                title={t("ui.behavior")}
                subtitle={t("ui.behaviorHint")}
              />
              {active.type === "lightning" && <LightningFields active={active} disabled={disabled} selection={selection} />}

              {active.type === "explosive-projectile" && <ExplosiveProjectileFields disabled={disabled} active={active} selection={selection} />}

              {active.type === "base-attack" && <BaseAttackFields disabled={disabled} draft={draft} material={material} selection={selection} />}

              {active.type === "lifeleech" && <LifeleechFields active={active} selection={selection} />}

              {active.type === "hit-effect" && <HitEffectFields disabled={disabled} active={active} selection={selection} />}

              {active.type === "hit-knockback" && <HitKnockbackFields active={active} selection={selection} />}

              {active.type === "bleeding" && <BleedingFields active={active} selection={selection} />}

              {active.type === "combo" && <ComboFields active={active} selection={selection} />}

              {active.type === "area-mining" && <AreaMiningFields active={active} disabled={disabled} selection={selection} />}

              {active.type === "harvest-replant" && <HarvestReplantFields active={active} disabled={disabled} selection={selection} />}
            </fieldset>
            {active.type !== "base-attack" && (
              <fieldset
                disabled={disabled}
                className="rounded-[28px] bg-surface p-4 disabled:opacity-60"
              >
                <legend className="sr-only">{t("ui.costs")}</legend>
                <SectionHeading
                  icon={Clock3}
                  title={t("ui.costs")}
                  subtitle={t("ui.costsHint")}
                />
                <div className="mt-3 grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                  <Numeric
                    label={t("form.cooldown")}
                    value={active.cooldownSeconds}
                    min={0}
                    max={3600}
                    step={0.05}
                    onChange={(cooldownSeconds) =>
                      update({ ...active, cooldownSeconds })
                    }
                  />
                  <p className="pb-3 text-xs text-muted-foreground">
                    {active.type === "charged-thrust"
                      ? t("form.cooldownCharged")
                      : active.type === "combo"
                        ? t("form.cooldownCombo")
                        : t("form.cooldownDefault")}
                  </p>
                </div>
              </fieldset>
            )}
            {issues.length > 0 && (
              <ul role="alert" className="space-y-1 text-sm text-destructive-text">
                {issues.map((issue) => (
                  <li key={`${issue.path}:${issue.code}`}>
                    {t.has(`fieldNames.${issue.path.split(".").at(-1) ?? ""}` as never)
                      ? `${t(`fieldNames.${issue.path.split(".").at(-1) ?? ""}` as never)}: `
                      : ""}
                    {issue.message}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-start gap-2.5 rounded-[28px] bg-overlay px-4 py-3 text-xs leading-relaxed text-muted-foreground">
              <Info className="mt-0.5 size-4 shrink-0" />
              <p>
                {active.type === "base-attack"
                  ? t("form.publishNote")
                  : mechanicSummary(active, t, number)}
              </p>
            </div>
          </div>
        </div>
      )}
      </SkeletonReveal>
    </section>
  );
}
