"use client";

import { useTranslations } from "next-intl";
import { STORY_TEXT_CONTEXT, type FlowPageBody, type FlowPageNode } from "@apeyron-engineering/shared-types";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { QuestObjectiveSequenceFields } from "@/features/studio-flow/components/flow/quest-objective-sequence-fields";
import { QuestSidebarFormatFields } from "@/features/studio-flow/components/flow/quest-sidebar-format-fields";
import { withNodeConfig, withNodeConfigPatch } from "@/features/studio-flow/components/flow/canvas/canvas-page-edits";

interface CanvasInspectorQuestSectionsProps {
  page: FlowPageBody;
  allPages: FlowPageBody[];
  node: FlowPageNode;
  onChange: (page: FlowPageBody) => boolean;
  onOpenNode?: (pageId: string, nodeId: string) => void;
  onReorderObjective?: (nodeId: string, position: number) => void | Promise<void>;
}

export function CanvasInspectorQuestSections({
  page,
  allPages,
  node,
  onChange,
  onOpenNode,
  onReorderObjective,
}: Readonly<CanvasInspectorQuestSectionsProps>) {
  const t = useTranslations("FlowCanvas");
  const textFields = [
    ["title", t("questTitle"), 128],
    ["completionDisplay", t("completionText"), 256],
  ] as const;

  return (
    <div className="space-y-3">
      {textFields.map(([field, label, maxLength]) => (
        <label key={field} className="grid gap-1 text-xs font-medium">
          {label}
          <StoryTextField
            context={STORY_TEXT_CONTEXT["quest-title"]}
            aria-label={label}
            maxLength={maxLength}
            value={String(node.config[field] ?? "")}
            onInput={(event) => {
              const value = event.currentTarget.value;
              onChange(
                withNodeConfigPatch(page, node.id, {
                  [field]: value,
                  ...(field === "title" ? { label: value.trim() || t("newQuest") } : {}),
                }),
              );
            }}
          />
        </label>
      ))}
      <QuestObjectiveSequenceFields
        quest={node}
        pages={allPages}
        onOpen={onOpenNode}
        onReorder={onReorderObjective}
        onModeChange={(objectiveMode) => onChange(withNodeConfigPatch(page, node.id, { objectiveMode }))}
      />
      <QuestSidebarFormatFields
        title={String(node.config.title ?? "")}
        value={node.config.sidebarFormat}
        onChange={(sidebarFormat) => {
          const config = { ...node.config };
          if (sidebarFormat) config.sidebarFormat = sidebarFormat;
          else delete config.sidebarFormat;
          onChange(withNodeConfig(page, node.id, config));
        }}
      />
    </div>
  );
}
