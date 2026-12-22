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
  type EditorT,
  conversationNodePreview,
} from "@/features/studio-flow/components/conversations/editor/conversation-graph-model";

/** Report split placeholders and Story token validation errors together. */
export function PlaceholderIssues({ node }: Readonly<{ node: ConversationTextNode }>) {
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

function nodeActionIcon(node: ConversationNodeData["node"]) {
  if (node.kind === "action") return PLAYER_ACTION_ICON[node.actionType];
  return node.kind === "condition" ? GitBranch : null;
}

function nodeSurfaceClass(isMessage: boolean, isAction: boolean): string {
  if (isMessage) return "border border-primary/40 bg-primary/10";
  return isAction ? "bg-surface-raised" : "border border-status-online/40 bg-status-online/10";
}

function deleteLabel(t: EditorT, node: ConversationNodeData["node"]): string {
  if (node.kind === "condition") return t("deleteCondition");
  if (node.kind === "message") return t("deleteMessage");
  if (node.kind === "action" || node.kind === "predicate") return t("deleteAction");
  return t("deleteReply");
}

function ConversationNodeText({
  data,
  t,
  preview,
}: Readonly<{ data: ConversationNodeData; t: EditorT; preview: string }>) {
  const { node } = data;
  if (node.kind === "condition") {
    return (
      <p className="mt-2 line-clamp-3 text-sm font-semibold leading-5" title={data.conditionSummary}>
        {data.conditionSummary}
      </p>
    );
  }
  if (node.kind === "action") {
    return (
      <div className="mt-2 space-y-1">
        <p className="line-clamp-2 break-words text-sm font-semibold leading-5" title={data.actionSummary}>
          {data.actionSummary}
        </p>
        <p className="line-clamp-2 text-xs leading-4 text-muted-foreground">{data.actionDetail}</p>
      </div>
    );
  }
  if (node.kind === "message" || node.kind === "reply") {
    return (
      <p className={cn("line-clamp-3 text-sm font-medium leading-5", node.kind !== "message" && "mt-2")}>
        {node.kind === "message" ? (
          <ConversationTextPreview text={node.text} fallback={t("npcMessage")} />
        ) : (
          <ConversationPlaceholderText text={preview} />
        )}
      </p>
    );
  }
  return null;
}

function ConversationNodeBody({
  data,
  t,
  presentation,
  isAction,
}: Readonly<{
  data: ConversationNodeData;
  t: EditorT;
  presentation: { preview: string; label: string };
  isAction: boolean;
}>) {
  const isMessage = data.node.kind === "message";
  const ActionIcon = nodeActionIcon(data.node);
  return (
    <div className={cn("min-w-0", (isMessage || ActionIcon) && "flex items-start gap-3")}>
      {ActionIcon ? (
        <span className="grid size-10 shrink-0 place-items-center rounded-xs bg-primary/10 text-primary">
          <ActionIcon className="size-5" aria-hidden />
        </span>
      ) : null}
      {isMessage ? (
        <div className="shrink-0">
          {data.npcHead ? (
            <NpcHeadAvatar image={data.npcHead} alt="" size={44} className="size-11" />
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
            {data.conditionName ?? presentation.label}
          </p>
        ) : null}
        <ConversationNodeText data={data} t={t} preview={presentation.preview} />
      </div>
    </div>
  );
}

function ConversationNodeOutputs({ kind, t }: Readonly<{ kind: ConversationNodeData["node"]["kind"]; t: EditorT }>) {
  if (kind === "condition") {
    return (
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
    );
  }
  return (
    <>
      <Handle
        id="out"
        type="source"
        position={kind === "predicate" ? Position.Right : Position.Bottom}
        className="conversation-handle"
        aria-label={kind === "predicate" ? t("condition") : t("output")}
      />
      {kind === "predicate" ? <div className="mt-3 text-right text-[10px]">{t("condition")}</div> : null}
    </>
  );
}

export function ConversationGraphNodeComponent({ data, selected }: NodeProps) {
  const t = useTranslations("ConversationEditor");
  const actions = useTranslations("ConversationActions");
  const d = data as unknown as ConversationNodeData;
  const isMessage = d.node.kind === "message";
  const isAction = d.node.kind === "action" || d.node.kind === "condition" || d.node.kind === "predicate";
  const presentation = conversationNodePreview(t, actions, d.node, d.npcName, d.destinations);
  return (
    <div
      className={cn(
        "group relative min-h-30 w-[22rem] cursor-pointer overflow-visible rounded-[28px] px-5 py-4 text-foreground shadow-xl transition duration-[var(--duration-quick)] ease-[var(--ease-smooth-out)]",
        nodeSurfaceClass(isMessage, isAction),
        selected && "z-10 scale-[1.025] ring-primary ring-2 ring-offset-2 ring-offset-background",
      )}
    >
      {d.node.kind !== "predicate" ? (
        <Handle id="in" type="target" position={Position.Top} className="conversation-handle" aria-label={t("input")} />
      ) : null}
      {!d.isRoot ? (
        <FlowNodeRemoveButton
          label={deleteLabel(t, d.node)}
          selected={selected}
          onRemove={() => d.onDelete(d.node.id)}
        />
      ) : null}
      <ConversationNodeBody data={d} t={t} presentation={presentation} isAction={isAction} />
      <ConversationNodeOutputs kind={d.node.kind} t={t} />
    </div>
  );
}

export const ConversationGraphNode = memo(ConversationGraphNodeComponent);
