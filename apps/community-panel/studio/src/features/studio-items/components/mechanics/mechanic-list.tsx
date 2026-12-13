import { cn } from "@/components/ui/utils";
import type { ReactNode } from "react";
import { type Draft } from "@/features/studio-items/components/mechanics/mechanic-types";
import { type MechanicSelection } from "@/features/studio-items/components/mechanics/use-mechanic-selection";
import { mechanicIcons } from "@/features/studio-items/components/mechanics/mechanic-icons";
import { presetBadges } from "@/features/studio-items/components/mechanics/mechanic-summary";

export function MechanicList({ active, draft, add, selection }: {
  active: NonNullable<MechanicSelection["active"]>;
  draft: Draft;
  add: ReactNode;
  selection: Pick<MechanicSelection, "t" | "entries" | "setSelected" | "displayName" | "number" | "attackCone">;
}) {
  const { t, entries, setSelected, displayName, number, attackCone } = selection;

  return (
          <aside className="rounded-[28px] bg-surface-raised p-3">
            <h3 className="px-3 py-2 text-sm font-semibold">
              {t("ui.configured", { count: entries.length })}
            </h3>
            <div className="grid gap-2">
              {entries.map((preset) => {
                const index =
                  preset.type === "base-attack"
                    ? -1
                    : draft.presets.indexOf(preset);
                const Icon = mechanicIcons[preset.type];
                const invalid = draft.diagnostics.some(
                  (issue) =>
                    (preset.type === "base-attack" &&
                      issue.path.startsWith("baseAttack")) ||
                    issue.path === `presets.${index}` ||
                    issue.path.startsWith(`presets.${index}.`),
                );
                return (
                  <button
                    key={preset.type}
                    type="button"
                    aria-pressed={active.type === preset.type}
                    onClick={() => setSelected(preset.type)}
                    className={cn(
                      "flex gap-3 rounded-[28px] p-4 text-left transition-colors",
                      active.type === preset.type
                        ? "bg-primary/10"
                        : "bg-surface hover:bg-overlay",
                    )}
                  >
                    <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">
                        {displayName(preset.type)}
                      </span>
                      <span
                        className="mt-1 block truncate text-xs text-muted-foreground"
                        title={t(`descriptions.${preset.type}`)}
                      >
                        {t(`descriptions.${preset.type}`)}
                      </span>
                      <span className="mt-3 flex flex-wrap gap-1.5">
                        {(preset.type === "base-attack"
                          ? [
                              ...(draft.baseAttackConflict ? [t("badges.advancedSetup")]
                                : draft.baseAttack ? [t("badges.hearts", { n: number(draft.baseAttack.damageHearts) }), t("badges.attacksPerSecond", { n: number(draft.baseAttack.attackSpeed) })]
                                  : [t("badges.inherited")]),
                              attackCone ? t("names.cone") : t("badges.singleStrike"),
                              t("badges.mainHand"),
                            ]
                          : presetBadges(preset, t, number)
                        ).map((badge) => (
                          <span
                            key={badge}
                            className="rounded-full bg-overlay px-2 py-1 text-[11px] font-medium text-muted-foreground"
                          >
                            {badge}
                          </span>
                        ))}
                      </span>
                      {invalid && (
                        <span className="mt-2 block text-xs text-destructive-text">
                          {t("ui.needsFixing")}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
            {add}
          </aside>
  );
}
