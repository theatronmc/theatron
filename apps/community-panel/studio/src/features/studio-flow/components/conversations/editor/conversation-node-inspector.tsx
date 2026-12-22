import { useEffect, type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { GitBranch, CornerDownLeft, X } from "lucide-react";
import {
  CONVERSATION_MAX_REPLY_TEXT_LENGTH,
  STORY_TEXT_CONTEXT,
  type ConversationNode,
} from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";
import { PlayerActionConfigFields } from "@/features/studio-flow/components/flow/scoped/fields/player-action-config-fields";
import { NpcGestureFields } from "@/features/studio-flow/components/flow/npc-gesture-fields";
import { FlowNodeLockGate } from "@/features/studio-flow/components/flow/flow-node-lock-gate";
import { PLAYER_ACTION_ICON } from "@/features/studio-flow/components/conversations/conversation-action-catalog";
import {
  updateConversationNodeText,
  updateConversationMessageText,
  updateConversationAction,
} from "@/features/studio-flow/components/conversations/conversation-editor-model";
import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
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
import { conversationNodeEditorTitle } from "./conversation-graph-model";
import type { useConversationControlState } from "./use-conversation-control-state";

const ConversationTextEditor = dynamic(
  () =>
    import("@/features/studio-flow/components/conversations/conversation-text-editor").then(
      (module) => module.ConversationTextEditor,
    ),
  { loading: () => <Skeleton className="min-h-32 w-full" /> },
);

export function ConversationNodeInspector({
  serverId,
  conversation,
  editingNode,
  destinations,
  storyResources,
  onRequestStoryResource,
  onChange,
  closeEditor,
  replyFieldRef,
  t,
  actions,
  placeholderChips,
}: Pick<ConversationEditorProps, "serverId" | "onRequestStoryResource" | "onChange"> &
  Pick<ReturnType<typeof useConversationControlState>, "conversation" | "t" | "actions" | "placeholderChips"> & {
    editingNode: ConversationNode | null;
    destinations: NonNullable<ConversationEditorProps["destinations"]>;
    storyResources: NonNullable<ConversationEditorProps["storyResources"]>;
    closeEditor: () => void;
    replyFieldRef: RefObject<HTMLTextAreaElement | null>;
  }) {
  const insertReplyPlaceholder = (token: string, at: number | null = null) => {
    const node = editingNode;
    if (node?.kind !== "reply") return;
    const field = replyFieldRef.current;
    const start = at ?? field?.selectionStart ?? node.text.length;
    const end = at ?? field?.selectionEnd ?? start;
    const next = `${node.text.slice(0, start)}${token}${node.text.slice(end)}`;
    if (next.length > CONVERSATION_MAX_REPLY_TEXT_LENGTH) return;
    onChange(updateConversationNodeText(conversation, node.id, next));
    requestAnimationFrame(() => {
      field?.focus();
      field?.setSelectionRange(start + token.length, start + token.length);
    });
  };
  const editingReplyId = editingNode?.kind === "reply" ? editingNode.id : null;
  useEffect(() => {
    if (editingReplyId !== null) replyFieldRef.current?.focus();
  }, [editingReplyId, replyFieldRef]);
  const EditingActionIcon =
    editingNode?.kind === "action"
      ? PLAYER_ACTION_ICON[editingNode.actionType]
      : editingNode?.kind === "condition"
        ? GitBranch
        : null;

  return typeof document !== "undefined"
    ? createPortal(
        <AnimatePresence>
          {editingNode ? (
            <MotionConfig reducedMotion="user">
              <motion.div
                className="fixed inset-0 z-[100] grid place-items-center bg-background/70 p-4 backdrop-blur-sm"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onMouseDown={closeEditor}
              >
                <motion.section
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="conversation-node-title"
                  className={cn(
                    "glass max-h-[calc(100dvh-2rem)] w-full rounded-[28px] p-5 shadow-float sm:p-6",
                    editingNode.kind === "message"
                      ? "flex h-[min(800px,calc(100dvh-2rem))] max-w-5xl flex-col overflow-hidden"
                      : editingNode.kind === "reply"
                        ? "max-w-lg overflow-y-auto"
                        : "max-w-md overflow-y-auto",
                  )}
                  initial={{ opacity: 0, y: 18, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 18, scale: 0.97 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <div className="mb-5 flex shrink-0 items-center gap-3 px-1">
                    {EditingActionIcon ? (
                      <span className="grid size-10 shrink-0 place-items-center rounded-xs bg-primary/10 text-primary">
                        <EditingActionIcon className="size-5" aria-hidden />
                      </span>
                    ) : null}
                    <div className="min-w-0 flex-1">
                      <h2 id="conversation-node-title" className="text-xl font-semibold tracking-tight">
                        {conversationNodeEditorTitle(t, actions, editingNode)}
                      </h2>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="rounded-full"
                      aria-label={t("close")}
                      onClick={closeEditor}
                    >
                      <X className="size-4" />
                    </Button>
                  </div>
                  {editingNode.kind === "condition" || editingNode.kind === "predicate" ? (
                    <FlowConditionFields
                      value={editingNode.condition}
                      resources={storyResources}
                      onCreateResource={onRequestStoryResource}
                      onChange={(condition) =>
                        onChange({
                          ...conversation,
                          nodes: conversation.nodes.map((node) =>
                            node.id === editingNode.id ? { ...editingNode, condition } : node,
                          ),
                        })
                      }
                    />
                  ) : editingNode.kind === "action" ? (
                    editingNode.actionType === "action.variable-set" ? (
                      <StoryVariableMutationEditor
                        key={editingNode.id}
                        config={editingNode.config}
                        resources={storyResources}
                        onCreateResource={onRequestStoryResource}
                        onChange={(config) => onChange(updateConversationAction(conversation, editingNode.id, config))}
                      />
                    ) : editingNode.actionType === "action.npc-gesture" ? (
                      <FlowNodeLockGate nodeType={editingNode.actionType}>
                        <NpcGestureFields
                          conversation
                          config={editingNode.config}
                          onChange={(config) =>
                            onChange(updateConversationAction(conversation, editingNode.id, config))
                          }
                        />
                      </FlowNodeLockGate>
                    ) : (
                      <PlayerActionConfigFields
                        serverId={serverId}
                        actionType={editingNode.actionType}
                        config={editingNode.config}
                        destinations={destinations}
                        onChange={(config) => onChange(updateConversationAction(conversation, editingNode.id, config))}
                      />
                    )
                  ) : editingNode.kind === "message" ? (
                    <div className="flex min-h-0 flex-1 flex-col gap-4">
                      <ConversationTextEditor
                        key={editingNode.id}
                        value={editingNode.text}
                        onChange={(text) => onChange(updateConversationMessageText(conversation, editingNode.id, text))}
                      />
                      <PlaceholderIssues node={editingNode} />
                      <div className="flex shrink-0 justify-end px-1">
                        <Button
                          type="button"
                          aria-label={t("confirmText")}
                          className="rounded-[28px]"
                          onClick={closeEditor}
                        >
                          <CornerDownLeft className="size-4" /> {t("confirm")}
                        </Button>
                      </div>
                    </div>
                  ) : (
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
                          onChange={(event) =>
                            onChange(updateConversationNodeText(conversation, editingNode.id, event.target.value))
                          }
                          onDrop={(event) => {
                            const token = event.dataTransfer.getData("text/plain");
                            if (!isConversationPlaceholderToken(token)) return;
                            event.preventDefault();
                            event.stopPropagation();
                            insertReplyPlaceholder(
                              token,
                              textareaOffsetFromPoint(event.currentTarget, event.clientX, event.clientY),
                            );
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
                      <PlaceholderChips
                        title={t("placeholders")}
                        placeholders={placeholderChips}
                        onInsert={insertReplyPlaceholder}
                      />
                      <PlaceholderIssues node={editingNode} />
                    </div>
                  )}
                </motion.section>
              </motion.div>
            </MotionConfig>
          ) : null}
        </AnimatePresence>,
        document.body,
      )
    : null;
}
