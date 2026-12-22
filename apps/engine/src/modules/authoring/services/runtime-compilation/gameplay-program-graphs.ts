import {
  canonicalRewardPolicy,
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeConfig,
  extensionEntryNodeRole,
  extensionEventInputKind,
  flowEdgeWaitSeconds,
  isExtensionDataInput,
  type ExtensionEntryNodeConfig,
  type ScopedFlowEdge,
  type StoryCondition,
} from "@apeyron-engineering/shared-types";
import type { ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";
import { compileGameplayAction } from "./gameplay-action-graphs.ts";
import type { GameplayGraphInputs } from "./gameplay-graph-inputs.ts";
import { type GraphSource, type VariableTypes } from "./gameplay-graph-inputs.ts";
import { compileBranch, compileStoryBranch } from "./story-branch-graphs.ts";

export interface GameplayProgramPolicies {
  rewards: Record<string, { actionKey: string; cooldownSeconds: number }>;
  writes: Record<string, string>;
  durableNodes: string[];
}

export interface GameplayProgram extends GameplayProgramPolicies {
  /** Graph node id of each extension node, by the semantic node it runs. */
  extensionNodes: Record<string, string>;
}
/** Shared execution translation for guided scoped flows and global Flow Book roots. */
export function compileGameplayProgram(
  graph: ExtensionGraph,
  inputs: GameplayGraphInputs,
  semanticNodes: Array<{
    id: string;
    nodeType: string;
    config: Record<string, unknown>;
  }>,
  semanticEdges: ScopedFlowEdge[],
  startId: string,
  ownerKey: string,
  variables: VariableTypes,
  externals: VariableTypes,
  location: () => GraphSource = () => ({ node: "called", port: "origin" }),
  root?: {
    value(port: string): GraphSource;
    outputs: Array<{ port: string; condition?: GraphSource }>;
  },
): GameplayProgram {
  const nodes = new Map(semanticNodes.map((node) => [node.id, node]));
  const writes: Record<string, string> = {};
  const durableNodes: string[] = [];
  const ids = new Map(semanticNodes.map((node, i) => [node.id, `n${i}`]));
  const targets = new Map<string, string>();
  const visiting = new Set<string>();
  const rewards: GameplayProgramPolicies["rewards"] = {};
  const extensionNodes = new Map<string, string>();
  let waitIndex = 0;
  const snapshots = new Map<string, ExtensionEntryNodeConfig>();
  for (const node of semanticNodes)
    if (node.nodeType === EXTENSION_ENTRY_NODE_TYPE) {
      const snapshot = extensionEntryNodeConfig(node.config);
      if (!snapshot) throw new Error("Invalid extension node");
      snapshots.set(node.id, snapshot);
    }
  const inputPort = (edge: ScopedFlowEdge) => (snapshots.get(edge.target) ? (edge.targetPort ?? "") : "in");
  const executionEdges = (id: string, port: string) =>
    semanticEdges.filter(
      (edge) =>
        edge.source === id &&
        (edge.sourcePort ?? "out") === port &&
        (snapshots
          .get(edge.target)
          ?.ports.some(
            (entry) => entry.id === edge.targetPort && entry.direction === "input" && entry.channel === "execution",
          ) ??
          (edge.targetPort ?? "in") === "in"),
    );
  // Values and conditions an extension node reads run where they are read, not on the execution path.
  const evaluatorFor = (original: string, port: string): GraphSource => {
    if (original === startId && root) return root.value(port);
    const id = ids.get(original),
      snapshot = snapshots.get(original);
    if (!id || !snapshot) throw new Error("Missing extension value source");
    const role = extensionEntryNodeRole(snapshot.ports);
    if (role === "action") return { node: id, port };
    if (role === "event") throw new Error("Read event outputs from the trigger that starts this path");
    if (visiting.has(original)) throw new Error("Cyclic extension values");
    if (!extensionNodes.has(original)) {
      visiting.add(original);
      addExtensionNode(original, id, snapshot);
      visiting.delete(original);
    }
    return { node: id, port };
  };
  const addExtensionNode = (original: string, id: string, snapshot: ExtensionEntryNodeConfig) => {
    extensionNodes.set(original, id);
    const configuration = { ...snapshot.configuration };
    graph.nodes.push({
      id,
      entryId: snapshot.entryId,
      revision: snapshot.revision,
      configuration,
    });
    for (const [index, port] of snapshot.ports.entries()) {
      if (!isExtensionDataInput(port)) continue;
      const supplier = semanticEdges.find((edge) => edge.target === original && edge.targetPort === port.id);
      const fromEvent = snapshot.inputs?.[port.id];
      if (supplier)
        graph.edges.push({
          from: evaluatorFor(supplier.source, supplier.sourcePort ?? ""),
          to: { node: id, port: port.id },
        });
      else if (fromEvent) {
        const eventKind = extensionEventInputKind(port);
        if (!eventKind) throw new Error("Unsupported extension event input");
        inputs.value(id, `input${index}`, fromEvent, eventKind, configuration, port.id);
      }
    }
  };
  const delayed = (edge: ScopedFlowEdge): GraphSource => {
    const target = { node: targetFor(edge.target), port: inputPort(edge) },
      seconds = flowEdgeWaitSeconds(edge);
    if (!seconds) return target;
    const id = `wait${waitIndex++}`;
    graph.nodes.push({
      id,
      entryId: "theatron:gameplay.wait",
      revision: 1,
      configuration: { seconds },
    });
    graph.edges.push({ from: { node: id, port: "out" }, to: target });
    return { node: id, port: "in" };
  };
  const conditionSupplier = (original: string, node: { nodeType: string }): ScopedFlowEdge | undefined =>
    node.nodeType === "condition.gate"
      ? semanticEdges.find(
          (edge) =>
            edge.target === original &&
            ["in", "condition"].includes(edge.targetPort ?? "in") &&
            snapshots
              .get(edge.source)
              ?.ports.some(
                (port) => port.id === edge.sourcePort && port.direction === "output" && port.channel === "condition",
              ),
        )
      : undefined;
  const compileExtensionTarget = (original: string, id: string, snapshot: ExtensionEntryNodeConfig): string => {
    addExtensionNode(original, id, snapshot);
    for (const port of snapshot.ports)
      if (port.direction === "output" && port.channel === "execution")
        for (const edge of executionEdges(original, port.id))
          graph.edges.push({
            from: { node: id, port: port.id },
            to: delayed(edge),
          });
    return id;
  };
  const recordReward = (id: string, original: string, config: Record<string, unknown>) => {
    const policy = canonicalRewardPolicy(config.rewardPolicy);
    if (!policy) throw new Error("Missing gameplay reward policy");
    if (policy.mode !== "always")
      rewards[id] = {
        actionKey: original,
        cooldownSeconds: policy.mode === "once-per-publication" ? 0 : policy.durationSeconds,
      };
  };
  const routeActionEdges = (original: string, id: string, nodeType: string) => {
    for (const port of ["out", "error"]) {
      const edges = executionEdges(original, port);
      if (port === "error" && edges.length) {
        if (nodeType !== "action.command") throw new Error("Unsupported gameplay error route");
        const action = graph.nodes.find((node) => node.id === id)!;
        action.configuration = {
          ...(action.configuration as Record<string, unknown>),
          failure: "error",
        };
      }
      for (const edge of edges) graph.edges.push({ from: { node: id, port }, to: delayed(edge) });
    }
  };
  const compileActionTarget = (
    original: string,
    id: string,
    node: { nodeType: string; config: Record<string, unknown> },
  ): string => {
    compileGameplayAction(graph, inputs, variables, id, node.nodeType, node.config, ownerKey, location);
    if (["action.command", "action.variable-set", "action.player-teleport"].includes(node.nodeType))
      durableNodes.push(id);
    if (node.nodeType === "action.variable-set") writes[id] = String(node.config.variableKey);
    if (["action.player-give-item", "action.player-give-experience"].includes(node.nodeType))
      recordReward(id, original, node.config);
    routeActionEdges(original, id, node.nodeType);
    return id;
  };
  const compileGateTarget = (original: string, id: string, node: { config: Record<string, unknown> }): string => {
    const condition = node.config.condition as StoryCondition;
    if (!condition) throw new Error("Missing gameplay condition");
    return compileStoryBranch(
      graph,
      condition,
      `${id}predicate`,
      variables,
      externals,
      executionEdges(original, "out").map(delayed),
      executionEdges(original, "else").map(delayed),
    );
  };
  const compileTarget = (original: string, id: string, node: { nodeType: string; config: Record<string, unknown> }) => {
    const snapshot = snapshots.get(original);
    const supplier = conditionSupplier(original, node);
    if (supplier)
      return compileBranch(
        graph,
        `${id}branch`,
        evaluatorFor(supplier.source, supplier.sourcePort ?? ""),
        executionEdges(original, "out").map(delayed),
        executionEdges(original, "else").map(delayed),
      );
    if (node.nodeType === "condition.gate") return compileGateTarget(original, id, node);
    if (snapshot) return compileExtensionTarget(original, id, snapshot);
    return compileActionTarget(original, id, node);
  };
  const targetFor = (original: string): string => {
    if (visiting.has(original)) throw new Error("Cyclic gameplay execution");
    const existing = targets.get(original);
    if (existing) return existing;
    const node = nodes.get(original);
    if (!node) throw new Error("Missing gameplay target");
    const id = ids.get(original)!;
    visiting.add(original);
    const target = compileTarget(original, id, node);
    visiting.delete(original);
    targets.set(original, target);
    return target;
  };
  for (const { port, condition } of root?.outputs ?? [{ port: "out", condition: undefined }]) {
    const targets = executionEdges(startId, port).map(delayed);
    if (!targets.length) continue;
    if (condition) {
      const branch = compileBranch(graph, `entryBranch${graph.nodes.length}`, condition, targets, undefined);
      graph.edges.push({ from: { node: "called", port: "out" }, to: { node: branch, port: "in" } });
    } else for (const target of targets) graph.edges.push({ from: { node: "called", port: "out" }, to: target });
  }
  return { rewards, writes, durableNodes, extensionNodes: Object.fromEntries(extensionNodes) };
}
