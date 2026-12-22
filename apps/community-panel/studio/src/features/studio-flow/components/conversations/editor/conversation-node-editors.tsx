import type { RefObject } from "react";
import dynamic from "next/dynamic";
import { CornerDownLeft } from "lucide-react";
import {
  CONVERSATION_MAX_REPLY_TEXT_LENGTH,
  STORY_TEXT_CONTEXT,
  type ConversationDefinition,
  type ConversationNode,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PlayerActionConfigFields } from "@/features/studio-flow/components/flow/scoped/fields/player-action-config-fields";
import { NpcGestureFields } from "@/features/studio-flow/components/flow/npc-gesture-fields";
import { FlowNodeLockGate } from "@/features/studio-flow/components/flow/flow-node-lock-gate";
import {
  updateConversationNodeText,
  updateConversationMessageText,
  updateConversationAction,
} from "@/features/studio-flow/components/conversations/conversation-editor-model";
import {
  isConversationPlaceholderToken,
  textareaOffsetFromPoint,
} from "@/features/studio-flow/components/conversations/conversation-placeholders";
import { PlaceholderChips } from "@/features/studio-flow/components/flow/placeholder-chips";
import { StoryTextField } from "@/features/studio-flow/components/flow/story-text-field";
import { FlowConditionFields } from "@/features/studio-flow/components/flow/flow-condition-fields";
import { StoryVariableMutationEditor } from "@/features/studio-flow/components/story/story-variable-mutation-editor";
import { PlaceholderIssues } from "./nodes/conversation-graph-node";
import type { ConversationEditorProps } from "./conversation-editor-props";
import type { EditorT } from "./conversation-graph-model";
import type { useConversationControlState } from "./use-conversation-control-state";

const ConversationTextEditor = dynamic(
  () =>
    import("@/features/studio-flow/components/conversations/conversation-text-editor").then(
      (module) => module.ConversationTextEditor,
    ),
  { loading: () => <Skeleton className="min-h-32 w-full" /> },
);

type ConversationChange = (conversation: ConversationDefinition) => void;
type EditingNode<Kind extends ConversationNode["kind"]> = Extract<ConversationNode, { kind: Kind }>;

function ConditionEditor({
  editingNode,
  conversation,
  storyResources,
  onRequestStoryResource,
  onChange,
}: Readonly<{
  editingNode: EditingNode<"condition" | "predicate">;
  conversation: ConversationDefinition;
  storyResources: NonNullable<ConversationEditorProps["storyResources"]>;
  onRequestStoryResource: ConversationEditorProps["onRequestStoryResource"];
  onChange: ConversationChange;
}>) {
  return (
    <FlowConditionFields
      value={editingNode.condition}
      resources={storyResources}
      onCreateResource={onRequestStoryResource}
      onChange={(condition) =>
        onChange({
          ...conversation,
          nodes: conversation.nodes.map((node) => (node.id === editingNode.id ? { ...editingNode, condition } : node)),
        })
      }
    />
  );
}

function ActionEditor({
  editingNode,
  conversation,
  serverId,
  destinations,
  storyResources,
  onRequestStoryResource,
  onChange,
}: Readonly<{
  editingNode: EditingNode<"action">;
  conversation: ConversationDefinition;
  serverId: string;
  destinations: NonNullable<ConversationEditorProps["destinations"]>;
  storyResources: NonNullable<ConversationEditorProps["storyResources"]>;
  onRequestStoryResource: ConversationEditorProps["onRequestStoryResource"];
  onChange: ConversationChange;
}>) {
  if (editingNode.actionType === "action.variable-set") {
    return (
      <StoryVariableMutationEditor
        key={editingNode.id}
        config={editingNode.config}
        resources={storyResources}
        onCreateResource={onRequestStoryResource}
        onChange={(config) => onChange(updateConversationAction(conversation, editingNode.id, config))}
      />
    );
  }
  if (editingNode.actionType === "action.npc-gesture") {
    return (
      <FlowNodeLockGate nodeType={editingNode.actionType}>
        <NpcGestureFields
          conversation
          config={editingNode.config}
          onChange={(config) => onChange(updateConversationAction(conversation, editingNode.id, config))}
        />
      </FlowNodeLockGate>
    );
  }
  return (
    <PlayerActionConfigFields
      serverId={serverId}
      actionType={editingNode.actionType}
      config={editingNode.config}
      destinations={destinations}
      onChange={(config) => onChange(updateConversationAction(conversation, editingNode.id, config))}
    />
  );
}

function MessageEditor({
  editingNode,
  conversation,
  t,
  closeEditor,
  onChange,
}: Readonly<{
  editingNode: EditingNode<"message">;
  conversation: ConversationDefinition;
  t: EditorT;
  closeEditor: () => void;
  onChange: ConversationChange;
}>) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <ConversationTextEditor
        key={editingNode.id}
        value={editingNode.text}
        onChange={(text) => onChange(updateConversationMessageText(conversation, editingNode.id, text))}
      />
      <PlaceholderIssues node={editingNode} />
      <div className="flex shrink-0 justify-end px-1">
        <Button type="button" aria-label={t("confirmText")} className="rounded-[28px]" onClick={closeEditor}>
          <CornerDownLeft className="size-4" /> {t("confirm")}
        </Button>
      </div>
    </div>
  );
}

function ReplyEditor({
  editingNode,
  conversation,
  t,
  closeEditor,
  onChange,
  replyFieldRef,
  placeholderChips,
  insertReplyPlaceholder,
}: Readonly<{
  editingNode: EditingNode<"reply">;
  conversation: ConversationDefinition;
  t: EditorT;
  closeEditor: () => void;
  onChange: ConversationChange;
  replyFieldRef: RefObject<HTMLTextAreaElement | null>;
  placeholderChips: ReturnType<typeof useConversationControlState>["placeholderChips"];
  insertReplyPlaceholder: (token: string, at?: number | null) => void;
}>) {
  return (
    <div className="space-y-4">
      <div className="relative">
        <StoryTextField
          multiline
          context={STORY_TEXT_CONTEXT.conversation}
          validate={false}
          ref={replyFieldRef}
          value={editingNode.text}
          rows={9}
          maxLength={CONVERSATION_MAX_REPLY_TEXT_LENGTH}
          className="min-h-60 pr-16"
          placeholder={t("replyPlaceholder")}
          onChange={(event) => onChange(updateConversationNodeText(conversation, editingNode.id, event.target.value))}
          onDrop={(event) => {
            const token = event.dataTransfer.getData("text/plain");
            if (!isConversationPlaceholderToken(token)) return;
            event.preventDefault();
            event.stopPropagation();
            insertReplyPlaceholder(token, textareaOffsetFromPoint(event.currentTarget, event.clientX, event.clientY));
          }}
          onDragOver={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey) return;
            event.preventDefault();
            closeEditor();
          }}
        />
        <Button
          type="button"
          size="icon"
          aria-label={t("confirmText")}
          className="absolute right-3 bottom-3 size-10 rounded-full shadow-lg"
          onClick={closeEditor}
        >
          <CornerDownLeft className="size-4" />
        </Button>
      </div>
      <PlaceholderChips title={t("placeholders")} placeholders={placeholderChips} onInsert={insertReplyPlaceholder} />
      <PlaceholderIssues node={editingNode} />
    </div>
  );
}

export interface ConversationNodeEditorBodyProps {
  editingNode: ConversationNode;
  conversation: ConversationDefinition;
  serverId: string;
  destinations: NonNullable<ConversationEditorProps["destinations"]>;
  storyResources: NonNullable<ConversationEditorProps["storyResources"]>;
  onRequestStoryResource: ConversationEditorProps["onRequestStoryResource"];
  onChange: ConversationChange;
  closeEditor: () => void;
  t: EditorT;
  replyFieldRef: RefObject<HTMLTextAreaElement | null>;
  placeholderChips: ReturnType<typeof useConversationControlState>["placeholderChips"];
  insertReplyPlaceholder: (token: string, at?: number | null) => void;
}

export function ConversationNodeEditorBody({
  editingNode,
  conversation,
  serverId,
  destinations,
  storyResources,
  onRequestStoryResource,
  onChange,
  closeEditor,
  t,
  replyFieldRef,
  placeholderChips,
  insertReplyPlaceholder,
}: Readonly<ConversationNodeEditorBodyProps>) {
  switch (editingNode.kind) {
    case "condition":
    case "predicate":
      return (
        <ConditionEditor
          editingNode={editingNode}
          conversation={conversation}
          storyResources={storyResources}
          onRequestStoryResource={onRequestStoryResource}
          onChange={onChange}
        />
      );
    case "action":
      return (
        <ActionEditor
          editingNode={editingNode}
          conversation={conversation}
          serverId={serverId}
          destinations={destinations}
          storyResources={storyResources}
          onRequestStoryResource={onRequestStoryResource}
          onChange={onChange}
        />
      );
    case "message":
      return (
        <MessageEditor
          editingNode={editingNode}
          conversation={conversation}
          t={t}
          closeEditor={closeEditor}
          onChange={onChange}
        />
      );
    case "reply":
      return (
        <ReplyEditor
          editingNode={editingNode}
          conversation={conversation}
          t={t}
          closeEditor={closeEditor}
          onChange={onChange}
          replyFieldRef={replyFieldRef}
          placeholderChips={placeholderChips}
          insertReplyPlaceholder={insertReplyPlaceholder}
        />
      );
  }
}
