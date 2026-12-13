import type { FlowBookAuthoringSession } from "@/features/studio-flow/session/flow-book-authoring-session";
import type { PendingStoryResource } from "@/features/studio-flow/components/story/story-context-resource-creator";

export interface FlowBookWorkspaceProps {
  session: FlowBookAuthoringSession;
  serverId: string;
  onSelectPage?: (
    pageId: string,
    options?: { staged?: boolean; nodeId?: string },
  ) => unknown;
  onSave?: () => void | Promise<void>;
  onReload?: () => void | Promise<void>;
  focusNodeId?: string;
  pendingStoryResources?: PendingStoryResource[];
  onStageStoryResource?: (resource: PendingStoryResource) => void;
  onDiscardCurrentPage?: () => void;
}

export type FlowBookState = ReturnType<FlowBookAuthoringSession["getState"]>;
