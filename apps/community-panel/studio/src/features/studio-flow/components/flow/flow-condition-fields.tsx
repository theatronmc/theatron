"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft } from "lucide-react";
import type { StoryCondition } from "@apeyron-engineering/shared-types";
import { GuidedQuestCondition } from "@/features/studio-flow/components/quests/quest-condition-inspector";
import {
  type StoryAuthoringResource,
  type StoryResourceCreationRequest,
} from "@/features/studio-flow/components/story/story-authoring-model";
import { StoryNodeStateCreator } from "@/features/studio-flow/components/story/story-node-state-creator";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";

export function FlowConditionFields({
  value,
  resources,
  allowExternal = true,
  onCreateResource,
  onStageResource,
  onChange,
}: Readonly<{
  allowExternal?: boolean;
  onCreateResource?: (request: StoryResourceCreationRequest) => void;
  value?: StoryCondition;
  resources: StoryAuthoringResource[];
  onStageResource?: (resource: PendingStoryResource) => void;
  onChange: (value: StoryCondition | undefined) => void;
}>) {
  const t = useTranslations("FlowInspectorStory");
  const [creationRequest, setCreationRequest] = useState<StoryResourceCreationRequest | null>(null);

  if (creationRequest)
    return (
      <div className="space-y-4">
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-sm transition-colors"
          onClick={() => setCreationRequest(null)}
        >
          <ChevronLeft className="size-4" /> {t("backToCondition")}
        </button>
        <StoryNodeStateCreator
          existing={resources}
          request={{ ...creationRequest, allowExternal: false }}
          onCreate={(resource) => {
            creationRequest.useResource(resource);
            onStageResource?.(resource);
            setCreationRequest(null);
          }}
        />
      </div>
    );

  return (
    <GuidedQuestCondition
      value={value}
      resources={resources}
      allowExternal={allowExternal}
      onCreateResource={onCreateResource ?? (onStageResource ? setCreationRequest : undefined)}
      onChange={onChange}
      complexTitle={t("advancedConditionTitle")}
      complexDescription={t("advancedConditionDescription")}
    />
  );
}
