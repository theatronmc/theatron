import {
  canConnectFlowPorts,
  EXTENSION_ENTRY_NODE_TYPE,
  isValueCondition,
  resolveScopedFlowGate,
  flowContextKeys,
  flowEdgeWaitIssue,
  flowVocabularySpecs,
  normalizeScopedFlow,
  scopedFlowNodeConfigIssues,
  SCOPED_FLOW_START_NODES,
  type FlowNodeSpec,
  type FlowScope,
  type AuthoringResourceDiagnostic,
  type PublishCaptureCandidate,
  type ScopedFlow,
  type ScopedFlowEdge,
  type ScopedFlowNode,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";
import {
  scopedFlowOwners,
  placementFlowSite,
  reachableNodeIds,
  isRuntimeStartNode,
  type FlowSite,
} from "./scoped-flow-model.ts";
import { npcPageFlowSite } from "./npc-interactions.ts";
import { scopedFlowReferenceDiagnostic } from "./scoped-flow-references.ts";
import { gestureNpcDiagnostics } from "./gesture-publication.ts";

export function validateScopedFlows(candidate: PublishCaptureCandidate): void {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const subjects = new Map<string, string>();
  for (const program of candidate.npcPrograms.programs) {
    if (!program.subjectNodeId || subjects.has(program.subjectNodeId)) {
      diagnostics.push({
        code: "compile.npc-program-subject-invalid",
        path: `pages.${program.pageId}.nodes.${program.subjectNodeId}`,
        message: "Each character must have exactly one projection of its program.",
        details: { pageId: program.pageId, subjectNodeId: program.subjectNodeId },
      });
    }
    subjects.set(program.subjectNodeId, program.pageId);
  }
  for (const owner of candidate.npcPrograms.owners) {
    if (!subjects.has(owner.subjectNodeId) || subjects.get(owner.subjectNodeId) !== owner.pageId) {
      diagnostics.push({
        code: "compile.npc-program-subject-missing",
        path: `pages.${owner.pageId}.nodes.${owner.subjectNodeId}`,
        message: "The placement must refer to its character's program.",
        details: { pageId: owner.pageId, subjectNodeId: owner.subjectNodeId, ownerKey: owner.ownerKey },
      });
    }
  }
  for (const owner of scopedFlowOwners(candidate)) {
    const site = placementFlowSite(owner);
    const flow = normalizeScopedFlow(owner.scope, owner.flow);
    diagnostics.push(...scopedFlowStartIssues(site, owner.scope, flow));
    diagnostics.push(...flowIssues(candidate, site, flow));
  }
  for (const page of candidate.npcPrograms.programs)
    diagnostics.push(...flowIssues(candidate, npcPageFlowSite(page), normalizeScopedFlow("npc-page", page.flow)));
  diagnostics.push(...gestureNpcDiagnostics(candidate));
  if (diagnostics.length > 0) throw new RuntimeCompilationError(diagnostics);
}

const GROUP_INPUTS = new Map([
  ["condition.all", "conditions"],
  ["condition.any", "conditions"],
  ["condition.not", "operand"],
]);

function carriesCondition(edge: ScopedFlowEdge, readerType: string): boolean {
  if (!["out", "condition"].includes(edge.sourcePort ?? "out")) return false;
  const input = edge.targetPort ?? "in";
  return readerType === "condition.gate" ? ["in", "condition"].includes(input) : input === GROUP_INPUTS.get(readerType);
}

function withFoldedConditions(flow: ScopedFlow): ScopedFlow {
  const nodesById = new Map(flow.nodes.map((node) => [node.id, node]));
  const readers = new Set(flow.nodes.filter((node) => node.nodeType === "condition.gate").map((node) => node.id));
  const foldedEdges = new Set<ScopedFlowEdge>();
  for (const reader of readers)
    for (const edge of flow.edges) {
      if (edge.target !== reader || !isValueCondition(nodesById.get(edge.source)?.nodeType ?? "")) continue;
      if (!carriesCondition(edge, nodesById.get(reader)?.nodeType ?? "")) continue;
      foldedEdges.add(edge);
      readers.add(edge.source);
    }
  const edges = flow.edges.filter((edge) => !foldedEdges.has(edge));
  const joined = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  const folded = new Set([...foldedEdges].map((edge) => edge.source).filter((id) => !joined.has(id)));
  const nodes = flow.nodes.filter((node) => !folded.has(node.id)).map((node) => resolveScopedFlowGate(flow, node));
  return { ...flow, nodes, edges };
}

function edgeWaitIssues(site: FlowSite, flow: ScopedFlow): AuthoringResourceDiagnostic[] {
  return flow.edges.flatMap((edge) => {
    const message = flowEdgeWaitIssue(edge);
    if (!message) return [];
    return [
      {
        code: "compile.flow.edge-wait-invalid",
        path: `${site.edgePath(edge.id)}.waitSeconds`,
        message,
        details: { ...site.details, edgeId: edge.id, waitSeconds: edge.waitSeconds },
      },
    ];
  });
}

function flowIssues(
  candidate: PublishCaptureCandidate,
  site: FlowSite,
  authoredFlow: ScopedFlow,
): AuthoringResourceDiagnostic[] {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const flow = withFoldedConditions(authoredFlow);
  const reachable = reachableNodeIds(
    flow.nodes.filter(isRuntimeStartNode).map((node) => node.id),
    flow.edges,
  );
  diagnostics.push(...scopedFlowCycleIssues(site, flow));
  const supported = new Map(flowVocabularySpecs(site.vocabulary).map((node) => [node.type, node]));
  if (site.vocabulary === "region") diagnostics.push(...legacyRegionRepairDiagnostics(site, flow, supported));
  diagnostics.push(...edgeWaitIssues(site, authoredFlow));
  for (const edge of flow.edges) {
    const source = flow.nodes.find((node) => node.id === edge.source);
    const target = flow.nodes.find((node) => node.id === edge.target);
    const sourceSpec = source ? supported.get(source.nodeType) : undefined;
    const targetSpec = target ? supported.get(target.nodeType) : undefined;
    const targetPortId =
      target?.nodeType === "condition.gate" && edge.targetPort === "condition" ? "in" : (edge.targetPort ?? "in");
    if (
      !source ||
      !target ||
      source.nodeType.startsWith("module:") ||
      target.nodeType.startsWith("module:") ||
      (sourceSpec !== undefined &&
        targetSpec !== undefined &&
        !canConnectFlowPorts(
          sourceSpec.ports.find((port) => port.id === (edge.sourcePort ?? "out")),
          targetSpec.ports.find((port) => port.id === targetPortId),
        ))
    )
      diagnostics.push({
        code: "compile.flow.edge-port-incompatible",
        path: site.edgePath(edge.id),
        message: `The connection “${edge.id}” uses incompatible runtime ports in the Flow of ${site.label}.`,
        details: {
          ...site.namedDetails,
          edgeId: edge.id,
          source: site.nodeId(edge.source) ?? edge.source,
          sourcePort: edge.sourcePort ?? "out",
          target: site.nodeId(edge.target) ?? edge.target,
          targetPort: edge.targetPort ?? "in",
        },
      });
  }
  for (const node of flow.nodes) {
    const path = site.nodePath(node.id);
    const nodeId = site.nodeId(node.id);
    const spec = supported.get(node.nodeType);
    if (site.vocabulary === "region" && node.nodeType.startsWith("module:")) {
      diagnostics.push({
        code: "compile.flow.persistent-behavior-node",
        path,
        message: `The persistent behavior “${node.nodeType.slice("module:".length)}” belongs in Behaviors, not in the Events Flow of ${site.label}.`,
        details: {
          ...site.namedDetails,
          nodeId,
          nodeType: node.nodeType,
        },
      });
      continue;
    }
    if (!spec) {
      diagnostics.push({
        code: "compile.flow.node-unsupported",
        path,
        message:
          node.nodeType === EXTENSION_ENTRY_NODE_TYPE
            ? `Extension nodes run only in Flow Pages. Move “${String(node.config.label ?? node.id)}” from the Flow of ${site.label} to a Flow Page.`
            : `The Flow node "${node.nodeType}" is not supported in this Flow.`,
        details: {
          ...site.details,
          nodeId,
          nodeType: node.nodeType,
        },
      });
      continue;
    }
    if (site.vocabulary === "region" && spec.category === "action" && !reachable.has(node.id)) {
      diagnostics.push({
        code: "compile.flow.node-unreachable",
        path,
        message: `The action “${spec.label}” cannot be reached from a Start Node of the Region “${site.label}”.`,
        details: {
          ...site.namedDetails,
          nodeId,
          nodeType: node.nodeType,
          nodeLabel: spec.label,
        },
      });
      continue;
    }
    if (!reachable.has(node.id)) continue;
    diagnostics.push(...scopedFlowConfigDiagnostics(site, node));
    const reference = scopedFlowReferenceDiagnostic(candidate, site, node);
    if (reference) diagnostics.push(reference);
  }
  return diagnostics;
}

function legacyRegionRepairDiagnostics(
  site: FlowSite,
  flow: ScopedFlow,
  supported: Map<string, FlowNodeSpec>,
): AuthoringResourceDiagnostic[] {
  const behaviorNodes = flow.nodes.filter((node) => node.nodeType.startsWith("module:"));
  if (behaviorNodes.length === 0) return [];
  const behaviorIds = new Set(behaviorNodes.map((node) => node.id));
  const cleanEdges = flow.edges.filter((edge) => !behaviorIds.has(edge.source) && !behaviorIds.has(edge.target));
  const cleanReachable = reachableNodeIds(
    flow.nodes.filter(isRuntimeStartNode).map((node) => node.id),
    cleanEdges,
  );
  const diagnostics = new Map<string, AuthoringResourceDiagnostic>();
  for (const trigger of flow.nodes.filter(isRuntimeStartNode)) {
    const fromTrigger = reachableNodeIds([trigger.id], flow.edges);
    for (const behavior of behaviorNodes) {
      if (!fromTrigger.has(behavior.id)) continue;
      const downstream = reachableNodeIds([behavior.id], flow.edges);
      for (const action of flow.nodes) {
        const actionSpec = supported.get(action.nodeType);
        if (actionSpec?.category !== "action" || !downstream.has(action.id) || cleanReachable.has(action.id)) continue;
        const triggerLabel = supported.get(trigger.nodeType)?.label ?? trigger.nodeType;
        const diagnosticKey = `${trigger.id}:${behavior.id}:${action.id}`;
        diagnostics.set(diagnosticKey, {
          code: "compile.flow.legacy-repair-required",
          path: site.nodePath(action.id),
          message: `In the Region “${site.label}”, the action “${actionSpec.label}” depended on the trigger “${triggerLabel}” through a persistent Behavior: reconnect it or remove it.`,
          details: {
            ...site.namedDetails,
            triggerNodeId: trigger.id,
            triggerLabel,
            behaviorNodeId: behavior.id,
            actionNodeId: action.id,
            actionLabel: actionSpec.label,
          },
        });
      }
    }
  }
  return [...diagnostics.values()];
}

function scopedFlowStartIssues(site: FlowSite, scope: FlowScope, flow: ScopedFlow): AuthoringResourceDiagnostic[] {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const nodesById = new Map(flow.nodes.map((node) => [node.id, node]));
  for (const start of SCOPED_FLOW_START_NODES[scope]) {
    const node = nodesById.get(start.id);
    if (!node) {
      diagnostics.push({
        code: "compile.flow.start-missing",
        path: site.nodePath(start.id),
        message: "A required Start Node is missing from the Flow.",
        details: { ...site.details, nodeId: site.nodeId(start.id) },
      });
      continue;
    }
    if (node.deletable !== false || node.start !== true || node.nodeType !== start.nodeType) {
      diagnostics.push({
        code: "compile.flow.start-invalid",
        path: site.nodePath(start.id),
        message: "A required Start Node is not protected correctly.",
        details: { ...site.details, nodeId: site.nodeId(start.id), nodeType: node.nodeType },
      });
    }
  }
  return diagnostics;
}

function scopedFlowCycleIssues(site: FlowSite, flow: ScopedFlow): AuthoringResourceDiagnostic[] {
  const startNodeIds = flow.nodes.filter(isRuntimeStartNode).map((node) => node.id);
  const reachable = reachableNodeIds(startNodeIds, flow.edges);
  const nodesById = new Set(flow.nodes.map((node) => node.id));
  const outgoing = new Map<string, string[]>();
  for (const edge of flow.edges) {
    if (!reachable.has(edge.source) || !reachable.has(edge.target)) continue;
    if (!nodesById.has(edge.source) || !nodesById.has(edge.target)) continue;
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const cycleAt = startNodeIds.find((start) => hasReachableCycle(start, outgoing, visiting, visited));
  if (!cycleAt) return [];
  return [
    {
      code: "compile.flow.cycle",
      path: site.path,
      message: "The Flow contains a reachable cycle, which publication does not support.",
      details: { ...site.details, nodeId: site.nodeId(cycleAt) },
    },
  ];
}

function hasReachableCycle(
  nodeId: string,
  outgoing: Map<string, string[]>,
  visiting: Set<string>,
  visited: Set<string>,
): boolean {
  if (visiting.has(nodeId)) return true;
  if (visited.has(nodeId)) return false;
  visiting.add(nodeId);
  for (const target of outgoing.get(nodeId) ?? []) {
    if (hasReachableCycle(target, outgoing, visiting, visited)) return true;
  }
  visiting.delete(nodeId);
  visited.add(nodeId);
  return false;
}

function configIssueCode(node: ScopedFlowNode, issue: { path?: string; code?: string }): string {
  if (node.nodeType === "action.conversation" && issue.path === "conversationId") {
    return "compile.conversation-reference-missing-id";
  }
  if (issue.path === "operation" && issue.code === "invalid") return "compile.flow.operation-unsupported";
  return "compile.flow.node-incomplete";
}

function scopedFlowConfigDiagnostics(site: FlowSite, node: ScopedFlowNode): AuthoringResourceDiagnostic[] {
  return scopedFlowNodeConfigIssues(node, flowContextKeys(site.vocabulary)).map((issue) => {
    const issueSuffix = issue.path ? `.${issue.path}` : "";
    return {
      code: configIssueCode(node, issue),
      path: `${site.nodePath(node.id)}${issueSuffix}`,
      message: issue.message,
      details: {
        ...site.details,
        nodeId: site.nodeId(node.id),
        nodeType: node.nodeType,
        field: issue.path,
      },
    };
  });
}
