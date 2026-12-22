import { type RefObject } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import { GitBranch, X } from "lucide-react";
import { type ConversationNode } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/utils";
import { PLAYER_ACTION_ICON } from "@/features/studio-flow/components/conversations/conversation-action-catalog";
import type { ConversationEditorProps } from "./conversation-editor-props";
import { conversationNodeEditorTitle } from "./conversation-graph-model";
import { ConversationNodeEditorBody } from "./conversation-node-editors";
import type { useConversationControlState } from "./use-conversation-control-state";
import { useReplyField } from "./use-reply-field";

function editorIconFor(node: ConversationNode) {
  if (node.kind === "action") return PLAYER_ACTION_ICON[node.actionType];
  return node.kind === "condition" ? GitBranch : null;
}

function editorDialogSizeClass(kind: ConversationNode["kind"]): string {
  if (kind === "message") return "flex h-[min(800px,calc(100dvh-2rem))] max-w-5xl flex-col overflow-hidden";
  return kind === "reply" ? "max-w-lg overflow-y-auto" : "max-w-md overflow-y-auto";
}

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
  const insertReplyPlaceholder = useReplyField({ editingNode, conversation, onChange, replyFieldRef });
  const EditingActionIcon = editingNode ? editorIconFor(editingNode) : null;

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
                    editorDialogSizeClass(editingNode.kind),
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
                  <ConversationNodeEditorBody
                    editingNode={editingNode}
                    conversation={conversation}
                    serverId={serverId}
                    destinations={destinations}
                    storyResources={storyResources}
                    onRequestStoryResource={onRequestStoryResource}
                    onChange={onChange}
                    closeEditor={closeEditor}
                    t={t}
                    replyFieldRef={replyFieldRef}
                    placeholderChips={placeholderChips}
                    insertReplyPlaceholder={insertReplyPlaceholder}
                  />
                </motion.section>
              </motion.div>
            </MotionConfig>
          ) : null}
        </AnimatePresence>,
        document.body,
      )
    : null;
}
