"use client";

import { useTranslations } from "next-intl";
import type { FlowPageBody, FlowPageNode } from "@apeyron-engineering/shared-types";
import { MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FlowResourceSelect } from "./flow-inspector-controls";
import { dialogueConversationId, openedDialogue } from "./page-dialogues";

export function ConversationOpenerFields({
  page,
  node,
  onChange,
  onEdit,
}: Readonly<{
  page: FlowPageBody;
  node: FlowPageNode;
  onChange: (page: FlowPageBody) => boolean;
  onEdit: (dialogueNodeId: string) => void;
}>) {
  const t = useTranslations("FlowCanvasNpc");
  const options = page.nodes.flatMap((entry) => {
    const id = dialogueConversationId(entry);
    return id ? [{ value: id, label: String(entry.config.label ?? t("dialogue")) }] : [];
  });
  const target = openedDialogue(page, node);
  return (
    <section className="space-y-3" aria-label={t("openedDialogue")}>
      <FlowResourceSelect
        label={t("dialogue")}
        value={String(node.config.conversationId ?? "")}
        options={options}
        onChange={(conversationId) =>
          onChange({
            ...page,
            nodes: page.nodes.map((entry) =>
              entry.id === node.id ? { ...entry, config: { ...entry.config, conversationId } } : entry,
            ),
          })
        }
      />
      {target ? (
        <Button variant="secondary" className="w-full" onClick={() => onEdit(target.id)}>
          <MessagesSquare aria-hidden />
          {t("editDialogue")}
        </Button>
      ) : null}
    </section>
  );
}
