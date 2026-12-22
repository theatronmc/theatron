"use client";

import { useTranslations } from "next-intl";
import {
  DEFAULT_GOAL,
  POPULATION_GENERIC_NAME_DEFAULT,
  POPULATION_GENERIC_NAME_MAX,
} from "@apeyron-engineering/shared-types";
import { Input } from "@/components/ui/input";
import { NpcGoalPanel, readGoal } from "@/features/authoring-kernel/public";

export function CrowdForm({
  config,
  population,
  onChange,
}: Readonly<{
  config: Record<string, unknown>;
  population: { region: string; module: string } | null;
  onChange: (patch: Partial<Record<"genericName" | "goal" | "inhabitants", unknown>>) => void;
}>) {
  const t = useTranslations("FlowCanvasNpc");
  const profiles = Array.isArray(config.inhabitants) ? config.inhabitants.length : 0;
  return (
    <div className="space-y-5">
      <label className="block space-y-2">
        <span className="text-muted-foreground text-xs">{t("crowdSharedName")}</span>
        <Input
          value={typeof config.genericName === "string" ? config.genericName : ""}
          maxLength={POPULATION_GENERIC_NAME_MAX}
          placeholder={POPULATION_GENERIC_NAME_DEFAULT}
          onChange={(event) => {
            const name = event.target.value.slice(0, POPULATION_GENERIC_NAME_MAX);
            onChange({ genericName: name.trim() ? name : undefined });
          }}
        />
      </label>
      <NpcGoalPanel
        bare
        title={t("crowdBehavior")}
        allowInherit={false}
        goal={readGoal(config.goal) ?? DEFAULT_GOAL}
        crowdGoal={DEFAULT_GOAL}
        onChange={(goal) => onChange({ goal })}
      />
      <div>
        <p className="text-muted-foreground text-xs">{t("crowdWhere")}</p>
        <p className="mt-1 text-sm">
          {population ? `${population.region} · ${population.module}` : t("crowdNoPopulation")}
        </p>
      </div>
      <p className="text-muted-foreground text-sm">{t("crowdProfiles", { count: profiles })}</p>
    </div>
  );
}
