import {
  extensionEntryNodeConfig,
  extensionEntryNodeConfigFromCatalogItem,
  extensionEntryNodeRole,
  extensionEventInputKind,
  globalGameplayEventDescriptor,
  EXTENSION_ENTRY_NODE_TYPE,
  flowPortForExtensionPort,
  flowValueRefIssues,
  isExtensionDataInput,
  type ExtensionEntryNodeConfig,
  type ExtensionEntryNodeInput,
  type ExtensionEntryNodePort,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageExtensionCatalogItem,
} from "@apeyron-engineering/shared-types";
import { upstreamNodeIds } from "./flow-inspector-presentation";
import { sameExtensionType, validateExtensionConfiguration } from "@apeyron-engineering/shared-types/extensions";

export function matchesEntryPin(snapshot: ExtensionEntryNodeConfig, item: FlowPageExtensionCatalogItem): boolean {
  return (
    snapshot.entrySha256 === item.entrySha256 && snapshot.revision === item.revision && snapshot.origin === item.origin
  );
}

export function eventValueOptions(body: FlowPageBody, nodeId: string, port: ExtensionEntryNodePort): string[] {
  if (!extensionEventInputKind(port)) return [];
  const expected = flowPortForExtensionPort(port).valueType;
  const upstream = upstreamNodeIds(body, nodeId);
  const triggers = body.nodes.filter((node) => upstream.has(node.id));
  const events = triggers.flatMap((node) => {
    const event = globalGameplayEventDescriptor(node.nodeType);
    return event ? [event] : [];
  });
  if (
    triggers.some(
      (node) =>
        node.nodeType === EXTENSION_ENTRY_NODE_TYPE &&
        extensionEntryNodeRole(extensionEntryNodeConfig(node.config)?.ports ?? []) === "event",
    )
  )
    return [];
  const event = new Map(
    (events[0]?.contextPorts ?? [])
      .filter(
        (port) =>
          port.key !== "player" &&
          events.every((candidate) =>
            candidate.contextPorts.some((other) => other.key === port.key && other.valueType === port.valueType),
          ),
      )
      .map((port) => [port.key, port.valueType]),
  );
  const keys = [...event.keys()];
  const types = Object.fromEntries(event);
  return [...event]
    .filter(([key]) => flowValueRefIssues({ kind: "event", key }, expected, undefined, keys, types).length === 0)
    .map(([key]) => key);
}

function without<Value>(record: Record<string, Value>, key: string | undefined): Record<string, Value> {
  const next = { ...record };
  if (key !== undefined) delete next[key];
  return next;
}

function withInputs(
  snapshot: ExtensionEntryNodeConfig,
  inputs: Record<string, ExtensionEntryNodeInput>,
): Record<string, unknown> {
  const config: Record<string, unknown> = { ...snapshot };
  if (Object.keys(inputs).length) config.inputs = inputs;
  else delete config.inputs;
  return config;
}

export function withInputSource(
  snapshot: ExtensionEntryNodeConfig,
  port: ExtensionEntryNodePort,
  source: ExtensionEntryNodeInput | null,
): Record<string, unknown> {
  const inputs = without(snapshot.inputs ?? {}, port.id);
  if (!source) return withInputs(snapshot, inputs);
  inputs[port.id] = source;
  return withInputs(
    {
      ...snapshot,
      configuration: without(snapshot.configuration, port.literalField),
    },
    inputs,
  );
}

export function releaseWiredInput(body: FlowPageBody, nodeId: string, portId: string): FlowPageBody {
  const node = body.nodes.find((entry) => entry.id === nodeId);
  const snapshot = node?.nodeType === EXTENSION_ENTRY_NODE_TYPE && extensionEntryNodeConfig(node.config);
  const port = snapshot
    ? snapshot.ports.find(
        (candidate) => candidate.id === portId && candidate.direction === "input" && candidate.channel !== "execution",
      )
    : undefined;
  if (!snapshot || !port) return body;
  const config = withInputSource(snapshot, port, null);
  config.configuration = without(snapshot.configuration, port.literalField);
  return {
    ...body,
    nodes: body.nodes.map((entry) => (entry.id === nodeId ? { ...entry, config } : entry)),
  };
}

const samePort = (before: ExtensionEntryNodePort, after: ExtensionEntryNodePort | undefined) =>
  !!after &&
  before.channel === after.channel &&
  (before.type && after.type ? sameExtensionType(before.type, after.type) : before.type === after.type);

export interface EntryUpdate {
  body: FlowPageBody;
  lostWires: FlowPageEdge[];
  disconnected: string[];
  removed: string[];
}

export function updateEntryNode(
  body: FlowPageBody,
  nodeId: string,
  item: FlowPageExtensionCatalogItem,
): EntryUpdate | null {
  const node = body.nodes.find((entry) => entry.id === nodeId);
  const before = node && extensionEntryNodeConfig(node.config);
  if (!node || !before) return null;
  const fresh = extensionEntryNodeConfigFromCatalogItem(item, before.label);
  const portIn = (
    ports: readonly ExtensionEntryNodePort[],
    id: string,
    direction: ExtensionEntryNodePort["direction"],
  ) => ports.find((port) => port.id === id && port.direction === direction);
  const fits = (id: string, direction: ExtensionEntryNodePort["direction"]) => {
    const old = portIn(before.ports, id, direction);
    return !!old && samePort(old, portIn(fresh.ports, id, direction));
  };

  const lostWires = body.edges.filter((edge) => {
    const { sourcePort, targetPort } = edge;
    return (
      (edge.source === nodeId && !fits(sourcePort, "output")) || (edge.target === nodeId && !fits(targetPort, "input"))
    );
  });
  const portLabel = (id: string, direction: ExtensionEntryNodePort["direction"]) =>
    portIn(before.ports, id, direction)?.label ?? id;
  const disconnected = lostWires.map((edge) =>
    edge.target === nodeId ? portLabel(edge.targetPort, "input") : portLabel(edge.sourcePort, "output"),
  );
  const lost = new Set(lostWires.map((edge) => edge.id));
  const edges = body.edges.filter((edge) => !lost.has(edge.id));

  const nodes = new Map(item.configuration.nodes.map((entry) => [entry.id, entry]));
  const root = nodes.get(item.configuration.root);
  const removed: string[] = [];
  const configuration = { ...fresh.configuration };
  const label = (key: string) =>
    item.presentation.controls.find((control) => control.schema === root?.id && control.field === key)?.label ?? key;
  for (const [key, value] of Object.entries(before.configuration)) {
    const field = root?.kind === "object" ? root.fields.find((candidate) => candidate.key === key) : undefined;
    if (field && validateExtensionConfiguration(item.configuration, value, field.schema).length === 0)
      configuration[key] = value;
    else if (value !== null) removed.push(label(key));
  }

  const withConfig = (config: Record<string, unknown>) => ({
    ...body,
    nodes: body.nodes.map((entry) => (entry.id === nodeId ? { ...entry, config } : entry)),
    edges,
  });
  const inputs: Record<string, ExtensionEntryNodeInput> = {};
  for (const [portId, source] of Object.entries(before.inputs ?? {})) {
    const port = portIn(fresh.ports, portId, "input");
    const kept =
      !!port &&
      fits(portId, "input") &&
      isExtensionDataInput(port) &&
      (source.kind === "context" ||
        eventValueOptions(withConfig({ ...fresh, configuration }), nodeId, port).includes(source.key));
    if (kept) inputs[portId] = source;
    else removed.push(portLabel(portId, "input"));
  }

  for (const port of fresh.ports) {
    const wired = edges.some((edge) => edge.target === nodeId && edge.targetPort === port.id);
    if (port.literalField === undefined || !(wired || inputs[port.id])) continue;
    if (Object.hasOwn(before.configuration, port.literalField) && Object.hasOwn(configuration, port.literalField))
      removed.push(label(port.literalField));
    delete configuration[port.literalField];
  }
  const config: Record<string, unknown> = { ...fresh, configuration };
  if (Object.keys(inputs).length) config.inputs = inputs;
  return {
    body: withConfig(config),
    lostWires,
    disconnected: [...new Set(disconnected)],
    removed: [...new Set(removed)],
  };
}
