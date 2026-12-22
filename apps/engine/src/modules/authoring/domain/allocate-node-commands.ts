import { BadRequestException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { present } from "engine/shared/present.ts";
import {
  allocatedNodeConfig,
  configPathValue,
  remapNodeConfigReferences,
  nodeFamily,
  summarizeCompositionNode,
  type AllocatedNodeIdentity,
  type FlowPageNode,
  type PageNodeCommand,
} from "@apeyron-engineering/shared-types";

type CommandGroups = readonly (readonly PageNodeCommand[])[];

function temporaryIdReused(temporaryId: string) {
  return new BadRequestException({
    code: "node-command.temporary-id-reused",
    message: "The temporary name must be unique within the batch.",
    temporaryId,
  });
}

function occupiedIds(
  groups: CommandGroups,
  existing: readonly FlowPageNode[],
  existingEdges: readonly { id: string }[],
) {
  const occupied = new Set([...existing.map((node) => node.id), ...existingEdges.map((edge) => edge.id)]);
  for (const commands of groups)
    for (const command of commands) {
      if (command.type === "node.create") occupied.add(command.node.id);
      if (command.type === "edge.connect") occupied.add(command.edge.id);
    }
  return occupied;
}

function allocateNodes(groups: CommandGroups, occupied: ReadonlySet<string>) {
  const allocated = new Map<string, FlowPageNode>();
  const identities: AllocatedNodeIdentity[] = [];
  for (const commands of groups)
    for (const command of commands) {
      if (command.type !== "node.instantiate") continue;
      if (occupied.has(command.temporaryId) || allocated.has(command.temporaryId))
        throw temporaryIdReused(command.temporaryId);
      if (!nodeFamily(command.nodeType))
        throw new BadRequestException({
          code: "node-command.unknown-family",
          message: "Unknown node family.",
          nodeType: command.nodeType,
        });
      const id = randomUUID();
      const node: FlowPageNode = {
        id,
        nodeType: command.nodeType,
        x: command.x,
        y: command.y,
        config: allocatedNodeConfig(command.nodeType, id, command.config),
      };
      allocated.set(command.temporaryId, node);
      identities.push({
        temporaryId: command.temporaryId,
        nodeId: id,
        keys: summarizeCompositionNode(node).stableKeys,
      });
    }
  return { allocated, identities };
}

function allocateEdges(
  groups: CommandGroups,
  occupied: ReadonlySet<string>,
  allocated: ReadonlyMap<string, FlowPageNode>,
) {
  const edges = new Map<string, string>();
  for (const commands of groups)
    for (const command of commands) {
      if (command.type !== "edge.instantiate") continue;
      if (occupied.has(command.temporaryId) || edges.has(command.temporaryId) || allocated.has(command.temporaryId))
        throw temporaryIdReused(command.temporaryId);
      edges.set(command.temporaryId, randomUUID());
    }
  return edges;
}

function knownNodeTypes(
  groups: CommandGroups,
  existing: readonly FlowPageNode[],
  allocated: ReadonlyMap<string, FlowPageNode>,
) {
  const nodeTypes = new Map(existing.map((node) => [node.id, node.nodeType]));
  for (const commands of groups)
    for (const command of commands)
      if (command.type === "node.create") nodeTypes.set(command.node.id, command.node.nodeType);
  for (const node of allocated.values()) nodeTypes.set(node.id, node.nodeType);
  return nodeTypes;
}

function referenceRemapper(allocated: ReadonlyMap<string, FlowPageNode>) {
  return (type: string, config: Record<string, unknown>) =>
    remapNodeConfigReferences(type, config, (value, reference) => {
      const target = allocated.get(value);
      if (!target) {
        if (value.startsWith("$"))
          throw new BadRequestException({
            code: "node-command.unresolved-reference",
            message: "Unknown temporary reference.",
            nodeType: type,
            field: reference.path,
          });
        return value;
      }
      if (reference.kind === "node" && reference.acceptsNodeTypes.includes(target.nodeType)) return target.id;
      const identity =
        reference.kind === "resource"
          ? nodeFamily(target.nodeType)?.identities.find((identity) => identity.resourceKind === reference.resourceKind)
          : undefined;
      const [field] = identity?.fields ?? [];
      if (!field)
        throw new BadRequestException({
          code: "node-command.reference-kind",
          message: "The temporary reference points to a different resource type.",
          nodeType: type,
          field: reference.path,
        });
      return configPathValue(target.config, field) as string;
    });
}

interface MappingContext {
  allocated: ReadonlyMap<string, FlowPageNode>;
  edges: ReadonlyMap<string, string>;
  nodeTypes: ReadonlyMap<string, string>;
  resolve: (id: string) => string;
  references: (type: string, config: Record<string, unknown>) => Record<string, unknown>;
}

function mapNodeCreate(command: Extract<PageNodeCommand, { type: "node.create" }>, context: MappingContext) {
  command.node.config = context.references(command.node.nodeType, command.node.config);
  const expanded = command.node.authoringMetadata?.expandedObjective;
  if (expanded) {
    expanded.questNodeId = context.resolve(expanded.questNodeId);
    expanded.objectiveNodeId = context.resolve(expanded.objectiveNodeId);
  }
}

function mapNodeTargetedCommand(command: Extract<PageNodeCommand, { nodeId: string }>, context: MappingContext) {
  const allocatedNode = context.allocated.get(command.nodeId);
  command.nodeId = context.resolve(command.nodeId);
  if (command.type === "node.configure")
    command.config = context.references(
      context.nodeTypes.get(command.nodeId) ?? "",
      allocatedNode ? allocatedNodeConfig(allocatedNode.nodeType, allocatedNode.id, command.config) : command.config,
    );
  if (command.type === "node.metadata" && command.authoringMetadata?.expandedObjective) {
    command.authoringMetadata.expandedObjective.questNodeId = context.resolve(
      command.authoringMetadata.expandedObjective.questNodeId,
    );
    command.authoringMetadata.expandedObjective.objectiveNodeId = context.resolve(
      command.authoringMetadata.expandedObjective.objectiveNodeId,
    );
  }
}

function mapCommand(original: PageNodeCommand, context: MappingContext): PageNodeCommand {
  const command = structuredClone(original);
  if (command.type === "node.instantiate") {
    const node = present(context.allocated.get(command.temporaryId), `allocated node ${command.temporaryId}`);
    return { type: "node.create", node: { ...node, config: context.references(node.nodeType, node.config) } };
  }
  if (command.type === "edge.instantiate")
    return {
      type: "edge.connect",
      edge: {
        ...command.edge,
        id: present(context.edges.get(command.temporaryId), `allocated edge ${command.temporaryId}`),
        source: context.resolve(command.edge.source),
        target: context.resolve(command.edge.target),
      },
    };
  if (command.type === "edge.remove") command.edgeId = context.edges.get(command.edgeId) ?? command.edgeId;
  if (command.type === "node.create") {
    mapNodeCreate(command, context);
  } else if (command.type === "edge.connect") {
    command.edge.source = context.resolve(command.edge.source);
    command.edge.target = context.resolve(command.edge.target);
  } else if ("nodeId" in command) {
    mapNodeTargetedCommand(command, context);
  }
  return command;
}

export function allocateNodeCommands(
  groups: CommandGroups,
  existing: readonly FlowPageNode[],
  existingEdges: readonly { id: string }[] = [],
) {
  const occupied = occupiedIds(groups, existing, existingEdges);
  const { allocated, identities } = allocateNodes(groups, occupied);
  const edges = allocateEdges(groups, occupied, allocated);
  const context: MappingContext = {
    allocated,
    edges,
    nodeTypes: knownNodeTypes(groups, existing, allocated),
    resolve: (id) => allocated.get(id)?.id ?? id,
    references: referenceRemapper(allocated),
  };
  const mapped = groups.map((commands) => commands.map((original) => mapCommand(original, context)));
  return { groups: mapped, identities, edges: [...edges].map(([temporaryId, edgeId]) => ({ temporaryId, edgeId })) };
}
