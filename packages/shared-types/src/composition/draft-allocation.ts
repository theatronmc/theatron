import type { BookPageBody } from "./book-pages";
import { nodeFamily } from "./families";
import { configPathValue, remapNodeConfigReferences } from "./node-identity";
import { pageNodeCommandsBetween, type PageNodeCommand } from "./node-commands";

type DraftNode = BookPageBody["nodes"][number];
type NodeIdentity = NonNullable<ReturnType<typeof nodeFamily>>["identities"][number];

function identityFields(identity: NodeIdentity): string[] {
  return [...identity.fields, ...(identity.optionalFields ?? [])];
}

function assertResourceIdentitiesUnique(nodes: readonly DraftNode[]) {
  const owners = new Map<string, string>();
  for (const node of nodes)
    for (const identity of nodeFamily(node.nodeType)?.identities ?? []) {
      if (!identity.resourceKind) continue;
      for (const field of identityFields(identity)) {
        const key = configPathValue(node.config, field);
        if (typeof key !== "string") continue;
        const claim = `${identity.resourceKind}\0${key}`;
        if (owners.has(claim) && owners.get(claim) !== node.id)
          throw new Error("Two nodes claim the same resource identity; resolve the collision before saving.");
        owners.set(claim, node.id);
      }
    }
}

function candidateResourceAliases(candidates: readonly DraftNode[], aliases: ReadonlyMap<string, string>) {
  const resourceAliases = new Map<string, string>();
  for (const node of candidates)
    for (const identity of nodeFamily(node.nodeType)!.identities) {
      if (!identity.resourceKind) continue;
      for (const field of identityFields(identity)) {
        const key = configPathValue(node.config, field);
        if (typeof key === "string") resourceAliases.set(`${identity.resourceKind}\0${key}`, aliases.get(node.id)!);
      }
    }
  return resourceAliases;
}

/**
 * Convert new local canvas identities into temporary command names. Existing identities (including
 * replacements) remain stable. Quest-owned state still uses its complete transition save adapter.
 * Do not use for inter-page moves: those deliberately preserve existing node identities.
 */
export function pageDraftAllocationCommands(before: BookPageBody, after: BookPageBody): PageNodeCommand[] {
  const commands = pageNodeCommandsBetween(before, after);
  const existing = new Set(before.nodes.map((node) => node.id));
  const candidates = after.nodes.filter(
    (node) =>
      !existing.has(node.id) &&
      nodeFamily(node.nodeType) &&
      !nodeFamily(node.nodeType)!.identities.some((identity) =>
        ["quest", "objective", "reward"].includes(identity.resourceKind ?? ""),
      ),
  );
  const aliases = new Map(candidates.map((node, index) => [node.id, `$node-${after.pageId}-${index}`]));
  assertResourceIdentitiesUnique(after.nodes);
  const resourceAliases = candidateResourceAliases(candidates, aliases);
  const resolve = (id: string) => aliases.get(id) ?? id;
  const config = (type: string, value: Record<string, unknown>) =>
    remapNodeConfigReferences(type, value, (key, reference) =>
      reference.kind === "node" ? resolve(key) : (resourceAliases.get(`${reference.resourceKind}\0${key}`) ?? key),
    );
  const existingEdges = new Set(before.edges.map((edge) => edge.id));
  return commands.flatMap((command, index): PageNodeCommand[] => {
    if (command.type === "node.create") {
      const node = command.node;
      const temporaryId = aliases.get(node.id);
      if (!temporaryId) return [{ ...command, node: { ...node, config: config(node.nodeType, node.config) } }];
      return [
        {
          type: "node.instantiate",
          temporaryId,
          nodeType: node.nodeType,
          config: config(node.nodeType, node.config),
          x: node.x,
          y: node.y,
        },
        ...(node.authoringMetadata
          ? [{ type: "node.metadata" as const, nodeId: temporaryId, authoringMetadata: node.authoringMetadata }]
          : []),
      ];
    }
    if (command.type === "node.configure") {
      const node = after.nodes.find((node) => node.id === command.nodeId)!;
      return [{ ...command, config: config(node.nodeType, command.config) }];
    }
    if (command.type === "edge.connect") {
      const { id, ...edge } = command.edge;
      const binding = { ...edge, source: resolve(edge.source), target: resolve(edge.target) };
      return existingEdges.has(id)
        ? [{ type: "edge.connect", edge: { id, ...binding } }]
        : [{ type: "edge.instantiate", temporaryId: `$edge-${after.pageId}-${index}`, edge: binding }];
    }
    return [command];
  });
}
