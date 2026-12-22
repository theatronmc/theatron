"use client";

import { useTranslations } from "next-intl";
import { Info } from "lucide-react";
import type { ObjectiveType } from "./quest-editor-model";
import { OBJECTIVE_CHOICES } from "./quest-objective-model";

export function QuestObjectiveTypeChooser({ onChoose }: Readonly<{ onChoose: (type: ObjectiveType) => void }>) {
  const t = useTranslations("QuestObjectiveInspector");
  return (
    <div className="space-y-4" aria-label={t("addAria")}>
      <div className="grid grid-cols-1 gap-3 min-[390px]:grid-cols-2">
        {OBJECTIVE_CHOICES.map(({ type, icon: Icon, tone }) => (
          <button
            key={type}
            type="button"
            className="bg-surface-raised/60 hover:bg-surface-raised focus-visible:ring-primary/60 flex min-h-36 flex-col items-start justify-center gap-3 rounded-md p-4 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none"
            onClick={() => onChoose(type)}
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
  );
}
