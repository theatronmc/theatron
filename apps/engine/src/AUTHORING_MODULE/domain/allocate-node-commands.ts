import { BadRequestException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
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

/** Allocate once after receipt lookup; resolve only declared references, never matching literal text. */
export function allocateNodeCommands(
  groups: readonly (readonly PageNodeCommand[])[],
  existing: readonly FlowPageNode[],
  existingEdges: readonly { id: string }[] = [],
) {
  const occupied = new Set([...existing.map((node) => node.id), ...existingEdges.map((edge) => edge.id)]);
  for (const commands of groups)
    for (const command of commands) {
      if (command.type === "node.create") occupied.add(command.node.id);
      if (command.type === "edge.connect") occupied.add(command.edge.id);
    }
  const allocated = new Map<string, FlowPageNode>();
  const identities: AllocatedNodeIdentity[] = [];
  for (const commands of groups)
    for (const command of commands) {
      if (command.type !== "node.instantiate") continue;
      if (occupied.has(command.temporaryId) || allocated.has(command.temporaryId))
        throw new BadRequestException({
          code: "node-command.temporary-id-reused",
          message: "The temporary name must be unique within the batch.",
          temporaryId: command.temporaryId,
        });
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
  const edges = new Map<string, string>();
  for (const commands of groups)
    for (const command of commands) {
      if (command.type !== "edge.instantiate") continue;
      if (occupied.has(command.temporaryId) || edges.has(command.temporaryId) || allocated.has(command.temporaryId))
        throw new BadRequestException({
          code: "node-command.temporary-id-reused",
          message: "The temporary name must be unique within the batch.",
          temporaryId: command.temporaryId,
        });
      edges.set(command.temporaryId, randomUUID());
    }
  const resolve = (id: string) => allocated.get(id)?.id ?? id;
  const nodeTypes = new Map(existing.map((node) => [node.id, node.nodeType]));
  for (const commands of groups)
    for (const command of commands)
      if (command.type === "node.create") nodeTypes.set(command.node.id, command.node.nodeType);
  for (const node of allocated.values()) nodeTypes.set(node.id, node.nodeType);
  const references = (type: string, config: Record<string, unknown>) =>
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
      if (!identity)
        throw new BadRequestException({
          code: "node-command.reference-kind",
          message: "The temporary reference points to a different resource type.",
          nodeType: type,
          field: reference.path,
        });
      return configPathValue(target.config, identity.fields[0]!) as string;
    });
  const mapped = groups.map((commands) =>
    commands.map((original): PageNodeCommand => {
      const command = structuredClone(original);
      if (command.type === "node.instantiate") {
        const node = allocated.get(command.temporaryId)!;
        return { type: "node.create", node: { ...node, config: references(node.nodeType, node.config) } };
      }
      if (command.type === "edge.instantiate")
        return {
          type: "edge.connect",
          edge: {
            ...command.edge,
            id: edges.get(command.temporaryId)!,
            source: resolve(command.edge.source),
            target: resolve(command.edge.target),
          },
        };
      if (command.type === "edge.remove") command.edgeId = edges.get(command.edgeId) ?? command.edgeId;
      if (command.type === "node.create") {
        command.node.config = references(command.node.nodeType, command.node.config);
        const expanded = command.node.authoringMetadata?.expandedObjective;
        if (expanded) {
          expanded.questNodeId = resolve(expanded.questNodeId);
          expanded.objectiveNodeId = resolve(expanded.objectiveNodeId);
        }
      } else if (command.type === "edge.connect") {
        command.edge.source = resolve(command.edge.source);
        command.edge.target = resolve(command.edge.target);
      } else if ("nodeId" in command) {
        const allocatedNode = allocated.get(command.nodeId);
        command.nodeId = resolve(command.nodeId);
        if (command.type === "node.configure")
          command.config = references(
            nodeTypes.get(command.nodeId) ?? "",
            allocatedNode
              ? allocatedNodeConfig(allocatedNode.nodeType, allocatedNode.id, command.config)
              : command.config,
          );
        if (command.type === "node.metadata" && command.authoringMetadata?.expandedObjective) {
          command.authoringMetadata.expandedObjective.questNodeId = resolve(
            command.authoringMetadata.expandedObjective.questNodeId,
          );
          command.authoringMetadata.expandedObjective.objectiveNodeId = resolve(
            command.authoringMetadata.expandedObjective.objectiveNodeId,
          );
        }
      }
      return command;
    }),
  );
  return { groups: mapped, identities, edges: [...edges].map(([temporaryId, edgeId]) => ({ temporaryId, edgeId })) };
}
