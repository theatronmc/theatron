import type { AuthoringResourceDiagnostic } from "./authoring";
import type { FlowPageBody, FlowPageNode, FlowPageNodeSpec } from "./flow";
import type { SemanticFlowPage } from "./quest-flow-conditions";
import { questRewardBundleIssues, questRewardValidationIssues } from "./quest-rewards";
import { STORY_CONDITION_LIMITS, type QuestReward } from "./story";

export const QUEST_REWARD_NODE_TYPES = ["action.quest-reward-item", "action.quest-reward-experience"] as const;
export const QUEST_REWARD_NODE_SPECS: readonly FlowPageNodeSpec[] = QUEST_REWARD_NODE_TYPES.map((type) => ({
  type,
  label: type.endsWith("-item") ? "Item reward" : "Experience reward",
  hint: "A Quest reward, delivered with the durable completion contract.",
  category: "action",
  defaultConfig: type.endsWith("-item")
    ? { label: "Item reward", key: "reward:unassigned", itemKey: "minecraft:bread", amount: 1 }
    : { label: "Experience reward", key: "reward:unassigned", mode: "points", amount: 1 },
  requiredCapabilities: ["player", "quest-runtime", "quest:completion-rewards"],
  recoveryClass: "durable-at-most-once",
  ports: [
    { id: "in", label: "Run", direction: "input", kind: "execution", valueType: "flow" },
    { id: "out", label: "Then", direction: "output", kind: "execution", valueType: "flow" },
  ],
}));
export function isQuestRewardNode(nodeType: string): boolean {
  return QUEST_REWARD_NODE_TYPES.some((type) => type === nodeType);
}
export function questRewardFromNode(node: Pick<FlowPageNode, "nodeType" | "config">): QuestReward {
  const fields = Object.fromEntries(Object.entries(node.config).filter(([key]) => key !== "label"));
  return { ...fields, type: node.nodeType === "action.quest-reward-item" ? "item" : "experience" } as QuestReward;
}
export function validQuestRewardConfig(nodeType: string, config: Record<string, unknown>): boolean | undefined {
  if (!isQuestRewardNode(nodeType)) return;
  return (
    typeof config.label === "string" &&
    !("type" in config) &&
    questRewardValidationIssues(questRewardFromNode({ nodeType, config })).length === 0
  );
}

export function projectQuestRewardChain(
  pages: readonly SemanticFlowPage[],
  pageId: string,
  questId: string,
): { rewards: QuestReward[]; nodeIds: string[]; diagnostics: AuthoringResourceDiagnostic[] } {
  const page = pages.find((entry) => entry.pageId === pageId);
  const rewards: QuestReward[] = [];
  const nodeIds: string[] = [];
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const issue = (nodeId: string, field: string, message: string) =>
    diagnostics.push({
      code: "compile.quest.reward-chain-invalid",
      path: `pages.${pageId}.nodes.${nodeId}.${field}`,
      message,
    });
  if (!page) return { rewards, nodeIds, diagnostics };
  let source = questId;
  let port = "completed";
  const seen = new Set<string>([questId]);
  while (true) {
    const edges = page.edges.filter((edge) => edge.source === source && edge.sourcePort === port);
    const [edge] = edges;
    if (!edge) break;
    if (edges.length !== 1) {
      issue(source, port, "Rewards need a local chain without branches.");
      break;
    }
    const node = page.nodes.find((node) => node.id === edge.target);
    if (!node || edge.targetPort !== "in" || !isQuestRewardNode(node.nodeType)) {
      issue(source, port, "This Action is not a supported Quest reward.");
      break;
    }
    if (seen.has(node.id)) {
      issue(node.id, "in", "The reward chain contains a cycle.");
      break;
    }
    if (pages.flatMap((page) => page.edges).filter((edge) => edge.target === node.id).length !== 1) {
      issue(node.id, "in", "A reward cannot be shared between chains or Quests.");
      break;
    }
    if (nodeIds.length >= STORY_CONDITION_LIMITS.dependencyFanOut) {
      issue(node.id, "in", "The chain exceeds the Quest's reward limit.");
      break;
    }
    seen.add(node.id);
    nodeIds.push(node.id);
    rewards.push(questRewardFromNode(node));
    source = node.id;
    port = "out";
  }
  for (const error of questRewardBundleIssues(rewards)) {
    const index = typeof error.path[0] === "number" ? error.path[0] : undefined;
    const nodeId = index === undefined ? questId : nodeIds[index];
    const configSuffix = error.path.length > 1 ? `.${error.path.slice(1).join(".")}` : "";
    const field = index === undefined ? "completed" : `config${configSuffix}`;
    diagnostics.push({
      code: "compile.quest.reward-bundle-invalid",
      path: `pages.${pageId}.nodes.${nodeId}.${field}`,
      message: error.message,
    });
  }
  return { rewards, nodeIds, diagnostics };
}

/** Reconnect the visible chain; existing reward keys keep their authored node IDs. */
export function updateQuestRewardChain(
  pages: FlowPageBody[],
  pageId: string,
  questId: string,
  rewards: readonly QuestReward[],
): void {
  const current = projectQuestRewardChain(pages, pageId, questId);
  if (JSON.stringify(current.rewards) === JSON.stringify(rewards)) return;
  if (current.diagnostics.length) throw new Error("The reward chain was customized: continue in the Flow.");
  const errors = questRewardBundleIssues(rewards);
  const [firstError] = errors;
  if (firstError) throw new Error(firstError.message);
  const page = pages.find((page) => page.pageId === pageId)!;
  const quest = page.nodes.find((node) => node.id === questId)!;
  const owned = new Set(current.nodeIds);
  const previous = page.nodes.filter((node) => owned.has(node.id));
  page.edges = page.edges.filter(
    (edge) => !(edge.source === questId && edge.sourcePort === "completed") && !owned.has(edge.source),
  );
  page.nodes = page.nodes.filter((node) => !owned.has(node.id));
  let source = questId;
  for (const [index, reward] of rewards.entries()) {
    const old = previous.find((node) => node.config.key === reward.key);
    const { type, ...fields } = reward;
    const nodeType = type === "item" ? "action.quest-reward-item" : "action.quest-reward-experience";
    if (old && old.nodeType !== nodeType) throw new Error("To change type, create a new reward.");
    const node: FlowPageNode = {
      ...(old ?? { id: crypto.randomUUID(), x: quest.x + 380 * (index + 1), y: quest.y }),
      nodeType,
      config: { label: old?.config.label ?? (type === "item" ? "Item reward" : "Experience reward"), ...fields },
    };
    page.nodes.push(node);
    page.edges.push({
      id: crypto.randomUUID(),
      source,
      sourcePort: source === questId ? "completed" : "out",
      target: node.id,
      targetPort: "in",
    });
    source = node.id;
  }
}
