import { BadRequestException, UnprocessableEntityException } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";
import { CONTENT_KIND, canConnectFlowPorts, flowVocabularySpecs } from "@apeyron-engineering/shared-types";
import type { ModuleRegistry } from "../../modules/module.registry.ts";
import type { Placement } from "../entities/placement.entity.ts";

// A Region's Behaviours and Event flow as the save units write them (Sprint 154e-3b), moved out of the
// save-unit repository unchanged (155b-1): the `region-behaviors` and `region-flow-repair` patches,
// the Behaviours' canvas layout in the row's metadata, and the Region Event flow's vocabulary.

export function isRegionBehaviorMetadataUpdate(
  current: Record<string, unknown>,
  next: Record<string, unknown>,
): boolean {
  const currentSiblings = { ...current };
  const nextSiblings = { ...next };
  delete currentSiblings.regionBehaviorLayout;
  delete nextSiblings.regionBehaviorLayout;
  if (!isDeepStrictEqual(currentSiblings, nextSiblings)) return false;

  const layout = next.regionBehaviorLayout;
  if (layout === undefined) return true;
  if (!layout || typeof layout !== "object" || Array.isArray(layout)) return false;
  return Object.values(layout).every((candidate) => {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate))
      return false;
    const position = candidate as Record<string, unknown>;
    return (
      typeof position.x === "number" &&
      Number.isFinite(position.x) &&
      typeof position.y === "number" &&
      Number.isFinite(position.y)
    );
  });
}

export function applyRegionBehaviorsPatch(
  placement: Placement,
  requested: unknown[],
  registry: ModuleRegistry,
  allowLegacyFlowProjection = false,
): Record<string, unknown> {
  if (placement.kind !== CONTENT_KIND.REGION)
    throw new BadRequestException("Behaviors belong to a Region.");

  const currentModules = Array.isArray(placement.body.modules)
    ? placement.body.modules
    : [];
  const currentById = new Map(
    currentModules.flatMap((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return [];
      const module = value as Record<string, unknown>;
      return typeof module.id === "string" ? [[module.id, module] as const] : [];
    }),
  );
  const ids = new Set<string>();
  const counts = new Map<string, number>();
  const legacyById = allowLegacyFlowProjection
    ? legacyFlowBehaviors(placement.body.flow)
    : new Map<string, { type: string; config: Record<string, unknown> }>();

  const modules = requested.map((value, index) => {
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new UnprocessableEntityException(
        `Behavior #${index + 1} is not valid.`,
      );
    const raw = value as Record<string, unknown>;
    if (typeof raw.id !== "string" || typeof raw.type !== "string")
      throw new UnprocessableEntityException(`Behavior #${index + 1} requires id and type.`);
    if (ids.has(raw.id))
      throw new UnprocessableEntityException(`The behavior id "${raw.id}" is duplicated.`);
    ids.add(raw.id);
    counts.set(raw.type, (counts.get(raw.type) ?? 0) + 1);

    const current = currentById.get(raw.id);
    const currentRuntime = current ? behaviourFields(current) : undefined;
    const requestedRuntime = behaviourFields(raw);
    const currentConfig = recordValue(currentRuntime?.config);
    const requestedConfig = recordValue(requestedRuntime.config);
    const merged = {
      ...currentRuntime,
      ...requestedRuntime,
      config: { ...currentConfig, ...requestedConfig },
    };

    const legacy = legacyById.get(raw.id);
    if (
      !current &&
      legacy?.type === raw.type &&
      isDeepStrictEqual(legacy.config, requestedConfig)
    )
      return requestedRuntime;

    if (!registry.has(raw.type)) {
      if (!currentRuntime || currentRuntime.type !== raw.type || !isDeepStrictEqual(merged, currentRuntime))
        throw new UnprocessableEntityException(
          `The behavior "${raw.type}" is not available. You can only keep or remove the existing instance.`,
        );
      return currentRuntime;
    }

    const descriptor = registry.descriptor(raw.type);
    if (descriptor.authoringAvailability !== "available") {
      if (!currentRuntime || currentRuntime.type !== raw.type || !isDeepStrictEqual(merged, currentRuntime))
        throw new UnprocessableEntityException({
          message: `The behavior "${descriptor.label}" cannot be added or changed.`,
          reason: descriptor.authoringReason,
        });
      return currentRuntime;
    }

    const validated = registry.validateInstance(merged, index);
    return {
      ...merged,
      ...validated,
      config: {
        ...recordValue(merged.config),
        ...validated.config,
      },
    };
  });

  for (const [type, count] of counts) {
    if (count > 1 && registry.has(type) && !registry.descriptor(type).repeatable)
      throw new UnprocessableEntityException(
        `The behavior "${registry.descriptor(type).label}" can only be added once.`,
      );
  }
  return { ...placement.body, modules };
}

/** The fields a Region Behaviour holds (Sprint 155b-2): whatever else a module carries is not written. */
const BEHAVIOUR_FIELDS = ["id", "type", "schemaVersion", "config"];

function behaviourFields(module: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(BEHAVIOUR_FIELDS.filter((field) => field in module).map((field) => [field, module[field]]));
}

function legacyFlowBehaviors(
  value: unknown,
): Map<string, { type: string; config: Record<string, unknown> }> {
  const result = new Map<
    string,
    { type: string; config: Record<string, unknown> }
  >();
  if (!value || typeof value !== "object") return result;
  const nodes = (value as Record<string, unknown>).nodes;
  if (!Array.isArray(nodes)) return result;
  for (const value of nodes) {
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const node = value as Record<string, unknown>;
    if (
      typeof node.id !== "string" ||
      typeof node.nodeType !== "string" ||
      !node.nodeType.startsWith("module:")
    )
      continue;
    result.set(node.id, {
      type: node.nodeType.slice("module:".length),
      config: recordValue(node.config),
    });
  }
  return result;
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function validateRegionEventFlow(value: unknown): void {
  const flow = recordValue(value);
  if (!Array.isArray(flow.nodes) || !Array.isArray(flow.edges))
    throw new UnprocessableEntityException("The Region's Events Flow is not valid.");
  const specs = new Map(flowVocabularySpecs("region").map((spec) => [spec.type, spec]));
  const nodes = new Map<string, Record<string, unknown>>();
  for (const rawNode of flow.nodes) {
    const node = recordValue(rawNode);
    if (typeof node.id !== "string" || typeof node.nodeType !== "string")
      throw new UnprocessableEntityException("The Events Flow contains an invalid node.");
    if (node.nodeType.startsWith("module:") || !specs.has(node.nodeType))
      throw new UnprocessableEntityException(
        `The node "${node.nodeType}" does not belong to the Region's Events Flow.`,
      );
    nodes.set(node.id, node);
  }
  for (const rawEdge of flow.edges) {
    const edge = recordValue(rawEdge);
    const source = typeof edge.source === "string" ? nodes.get(edge.source) : undefined;
    const target = typeof edge.target === "string" ? nodes.get(edge.target) : undefined;
    const sourceSpec = source ? specs.get(String(source.nodeType)) : undefined;
    const targetSpec = target ? specs.get(String(target.nodeType)) : undefined;
    const sourcePort = typeof edge.sourcePort === "string" ? edge.sourcePort : "out";
    const targetPort = typeof edge.targetPort === "string" ? edge.targetPort : "in";
    if (
      !source ||
      !target ||
      !sourceSpec ||
      !targetSpec ||
      !canConnectFlowPorts(
        sourceSpec.ports.find((port) => port.id === sourcePort),
        targetSpec.ports.find((port) => port.id === targetPort),
      )
    )
      throw new UnprocessableEntityException(
        `The connection "${String(edge.id ?? "no id")}" uses incompatible ports in the Region's Events Flow.`,
      );
  }
}

/** The row's Behaviour layout kept for the Behaviours a save retains. */
export function applyRegionBehaviorMetadata(
  placement: Placement,
  requested: unknown[],
): Record<string, unknown> {
  const layout = structuredClone(recordValue(placement.authoringMetadata.regionBehaviorLayout));
  const retainedIds = new Set(
    requested.flatMap((value) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return [];
      const id = (value as Record<string, unknown>).id;
      return typeof id === "string" ? [id] : [];
    }),
  );
  for (const id of Object.keys(layout)) {
    if (!retainedIds.has(id)) delete layout[id];
  }
  return Object.keys(layout).length > 0
    ? { ...placement.authoringMetadata, regionBehaviorLayout: layout }
    : placement.authoringMetadata;
}
