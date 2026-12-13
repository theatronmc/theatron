import { memo } from "react";
import { useTranslations } from "next-intl";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { MessageSquareText, Plus, Reply, Sparkles } from "lucide-react";
import type { ConversationBranch } from "@apeyron-engineering/shared-types";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type {
  InsertReplyData,
  LinearCreateData,
  MessageCreateData,
} from "@/features/studio-flow/components/conversations/editor/conversation-graph-model";

const ADD_NODE_BUTTON_CLASS =
  "size-9 rounded-full bg-surface-raised shadow-lg hover:border-primary hover:bg-primary hover:text-primary-foreground";

function LinearCreateNodeComponent({ data }: NodeProps) {
  const t = useTranslations("ConversationEditor");
  const d = data as unknown as LinearCreateData;
  return (
    <div className="relative">
      {d.branch ? (
        <Handle
          id="in"
          type="target"
          position={Position.Top}
          className="conversation-handle"
        />
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            size="icon"
            variant="outline"
            aria-label={
              d.branch
                ? t("addBranchNode", {
                    branch: d.branch === "true" ? t("true") : t("false"),
                  })
                : t("addNode")
            }
            className={ADD_NODE_BUTTON_CLASS}
            onClick={(event) => event.stopPropagation()}
          >
            {d.branch ? (
              <span className="absolute -top-7 whitespace-nowrap text-xs font-semibold text-foreground">
                {d.branch === "true" ? t("true") : t("false")}
              </span>
            ) : null}
            <Plus className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          onClick={(event) => event.stopPropagation()}
          align="center"
          side="bottom"
          sideOffset={10}
          className="w-64 rounded-[28px] border-0 bg-surface p-2 text-foreground shadow-2xl"
        >
          <DropdownMenuItem
            onSelect={() => d.onAddMessage(d.sourceId, d.branch)}
            className="rounded-sm px-3 py-2.5 font-medium hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground"
          >
            <MessageSquareText className="size-4" />
            {t("message")}
          </DropdownMenuItem>
          <PlayerActionMenuItem
            sourceId={d.sourceId}
            branch={d.branch}
            onOpenActionPicker={d.onOpenActionPicker}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export const LinearCreateNode = memo(LinearCreateNodeComponent);

function MessageCreateNodeComponent({ data }: NodeProps) {
  const t = useTranslations("ConversationEditor");
  const d = data as unknown as MessageCreateData;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="outline"
          aria-label={t("addNode")}
          className={ADD_NODE_BUTTON_CLASS}
          onClick={(event) => event.stopPropagation()}
        >
          <Plus className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        onClick={(event) => event.stopPropagation()}
        align="center"
        side="bottom"
        sideOffset={10}
        className="w-48 rounded-[28px] border-0 bg-surface p-2 text-foreground shadow-2xl"
      >
        {d.canAddMessage ? (
          <DropdownMenuItem
            onSelect={() => d.onAddMessageForMessage(d.messageId)}
            className="rounded-sm px-3 py-2.5 font-medium hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground data-[highlighted]:bg-primary data-[highlighted]:text-primary-foreground [&_svg]:!text-current"
          >
            <MessageSquareText className="size-4 text-current" />
            {t("message")}
          </DropdownMenuItem>
        ) : null}
        {d.canAddReply ? (
          <DropdownMenuItem
            onSelect={() => d.onAddReply(d.messageId)}
            className="rounded-sm px-3 py-2.5 font-medium hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground data-[highlighted]:bg-primary data-[highlighted]:text-primary-foreground [&_svg]:!text-current"
          >
            <Reply className="size-4 text-current" />
            {t("reply")}
          </DropdownMenuItem>
        ) : null}
        {d.canAddAction ? (
          <PlayerActionMenuItem
            sourceId={d.messageId}
            onOpenActionPicker={d.onOpenActionPicker}
          />
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const MessageCreateNode = memo(MessageCreateNodeComponent);

function InsertReplyNodeComponent({ data }: NodeProps) {
  const t = useTranslations("ConversationEditor");
  const d = data as unknown as InsertReplyData;
  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      aria-label={t("insertReply")}
      className={ADD_NODE_BUTTON_CLASS}
      onClick={(event) => {
        event.stopPropagation();
        d.onInsertReply(d.parentId, d.index);
      }}
    >
      <Plus className="size-4" />
    </Button>
  );
}

export const InsertReplyNode = memo(InsertReplyNodeComponent);

function PlayerActionMenuItem({
  sourceId,
  branch,
  onOpenActionPicker,
}: {
  sourceId: string;
  branch?: ConversationBranch;
  onOpenActionPicker: (sourceId: string, branch?: ConversationBranch) => void;
}) {
  const t = useTranslations("ConversationEditor");
  return (
    <DropdownMenuItem
      onSelect={() => onOpenActionPicker(sourceId, branch)}
      className="rounded-sm px-3 py-2.5 font-medium hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground data-[highlighted]:bg-primary data-[highlighted]:text-primary-foreground [&_svg]:!text-current"
    >
      <Sparkles className="size-4 text-current" />
      {t("action")}
    </DropdownMenuItem>
  );
}
