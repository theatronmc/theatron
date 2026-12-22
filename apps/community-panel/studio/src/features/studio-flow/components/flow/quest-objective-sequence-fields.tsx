"use client";
import { useState } from "react";
import { useTranslations } from "next-intl";
import {
  orderedQuestObjectives,
  smartObjectiveType,
  type FlowPageBody,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import { QuestObjectiveModeTabs } from "@/features/studio-flow/components/quests/quest-objective-mode-tabs";
import { Button } from "@/components/ui/button";
import { CheckCircle2, ChevronDown, ChevronUp, MapPin, MessageCircle, Swords } from "lucide-react";

const ICON: Record<string, typeof CheckCircle2> = {
  condition: CheckCircle2,
  "kill-entity": Swords,
  "interact-npc": MessageCircle,
  "reach-location": MapPin,
};

export function QuestObjectiveSequenceFields({
  quest,
  pages,
  onModeChange,
  onReorder,
  onOpen,
}: Readonly<{
  quest: FlowPageNode;
  pages: FlowPageBody[];
  onModeChange: (mode: "any-order" | "sequential") => void;
  onReorder?: (nodeId: string, position: number) => void;
  onOpen?: (pageId: string, nodeId: string) => void;
}>) {
  const t = useTranslations("FlowInspectorQuest");
  const [dragged, setDragged] = useState<string | null>(null);
  const objectives = orderedQuestObjectives(pages, quest.id);
  const sequential = quest.config.objectiveMode === "sequential";
  return (
    <section className="space-y-3" aria-label={t("objectiveSequence")}>
      <QuestObjectiveModeTabs fullWidth value={sequential ? "sequential" : "any-order"} onChange={onModeChange} />
      <ol className="flex flex-col gap-2">
        {objectives.map((objective, index) => {
          const Icon = ICON[smartObjectiveType(objective.nodeType) ?? "condition"] ?? CheckCircle2;
          return (
            <li
              key={objective.id}
              draggable={!!onReorder}
              onDragStart={() => setDragged(objective.id)}
              onDragEnd={() => setDragged(null)}
              onDragOver={(event) => {
                if (dragged) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (dragged) onReorder?.(dragged, index);
                setDragged(null);
              }}
              className="bg-surface-raised/60 flex min-h-16 items-center gap-3 rounded-sm p-3"
            >
              {sequential ? (
                <span className="text-primary/75 w-6 shrink-0 text-center text-sm font-semibold tabular-nums">
                  {String(index + 1).padStart(2, "0")}
                </span>
              ) : null}
              <span className="bg-primary/12 text-primary grid size-9 shrink-0 place-items-center rounded-xs">
                <Icon className="size-4" />
              </span>
              <button
                type="button"
                className="min-w-0 flex-1 text-left"
                onClick={() => {
                  const page = pages.find((page) => page.nodes.some((node) => node.id === objective.id));
                  if (page) onOpen?.(page.pageId, objective.id);
                }}
              >
                <strong className="block truncate text-sm">
                  {String(objective.config.name || objective.config.label)}
                </strong>
                <p className="text-muted-foreground truncate text-xs">
                  {String(objective.config.display || t("notConfigured"))}
                </p>
              </button>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("moveUp", { name: String(objective.config.name || objective.config.label) })}
                  disabled={!onReorder || index === 0}
                  onClick={() => onReorder?.(objective.id, index - 1)}
                >
                  <ChevronUp className="size-4" />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("moveDown", { name: String(objective.config.name || objective.config.label) })}
                  disabled={!onReorder || index === objectives.length - 1}
                  onClick={() => onReorder?.(objective.id, index + 1)}
                >
                  <ChevronDown className="size-4" />
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
