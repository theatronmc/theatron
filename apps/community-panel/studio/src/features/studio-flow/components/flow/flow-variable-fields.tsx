"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { StoryVariableMutationEditor } from "@/features/studio-flow/components/story/story-variable-mutation-editor";
import { StoryNodeStateCreator } from "@/features/studio-flow/components/story/story-node-state-creator";
import type {
  StoryAuthoringResource,
  StoryResourceCreationRequest,
} from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import type { FlowEventValue } from "./flow-value-field";

export function FlowVariableFields({
  config,
  resources,
  eventValues = [],
  onChange,
  onStage,
}: {
  config: Record<string, unknown>;
  resources: StoryAuthoringResource[];
  onChange: (config: Record<string, unknown>) => void;
  eventValues?: FlowEventValue[];
  onStage?: (resource: PendingStoryResource) => void;
}) {
  const t = useTranslations("FlowInspectorStory");
  const [request, setRequest] = useState<StoryResourceCreationRequest | null>(null);
  return request ? (
    <div className="space-y-3">
      <button type="button" className="text-primary text-sm" onClick={() => setRequest(null)}>
        {t("backToVariable")}
      </button>
      <StoryNodeStateCreator
        existing={resources}
        request={request}
        onCreate={(resource) => {
          request.useResource(resource);
          onStage?.(resource);
          setRequest(null);
        }}
      />
    </div>
  ) : (
    <StoryVariableMutationEditor
      config={config}
      resources={resources}
      eventValues={eventValues}
      onChange={onChange}
      onCreateResource={onStage ? setRequest : undefined}
    />
  );
}
