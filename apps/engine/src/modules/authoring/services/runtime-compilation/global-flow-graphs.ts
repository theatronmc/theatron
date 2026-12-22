import {
  extensionEntryNodeConfig,
  extensionEntryNodeRole,
  globalGameplayEventDescriptor,
  type PublishCaptureCandidate,
  type StoryVariableBody,
} from "@apeyron-engineering/shared-types";
import { extensionDigest, type ExtensionGraph } from "@apeyron-engineering/shared-types/extensions";
import { GameplayGraphInputs, type GraphSource, type VariableTypes } from "./gameplay-graph-inputs.ts";
import { compileGameplayProgram, type GameplayProgramPolicies } from "./gameplay-program-graphs.ts";

import { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";
import type { FlowPageEdge } from "@apeyron-engineering/shared-types";
import {
  flowPageNodePath,
  type ExtensionPageNodeSource,
  type ExtensionPageNodes,
} from "engine/modules/authoring/ports/flow-page-paths.port.ts";
import { present } from "engine/shared/present.ts";

export interface GlobalFlowProgram extends GameplayProgramPolicies {
  pageNodes: ExtensionPageNodes;
  forwarder?: { key: string; graph: ExtensionGraph; source: ExtensionPageNodeSource };
  key: string;
  graph: ExtensionGraph;
  root: string;
  label: string;
  ownerKey: string;
  ownerLabel: string;
  trigger: { id: string; nodeType: string; config: Record<string, unknown> };
}

class EventInputs extends Map<string, GraphSource> {
  constructor(
    private readonly graph: ExtensionGraph,
    private readonly types: Map<string, GraphSource["type"] | "dynamic">,
  ) {
    super();
  }
  override get(key: string, expectedType?: string): GraphSource | undefined {
    const declared = this.types.get(key);
    if (!declared) return undefined;
    const type = declared === "dynamic" ? (expectedType ?? "text") : declared;
    const memo = `${key}:${type}`,
      previous = super.get(memo);
    if (previous) return previous;
    const source = {
      node: `event${this.size}`,
      port: "result",
      type: type === "text" ? ("string" as const) : (type as GraphSource["type"]),
    };
    this.graph.nodes.push({
      id: source.node,
      entryId: `theatron:gameplay.event-${type}`,
      revision: 1,
      configuration: { key },
    });
    this.graph.edges.push({ from: { node: "called", port: "event" }, to: { node: source.node, port: "event" } });
    this.set(memo, source);
    return source;
  }
}

function contextPortType(
  valueType: string,
  variableType: StoryVariableBody["type"] | undefined,
): GraphSource["type"] | "dynamic" {
  if (valueType === "story-value") return variableType === "enum" ? "string" : (variableType ?? "dynamic");
  if (valueType === "integer") return "integer";
  return valueType === "number" ? "decimal" : "string";
}

export function compileGlobalFlowGraphs(
  candidate: PublishCaptureCandidate,
  variables: VariableTypes,
  externals: VariableTypes,
): GlobalFlowProgram[] {
  return (candidate.flowBook?.compiledGraphs ?? []).map((semantic) => {
    const start = present(
      semantic.nodes.find((node) => node.id === semantic.rootNodeId),
      `root node of global flow ${semantic.id}`,
    );
    const descriptor = globalGameplayEventDescriptor(start.nodeType);
    const event = semantic.eventType === "extension.event" ? extensionEntryNodeConfig(start.config) : undefined;
    if (!descriptor && !event) throw new Error("Missing global event contract");
    const digest = extensionDigest(semantic.id);
    const triggerSource = event
      ? { pageId: start.pageId, nodeId: start.id, label: start.pageLabel, node: event }
      : undefined;
    const graph: ExtensionGraph = {
      protocol: 1,
      scope: "server",
      nodes: [{ id: "called", entryId: "theatron:gameplay.global-called", revision: 1, configuration: {} }],
      edges: [],
    };
    const types = new Map<string, GraphSource["type"] | "dynamic">();
    for (const key of ["player", "player.name", "player_uuid", "player.uuid", "world"]) types.set(key, "string");
    for (const key of ["x", "y", "z"]) types.set(key, "integer");
    for (const port of descriptor?.contextPorts ?? []) {
      const variable = variables.get(String(start.config.variableKey));
      const type = contextPortType(port.valueType, variable?.type);
      types.set(`event.${port.key}`, type);
    }
    const context = new EventInputs(graph, types),
      inputs = new GameplayGraphInputs(graph, variables, context, externals);
    let location: GraphSource | undefined;
    const eventLocation = () => {
      if (!location) {
        location = { node: "eventLocation", port: "result" };
        graph.nodes.push({
          id: location.node,
          entryId: "theatron:gameplay.event-location",
          revision: 1,
          configuration: {},
        });
        graph.edges.push({ from: { node: "called", port: "event" }, to: { node: location.node, port: "event" } });
      }
      return location;
    };
    const ownerKey = `flow-page:${semantic.rootPageId}`;
    const bridge = triggerSource ? extensionEventBridge(graph, triggerSource, semantic.edges, digest) : undefined;
    const { extensionNodes, ...policies } = compileGameplayProgram(
      graph,
      inputs,
      semantic.nodes.map((node) => ({
        ...node,
        config:
          node.nodeType === "condition.gate" ? { ...node.config, condition: node.conditions?.condition } : node.config,
      })),
      semantic.edges,
      semantic.rootNodeId,
      ownerKey,
      variables,
      externals,
      eventLocation,
      bridge?.root,
    );
    const pageNodes: ExtensionPageNodes = Object.fromEntries(
      semantic.nodes.flatMap((node) => {
        const graphId = Object.hasOwn(extensionNodes, node.id) ? extensionNodes[node.id] : undefined;
        const snapshot = graphId && extensionEntryNodeConfig(node.config);
        return snapshot
          ? [[graphId, { pageId: node.pageId, nodeId: node.id, label: node.pageLabel, node: snapshot }]]
          : [];
      }),
    );
    return {
      key: `module:global/${digest}`,
      graph,
      root: "called",
      label: start.pageLabel,
      ownerKey,
      ownerLabel: start.pageLabel,
      trigger: {
        id: semantic.rootNodeId,
        nodeType: start.nodeType,
        config: bridge ? { eventType: "extension.event", pageDigest: digest } : start.config,
      },
      pageNodes,
      ...policies,
      ...(bridge && triggerSource
        ? {
            forwarder: { key: `flow-page-extension-trigger/${digest}`, graph: bridge.forwarder, source: triggerSource },
          }
        : {}),
    };
  });
}

const MAX_FORWARDED_FIELDS = 30;

function extensionEventBridge(
  callable: ExtensionGraph,
  source: ExtensionPageNodeSource,
  edges: FlowPageEdge[],
  digest: string,
) {
  const snapshot = source.node;
  const fail = (code: string, message: string): never => {
    throw new RuntimeCompilationError([{ code, path: flowPageNodePath(source), message }]);
  };
  if (extensionEntryNodeRole(snapshot.ports) !== "event")
    fail("extension.entry-family", "Use an event entry as a Flow Page trigger.");
  const outputPorts = snapshot.ports.filter((port) => port.direction === "output");
  const executionPorts = outputPorts.filter((port) => port.channel === "execution");
  const dataPorts = outputPorts.filter(
    (port) =>
      port.channel !== "execution" &&
      edges.some((edge) => edge.source === source.nodeId && edge.sourcePort === port.id),
  );
  const names = [...new Set(dataPorts.map((port) => port.context))];
  if (names.length > MAX_FORWARDED_FIELDS)
    fail("extension.trigger-limit", "An extension trigger can forward up to 30 event values.");
  const readers = new Map<string, GraphSource>();
  const root = {
    outputs: executionPorts.map((port, index) => {
      if (
        executionPorts.length === 1 ||
        !edges.some((edge) => edge.source === source.nodeId && edge.sourcePort === port.id)
      )
        return { port: port.id };
      const node = `entryOutput${index}`;
      callable.nodes.push({
        id: node,
        entryId: "theatron:gameplay.event-is-output",
        revision: 1,
        configuration: { output: port.id },
      });
      callable.edges.push({ from: { node: "called", port: "event" }, to: { node, port: "event" } });
      return { port: port.id, condition: { node, port: "result" } };
    }),
    value(portId: string): GraphSource {
      const existing = readers.get(portId);
      if (existing) return existing;
      const port = dataPorts.find((entry) => entry.id === portId);
      const kind = port?.type?.kind;
      if (!port?.context || !kind || kind === "reference" || kind === "structured") {
        return fail(
          "extension.trigger-value",
          "Extension triggers can forward text, whole numbers, decimals and booleans.",
        );
      }
      const node = `entryValue${readers.size}`;
      const reader = kind === "boolean" && port.channel === "value" ? "boolean-value" : kind;
      callable.nodes.push({
        id: node,
        entryId: `theatron:gameplay.event-${reader}`,
        revision: 1,
        configuration: { key: `extension.${names.indexOf(port.context)}` },
      });
      callable.edges.push({ from: { node: "called", port: "event" }, to: { node, port: "event" } });
      const value = { node, port: "result" };
      readers.set(portId, value);
      return value;
    },
  };
  const forwarder: ExtensionGraph = {
    protocol: 1,
    scope: snapshot.scopes.length === 1 && snapshot.scopes[0] === "player" ? "player" : "server",
    nodes: [
      { id: "trigger", entryId: snapshot.entryId, revision: snapshot.revision, configuration: snapshot.configuration },
    ],
    edges: [],
  };
  for (const [index, port] of executionPorts.entries()) {
    if (!edges.some((edge) => edge.source === source.nodeId && edge.sourcePort === port.id)) continue;
    const id = `forward${index}`;
    forwarder.nodes.push({
      id,
      entryId: "theatron:gameplay.forward-event",
      revision: 1,
      configuration: { page: digest, output: port.id, fields: names.join(",") },
    });
    forwarder.edges.push({ from: { node: "trigger", port: port.id }, to: { node: id, port: "in" } });
  }
  return { forwarder, root };
}
