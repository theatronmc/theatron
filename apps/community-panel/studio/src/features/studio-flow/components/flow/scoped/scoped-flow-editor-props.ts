import { type FlowVocabulary, type ScopedFlow } from "@apeyron-engineering/shared-types";
import type { StoryAuthoringResource } from "@/features/studio-flow/components/story/story-authoring-model";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";
import type { FlowDestinationOption } from "./scoped-flow-model";

export interface ScopedFlowEditorProps {
  serverId: string;
  /** Defines valid node types, protected starts, placeholders, and External Values. */
  vocabulary: FlowVocabulary;
  flow: ScopedFlow;
  destinations?: FlowDestinationOption[];
  storyResources?: StoryAuthoringResource[];
  onCreateStoryResource?: (resource: PendingStoryResource) => void;
  onChange: (flow: ScopedFlow) => void;
}
