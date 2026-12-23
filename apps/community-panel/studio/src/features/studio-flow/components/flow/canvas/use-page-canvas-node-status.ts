import { useMemo, useState } from "react";
import { EXTENSION_ENTRY_NODE_TYPE, type FlowPageBody } from "@apeyron-engineering/shared-types";
import { useFlowPageExtensionCatalog } from "@/features/studio-flow/hooks/use-flow-page-extension-catalog";
import type { PageCanvasNode } from "@/features/studio-flow/components/flow/canvas/canvas-model";
import {
  createStableNodeDecorator,
  nodesWithExtensionStatus,
} from "@/features/studio-flow/components/flow/canvas/canvas-node-data";

export function usePageCanvasNodeStatus({
  page,
  serverId,
  nodes,
}: {
  page: FlowPageBody;
  serverId: string | undefined;
  nodes: PageCanvasNode[];
}): PageCanvasNode[] {
  const hasExtensionNodes = page.nodes.some((node) => node.nodeType === EXTENSION_ENTRY_NODE_TYPE);
  const catalog = useFlowPageExtensionCatalog(serverId, hasExtensionNodes);
  const [decorate] = useState(createStableNodeDecorator);
  return useMemo(
    () => nodesWithExtensionStatus(nodes, page.edges, catalog.data, decorate),
    [nodes, page.edges, catalog.data, decorate],
  );
}
