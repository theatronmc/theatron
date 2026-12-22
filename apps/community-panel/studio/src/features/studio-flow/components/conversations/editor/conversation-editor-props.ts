import { type ConversationDefinition } from "@apeyron-engineering/shared-types";
import { type NpcHeadImageValue } from "@/features/authoring-kernel/public";
import type { FlowDestinationOption } from "@/features/studio-flow/components/flow/scoped/scoped-flow-model";
import type {
  StoryAuthoringResource,
  StoryResourceCreationRequest,
} from "@/features/studio-flow/components/story/story-authoring-model";

export interface ConversationEditorProps {
  serverId: string;
  conversation: ConversationDefinition;
  npcName: string;
  npcHead: NpcHeadImageValue | null;
  destinations?: FlowDestinationOption[];
  storyResources?: StoryAuthoringResource[];
  onRequestStoryResource?: (request: StoryResourceCreationRequest) => void;
  onChange: (conversation: ConversationDefinition) => void;
  onImportFile: (file: File) => Promise<void>;
}
