import { memo } from "react";
import { useTranslations } from "next-intl";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { GitBranch } from "lucide-react";
import {
  conversationPlaceholderIssues,
  conversationTextPlainText,
  STORY_TEXT_CONTEXT,
  storyTextIssues,
  type ConversationTextNode,
} from "@apeyron-engineering/shared-types";
import { cn } from "@/components/ui/utils";
import { NpcHeadAvatar } from "@/features/authoring-kernel/public";
import { FlowNodeRemoveButton } from "@/features/studio-flow/components/flow/flow-node-remove-button";
import { PLAYER_ACTION_ICON } from "@/features/studio-flow/components/conversations/conversation-action-catalog";
import {
  ConversationPlaceholderText,
  ConversationTextPreview,
} from "@/features/studio-flow/components/conversations/conversation-text-preview";
import {
  type ConversationNodeData,
  conversationNodePreview,
} from "@/features/studio-flow/components/conversations/editor/conversation-graph-model";

/** Report split placeholders and Story token validation errors together. */
export function PlaceholderIssues({ node }: { node: ConversationTextNode }) {
  const text = node.kind === "reply" ? node.text : conversationTextPlainText(node.text);
  const issues = [
    ...conversationPlaceholderIssues(node).filter((issue) => issue.code === "placeholder-split"),
    ...storyTextIssues(text, STORY_TEXT_CONTEXT.conversation),
  ];
  if (issues.length === 0) return null;
  return (
    <ul className="space-y-1 px-1 text-xs text-destructive-text" aria-live="polite">
      {issues.map((issue, index) => (
        <li key={index}>{issue.message}</li>
      ))}
    </ul>
  );
}

export function ConversationGraphNodeComponent({ data, selected }: NodeProps) {
  const t = useTranslations("ConversationEditor");
  const actions = useTranslations("ConversationActions");
  const d = data as unknown as ConversationNodeData;
  const isMessage = d.node.kind === "message";
  const isAction = d.node.kind === "action" || d.node.kind === "condition" || d.node.kind === "predicate";
  const ActionIcon =
    d.node.kind === "action" ? PLAYER_ACTION_ICON[d.node.actionType] : d.node.kind === "condition" ? GitBranch : null;
  const presentation = conversationNodePreview(t, actions, d.node, d.npcName, d.destinations);
  return (
    <div
      className={cn(
        "group relative min-h-30 w-[22rem] cursor-pointer overflow-visible rounded-[28px] px-5 py-4 text-foreground shadow-xl transition duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        isMessage
          ? "border border-primary/40 bg-primary/10"
          : isAction
            ? "bg-surface-raised"
            : "border border-status-online/40 bg-status-online/10",
        selected && "z-10 scale-[1.025] ring-primary ring-2 ring-offset-2 ring-offset-background",
      )}
    >
      {d.node.kind !== "predicate" ? (
        <Handle id="in" type="target" position={Position.Top} className="conversation-handle" aria-label={t("input")} />
      ) : null}
      {!d.isRoot ? (
        <FlowNodeRemoveButton
          label={
            d.node.kind === "condition"
              ? t("deleteCondition")
              : isMessage
                ? t("deleteMessage")
                : isAction
                  ? t("deleteAction")
                  : t("deleteReply")
          }
          selected={selected}
          onRemove={() => d.onDelete(d.node.id)}
        />
      ) : null}
      <div className={cn("min-w-0", (isMessage || ActionIcon) && "flex items-start gap-3")}>
        {ActionIcon ? (
          <span className="grid size-10 shrink-0 place-items-center rounded-xs bg-primary/10 text-primary">
            <ActionIcon className="size-5" aria-hidden />
          </span>
        ) : null}
        {isMessage ? (
          <div className="shrink-0">
            {d.npcHead ? (
              <NpcHeadAvatar image={d.npcHead} alt="" size={44} className="size-11" />
            ) : (
              <span className="grid size-11 place-items-center text-sm font-black text-primary">N</span>
            )}
          </div>
        ) : null}
        <div className="min-w-0 flex-1">
          {!isMessage ? (
            <p
              className={cn(
                "line-clamp-2 text-[10px] font-semibold tracking-wider uppercase",
                isAction ? "text-muted-foreground" : "text-status-online",
              )}
            >
              {d.conditionName ?? presentation.label}
            </p>
          ) : null}
          {d.node.kind === "condition" ? (
            <p className="mt-2 line-clamp-3 text-sm font-semibold leading-5" title={d.conditionSummary}>
              {d.conditionSummary}
            </p>
          ) : null}
          {d.node.kind === "action" ? (
            <div className="mt-2 space-y-1">
              <p className="line-clamp-2 break-words text-sm font-semibold leading-5" title={d.actionSummary}>
                {d.actionSummary}
              </p>
              <p className="line-clamp-2 text-xs leading-4 text-muted-foreground">{d.actionDetail}</p>
            </div>
          ) : null}
          {d.node.kind === "message" || d.node.kind === "reply" ? (
            <p className={cn("line-clamp-3 text-sm font-medium leading-5", !isMessage && "mt-2")}>
              {d.node.kind === "message" ? (
                <ConversationTextPreview text={d.node.text} fallback={t("npcMessage")} />
              ) : (
                <ConversationPlaceholderText text={presentation.preview} />
              )}
            </p>
          ) : null}
        </div>
      </div>
      {d.node.kind === "condition" ? (
        <>
          <Handle
            id="true"
            type="source"
            position={Position.Bottom}
            className="conversation-handle"
            style={{ left: "30%" }}
            aria-label={t("true")}
          />
          <Handle
            id="false"
            type="source"
            position={Position.Bottom}
            className="conversation-handle"
            style={{ left: "70%" }}
            aria-label={t("false")}
          />
        </>
      ) : (
        <>
          <Handle
            id="out"
            type="source"
            position={d.node.kind === "predicate" ? Position.Right : Position.Bottom}
            className="conversation-handle"
            aria-label={d.node.kind === "predicate" ? t("condition") : t("output")}
          />
          {d.node.kind === "predicate" ? <div className="mt-3 text-right text-[10px]">{t("condition")}</div> : null}
        </>
      )}
    </div>
  );
}

export const ConversationGraphNode = memo(ConversationGraphNodeComponent);
