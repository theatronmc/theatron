import {
  isQuestObjectiveNode,
  orderedQuestObjectives,
  type FlowPageBody,
  type FlowPageNode,
} from "@apeyron-engineering/shared-types";

type NodeConfig = FlowPageNode["config"];

function mapNode(page: FlowPageBody, nodeId: string, update: (node: FlowPageNode) => FlowPageNode): FlowPageBody {
  return { ...page, nodes: page.nodes.map((node) => (node.id === nodeId ? update(node) : node)) };
}

export function withNodeConfig(page: FlowPageBody, nodeId: string, config: NodeConfig): FlowPageBody {
  return mapNode(page, nodeId, (node) => ({ ...node, config }));
}

/** Replace the config of a node except its label, which the inspector title owns. */
export function withNodeConfigKeepingLabel(page: FlowPageBody, nodeId: string, config: NodeConfig): FlowPageBody {
  return mapNode(page, nodeId, (node) => ({ ...node, config: { ...config, label: node.config.label } }));
}

export function withNodeConfigPatch(page: FlowPageBody, nodeId: string, patch: NodeConfig): FlowPageBody {
  return mapNode(page, nodeId, (node) => ({ ...node, config: { ...node.config, ...patch } }));
}

/** Point a node at another node; an objective that changes quest goes to the end of the new quest. */
export function withNodeReference(
  page: FlowPageBody,
  allPages: FlowPageBody[],
  nodeId: string,
  configKey: string,
  value: string | null,
): FlowPageBody {
  return mapNode(page, nodeId, (node) => {
    const movesToQuest =
      configKey === "questRef" && isQuestObjectiveNode(node.nodeType) && value !== node.config.questRef;
    const order = movesToQuest
      ? Math.max(-1, ...orderedQuestObjectives(allPages, String(value)).map((entry) => Number(entry.config.order))) + 1
      : undefined;
    return {
      ...node,
      config: { ...node.config, [configKey]: value, ...(order === undefined ? {} : { order }) },
    };
  });
}
