"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  EXTENSION_ENTRY_NODE_TYPE,
  flowPageNodeSpec,
  nodeFamily,
  npcTrigger,
  type FlowPageBody,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";
import type { useFlowPageExtensionCatalog } from "@/features/studio-flow/hooks/use-flow-page-extension-catalog";
import { ExtensionNodeFields } from "@/features/studio-flow/components/flow/extension-node-fields";
import { ConversationOpenerFields } from "@/features/studio-flow/components/flow/conversation-opener-fields";
import { FlowNodeLockGate } from "@/features/studio-flow/components/flow/flow-node-lock-gate";
import { NodeConfigurationForm } from "@/features/studio-flow/components/flow/node-configuration-form";
import { NpcTriggerFields } from "@/features/studio-flow/components/flow/npc-trigger-fields";
import { hasPageNodeEditor } from "@/features/studio-flow/components/flow/page-node-editors";
import { withNodeConfig } from "@/features/studio-flow/components/flow/canvas/canvas-page-edits";
import type { usePageCanvasState } from "@/features/studio-flow/components/flow/canvas/use-page-canvas-state";

interface CanvasInspectorNodeSectionsProps {
  page: FlowPageBody;
  node: FlowPageNode;
  serverId?: string;
  disabled?: boolean;
  catalog: ReturnType<typeof useFlowPageExtensionCatalog>;
  selectedExtension: ReturnType<typeof usePageCanvasState>["selectedExtension"];
  onChange: (page: FlowPageBody) => boolean;
  onOpenEditor: (nodeId: string) => void;
}

const CONDITION_COMBINATORS = ["condition.all", "condition.any", "condition.not"];

function hasGenericConfigurationForm(node: FlowPageNode): boolean {
  return (
    !flowPageNodeSpec(node.nodeType) &&
    !npcTrigger(node.nodeType) &&
    node.nodeType !== "npc" &&
    node.nodeType !== "placement" &&
    Boolean(nodeFamily(node.nodeType))
  );
}

export function CanvasInspectorNodeSections({
  page,
  node,
  serverId,
  disabled,
  catalog,
  selectedExtension,
  onChange,
  onOpenEditor,
}: Readonly<CanvasInspectorNodeSectionsProps>) {
  const t = useTranslations("FlowCanvas");
  const trigger = npcTrigger(node.nodeType);

  return (
    <>
      {serverId && node.nodeType === EXTENSION_ENTRY_NODE_TYPE ? (
        <ExtensionNodeFields
          key={node.id}
          serverId={serverId}
          page={page}
          node={node}
          item={catalog.data?.find(
            (item) => item.entryId === selectedExtension?.entryId && item.extensionId === selectedExtension.extensionId,
          )}
          pending={catalog.isPending}
          failed={catalog.isError}
          retry={() => void catalog.refetch()}
          disabled={Boolean(disabled)}
          onChange={onChange}
        />
      ) : null}
      {node.nodeType === "action.conversation" ? (
        <ConversationOpenerFields page={page} node={node} onChange={onChange} onEdit={onOpenEditor} />
      ) : null}
      {hasPageNodeEditor(node) ? (
        <Button variant="outline" onClick={() => onOpenEditor(node.id)}>
          {node.nodeType === "dialogue" ? t("openDialogue") : t("editPopulation")}
        </Button>
      ) : null}
      {trigger ? (
        <FlowNodeLockGate nodeType={node.nodeType}>
          <NpcTriggerFields
            trigger={trigger}
            config={node.config}
            onChange={(config) => onChange(withNodeConfig(page, node.id, config))}
          />
        </FlowNodeLockGate>
      ) : null}
      {hasGenericConfigurationForm(node) ? (
        <NodeConfigurationForm
          key={`${node.id}:${JSON.stringify(node.config)}`}
          node={node}
          onApply={(config) => onChange(withNodeConfig(page, node.id, config))}
        />
      ) : null}
      {CONDITION_COMBINATORS.includes(node.nodeType) ? (
        <p className="text-sm">
          {t("connectedConditions", { count: page.edges.filter((edge) => edge.target === node.id).length })}
        </p>
      ) : null}
    </>
  );
}
