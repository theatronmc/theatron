import { EXTENSION_ENTRY_NODE_TYPE, extensionEntryNodePort } from "./flow-extension-node";
import { analyzeStoryCondition, isStrictStoryCondition, STORY_CONDITION_LIMITS, type StoryCondition } from "./story";
import type { AuthoringResourceDiagnostic } from "./authoring";
import type { FlowPageBody, FlowPageNode } from "./flow";
import {
  isGenericObjectiveNode,
  isQuestObjectiveNode,
  objectiveProgressCondition,
  smartObjectiveType,
} from "./quest-objectives";

export type SemanticFlowPage = Pick<FlowPageBody, "pageId" | "edges"> & {
  nodes: Array<Pick<FlowPageNode, "id" | "nodeType" | "config">>;
};

export function isFlowGateConditionEdge(page: SemanticFlowPage, edge: SemanticFlowPage["edges"][number]): boolean {
  if (edge.targetPort === "condition") return true; // legacy saved global/scoped pages
  if (edge.targetPort !== "in") return false;
  const source = page.nodes.find((node) => node.id === edge.source);
  if (!source) return false;
  if (source.nodeType === "condition.gate") return false;
  if (source.nodeType === EXTENSION_ENTRY_NODE_TYPE)
    return extensionEntryNodePort(source.config, edge.sourcePort, "output")?.channel === "condition";
  if (source.nodeType.startsWith("condition.")) return edge.sourcePort === "condition" || edge.sourcePort === "out";
  return source.nodeType.startsWith("objective.") && edge.sourcePort === "completed";
}

/** Connected predicates take precedence over previously authored inline gates. */
export function flowGateCondition(
  pages: readonly SemanticFlowPage[],
  pageId: string,
  node: Pick<FlowPageNode, "id" | "config">,
  diagnostics: AuthoringResourceDiagnostic[],
): StoryCondition | undefined {
  const page = pages.find((candidate) => candidate.pageId === pageId);
  const connected = page?.edges.some((edge) => edge.target === node.id && isFlowGateConditionEdge(page, edge));
  if (connected) return flowConditionForPort(pages, pageId, node.id, "condition", true, diagnostics);
  return isStrictStoryCondition(node.config.condition)
    ? structuredClone(node.config.condition as StoryCondition)
    : undefined;
}
type ConditionLocation = { page: SemanticFlowPage; node: SemanticFlowPage["nodes"][number] };

interface ConditionReader {
  byId: Map<string, ConditionLocation>;
  budget: number;
  fallbackPageId: string;
  diagnostics: AuthoringResourceDiagnostic[];
}

function reportConditionIssue(reader: ConditionReader, id: string, field: string, message: string): void {
  const pageId = reader.byId.get(id)?.page.pageId ?? reader.fallbackPageId;
  reader.diagnostics.push({
    code: "compile.quest.flow-incomplete",
    path: `pages.${pageId}.nodes.${id}.${field}`,
    message,
    details: { nodeId: id, pageId },
  });
}

/** References resolve identity only. The result is always the existing pure Story AST. */
export function flowConditionForPort(
  pages: readonly SemanticFlowPage[],
  pageId: string,
  nodeId: string,
  port: string,
  required: boolean,
  diagnostics: AuthoringResourceDiagnostic[],
): StoryCondition | undefined {
  const reader: ConditionReader = {
    byId: new Map(pages.flatMap((page) => page.nodes.map((node) => [node.id, { page, node }] as const))),
    budget: STORY_CONDITION_LIMITS.depth * STORY_CONDITION_LIMITS.operands,
    fallbackPageId: pageId,
    diagnostics,
  };
  const root = reader.byId.get(nodeId)?.node;
  const condition =
    isGenericObjectiveNode(root?.nodeType ?? "") && port === "requirements"
      ? readConditionNode(reader, nodeId, 1, new Set())
      : readConditionPort(reader, nodeId, port, 1, new Set([nodeId]), required);
  if (condition) {
    try {
      analyzeStoryCondition(condition);
    } catch (error) {
      reportConditionIssue(reader, nodeId, port, error instanceof Error ? error.message : "Invalid condition.");
      return;
    }
  }
  return condition;
}

function readConditionPort(
  reader: ConditionReader,
  id: string,
  input: string,
  depth: number,
  visiting: Set<string>,
  mandatory: boolean,
): StoryCondition | undefined {
  const location = reader.byId.get(id);
  const edges =
    location?.page.edges.filter(
      (edge) =>
        edge.target === id &&
        (edge.targetPort === input ||
          (input === "condition" &&
            location.node.nodeType === "condition.gate" &&
            isFlowGateConditionEdge(location.page, edge))),
    ) ?? [];
  if (!edges.length && !mandatory) return;
  const [edge] = edges;
  if (edges.length !== 1 || !edge) {
    reportConditionIssue(reader, id, input, "Connect an explicit condition.");
    return;
  }
  return readConditionNode(reader, edge.source, depth, visiting);
}

function readConditionNode(
  reader: ConditionReader,
  id: string,
  depth: number,
  visiting: Set<string>,
): StoryCondition | undefined {
  if (--reader.budget < 0 || depth > STORY_CONDITION_LIMITS.depth || visiting.has(id)) {
    reportConditionIssue(reader, id, "condition", "The condition exceeds the Story limits or contains a cycle.");
    return;
  }
  const location = reader.byId.get(id);
  if (!location) {
    reportConditionIssue(reader, id, "condition", "Missing condition node.");
    return;
  }
  const { page, node } = location;
  const visited = new Set([...visiting, id]);
  if (node.nodeType === "condition.objective-completed")
    return readObjectiveReference(reader, id, node, depth, visited);
  if (isGenericObjectiveNode(node.nodeType)) return readGenericObjective(reader, id, page, depth, visited);
  const objectiveType = smartObjectiveType(node.nodeType);
  if (objectiveType) {
    if (objectiveType === "condition") return readConditionPort(reader, id, "completedWhen", depth, visited, true);
    const condition = objectiveProgressCondition(node.nodeType, node.config);
    if (!condition) reportConditionIssue(reader, id, "completedWhen", "Complete the Objective's progress contract.");
    return condition;
  }
  if (node.nodeType === "condition.comparison") {
    if (isStrictStoryCondition(node.config.condition)) return node.config.condition as StoryCondition;
    reportConditionIssue(reader, id, "config.condition", "Complete the Story comparison.");
    return;
  }
  return readPredicateGroup(reader, id, page, node, depth, visited);
}

function readObjectiveReference(
  reader: ConditionReader,
  id: string,
  node: ConditionLocation["node"],
  depth: number,
  visited: Set<string>,
): StoryCondition | undefined {
  const target = reader.byId.get(String(node.config.objectiveRef));
  if (!target || !isQuestObjectiveNode(target.node.nodeType)) {
    reportConditionIssue(reader, id, "config.objectiveRef", "Referenced Objective missing or incompatible.");
    return;
  }
  return readConditionNode(reader, target.node.id, depth, visited);
}

function readGenericObjective(
  reader: ConditionReader,
  id: string,
  page: SemanticFlowPage,
  depth: number,
  visited: Set<string>,
): StoryCondition | undefined {
  const edges = page.edges
    .filter((edge) => edge.target === id && edge.targetPort === "requirements")
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!edges.length) {
    reportConditionIssue(reader, id, "requirements", "Connect at least one Requirement.");
    return;
  }
  const requirements: StoryCondition[] = [];
  for (const edge of edges) {
    const requirement = readConditionNode(reader, edge.source, depth + 1, visited);
    if (!requirement) return;
    requirements.push(requirement);
  }
  return requirements.length === 1 ? requirements[0] : { op: "and", conditions: requirements };
}

function readPredicateGroup(
  reader: ConditionReader,
  id: string,
  page: SemanticFlowPage,
  node: ConditionLocation["node"],
  depth: number,
  visited: Set<string>,
): StoryCondition | undefined {
  if (!["condition.all", "condition.any", "condition.not"].includes(node.nodeType)) {
    reportConditionIssue(reader, id, "nodeType", "This node is not a Story predicate.");
    return;
  }
  const edges = page.edges
    .filter(
      (edge) =>
        edge.target === id && edge.targetPort === (node.nodeType === "condition.not" ? "operand" : "conditions"),
    )
    .sort((a, b) => a.id.localeCompare(b.id));
  if (!edges.length || (node.nodeType === "condition.not" && edges.length !== 1)) {
    reportConditionIssue(reader, id, "condition", "Connect an explicit condition; an empty group is not true.");
    return;
  }
  const children: StoryCondition[] = [];
  for (const edge of edges) {
    const child = readConditionNode(reader, edge.source, depth + 1, visited);
    if (!child) return;
    children.push(child);
  }
  if (node.nodeType !== "condition.not")
    return { op: node.nodeType === "condition.all" ? "and" : "or", conditions: children };
  const [operand] = children;
  return operand ? { op: "not", condition: operand } : undefined;
}
