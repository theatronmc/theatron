import {
  CONTENT_KIND,
  isRegionPolygonContained,
  REGION_PERMISSION_FIELDS,
  type AuthoringResourceDiagnostic,
  type RuntimeResource,
} from "@apeyron-engineering/shared-types";
import { RuntimeCompilationError } from "engine/modules/authoring/services/runtime-kind-compiler.registry.ts";
import type { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import { asRecord } from "./resources.ts";
import { present } from "engine/shared/present.ts";

export function resolveRegionPermissionRoles(resources: RuntimeResource[]): RuntimeResource[] {
  const permissionResource = resources.find((resource) => resource.kind === "server-permissions");
  const permissionBody = asRecord(permissionResource?.body);
  const roles = Array.isArray(permissionBody.roles) ? permissionBody.roles.map(asRecord) : [];
  const tracks = Array.isArray(permissionBody.tracks) ? permissionBody.tracks.map(asRecord) : [];
  const roleIds = new Set(roles.map((role) => role.id).filter((id): id is string => typeof id === "string"));
  const tracksById = new Map(
    tracks
      .filter((track): track is Record<string, unknown> & { id: string } => typeof track.id === "string")
      .map((track) => [track.id, track]),
  );
  const diagnostics: AuthoringResourceDiagnostic[] = [];

  const resolved = resources.map((resource) => {
    if (resource.kind !== "region") return resource;
    const body = structuredClone(resource.body);
    const flags = asRecord(body.flags);
    let restricted = false;
    for (const field of REGION_PERMISSION_FIELDS) {
      const rule = asRecord(flags[field]);
      if (rule.mode !== "roles") continue;
      restricted = true;
      const selected = Array.isArray(rule.roleIds)
        ? rule.roleIds.filter((id): id is string => typeof id === "string")
        : [];
      for (const roleId of selected) {
        if (!roleIds.has(roleId))
          diagnostics.push({
            code: "compile.region-permission-role-missing",
            path: `resources.${resource.key}.flags.${field}.roleIds`,
            message: `The Region uses a Permissions role that is not available: "${roleId}".`,
            details: { regionKey: resource.key, field, roleId },
          });
      }
      const minimumRank = asRecord(rule.minimumRank);
      if (Object.keys(minimumRank).length > 0) {
        const trackId = typeof minimumRank.trackId === "string" ? minimumRank.trackId : "";
        const minimumRoleId = typeof minimumRank.minimumRoleId === "string" ? minimumRank.minimumRoleId : "";
        const track = tracksById.get(trackId);
        const ordered = Array.isArray(track?.roleIds)
          ? track.roleIds.filter((id): id is string => typeof id === "string")
          : [];
        const threshold = ordered.indexOf(minimumRoleId);
        if (!track || threshold < 0)
          diagnostics.push({
            code: "compile.region-permission-rank-invalid",
            path: `resources.${resource.key}.flags.${field}.minimumRank`,
            message: "The Region's minimum rank is no longer available in the selected track.",
            details: { regionKey: resource.key, field, trackId, minimumRoleId },
          });
        else selected.push(...ordered.slice(threshold));
      }
      rule.roleIds = [...new Set(selected)].sort((left, right) => left.localeCompare(right));
      flags[field] = rule;
    }
    if (!restricted) return resource;
    if (!permissionResource)
      diagnostics.push({
        code: "compile.region-permission-catalog-missing",
        path: `resources.${resource.key}.flags`,
        message: "The Region uses roles, but the server's Permissions cannot be published.",
        details: { regionKey: resource.key },
      });
    body.flags = flags;
    return {
      ...resource,
      body,
      requiredCapabilities: [...new Set([...(resource.requiredCapabilities ?? []), "permissions"])].sort(
        (left, right) => left.localeCompare(right),
      ),
    };
  });
  if (diagnostics.length > 0) throw new RuntimeCompilationError(diagnostics);
  return resolved;
}

export function labelRegionBehaviors(resources: RuntimeResource[], registry: ModuleRegistry): RuntimeResource[] {
  return resources.map((resource) => {
    if (resource.kind !== CONTENT_KIND.REGION || !Array.isArray(resource.body.modules)) return resource;
    return {
      ...resource,
      body: {
        ...resource.body,
        modules: resource.body.modules.map((raw) => {
          if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
          const behavior = raw as Record<string, unknown>;
          const type = typeof behavior.type === "string" ? behavior.type : "";
          return registry.has(type) ? { ...behavior, label: registry.descriptor(type).label } : behavior;
        }),
      },
    };
  });
}

export function unavailableRegionBehaviorDiagnostics(
  resources: RuntimeResource[],
  registry: ModuleRegistry,
): AuthoringResourceDiagnostic[] {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  for (const resource of resources) {
    if (resource.kind !== CONTENT_KIND.REGION || !Array.isArray(resource.body.modules)) continue;
    const ownerKey = typeof resource.body.key === "string" ? resource.body.key : resource.key;
    const ownerLabel = resource.labels?.it ?? ownerKey;
    const seenTypes = new Set<string>();
    for (const raw of resource.body.modules) {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      diagnostics.push(
        ...regionBehaviorDiagnostics(
          resource,
          ownerKey,
          ownerLabel,
          raw as Record<string, unknown>,
          seenTypes,
          registry,
        ),
      );
    }
  }
  return diagnostics;
}

function regionBehaviorDiagnostics(
  resource: RuntimeResource,
  ownerKey: string,
  ownerLabel: string,
  behavior: Record<string, unknown>,
  seenTypes: Set<string>,
  registry: ModuleRegistry,
): AuthoringResourceDiagnostic[] {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const behaviorType = typeof behavior.type === "string" ? behavior.type : "";
  const descriptor = registry.has(behaviorType) ? registry.descriptor(behaviorType) : null;
  const behaviorId = typeof behavior.id === "string" ? behavior.id : behaviorType;
  const path = resource.key.startsWith("direct:placement/")
    ? `placements.region.${ownerKey}.modules.${behaviorId}`
    : `resources.${resource.key}.modules.${behaviorId}`;
  if (seenTypes.has(behaviorType) && descriptor?.repeatable === false) {
    diagnostics.push({
      code: "compile.region-behavior-not-repeatable",
      path,
      message: `The Region “${ownerLabel}” contains more than one instance of “${descriptor.label}”, but the runtime supports only one.`,
      details: { ownerKey, ownerLabel, behaviorId, behaviorType },
    });
  }
  seenTypes.add(behaviorType);
  if (descriptor?.runtimeSupport === "supported") return diagnostics;
  const behaviorLabel = descriptor?.label ?? behaviorType;
  const availability = descriptor?.authoringAvailability ?? "unavailable";
  diagnostics.push({
    code:
      availability === "compatibility-only"
        ? "compile.region-behavior-compatibility-only"
        : "compile.region-behavior-unavailable",
    path,
    message: `The Region “${ownerLabel}” uses “${behaviorLabel}”, which is not available on the supported runtime. ${descriptor?.authoringReason ?? "Remove the behavior before publishing."}`,
    details: {
      ownerKey,
      ownerLabel,
      behaviorId,
      behaviorType,
      availability,
      behaviorLabel,
      remediation: "remove-before-publication",
    },
  });
  return diagnostics;
}

export function resolveRegionParentReferences(resources: RuntimeResource[]): RuntimeResource[] {
  const directRegionsByAuthoredKey = new Map<string, RuntimeResource>();
  for (const resource of resources) {
    if (
      resource.kind === CONTENT_KIND.REGION &&
      resource.key.startsWith("direct:") &&
      typeof resource.body.key === "string"
    ) {
      directRegionsByAuthoredKey.set(resource.body.key, resource);
    }
  }

  for (const [childKey, child] of directRegionsByAuthoredKey) {
    const parentKey = child.body.parentKey;
    if (typeof parentKey !== "string") continue;
    if (!directRegionsByAuthoredKey.has(parentKey)) {
      throw regionParentError(
        "compile.region-parent-missing",
        childKey,
        `The Region “${childKey}” points to a parent Region that does not exist.`,
        { parentKey },
      );
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (key: string) => {
    if (visiting.has(key)) {
      throw regionParentError("compile.region-parent-cycle", key, "The parent Regions form a cycle.");
    }
    if (visited.has(key)) return;
    visiting.add(key);
    const parentKey = directRegionsByAuthoredKey.get(key)?.body.parentKey;
    if (typeof parentKey === "string") visit(parentKey);
    visiting.delete(key);
    visited.add(key);
  };
  for (const key of directRegionsByAuthoredKey.keys()) visit(key);

  for (const [childKey, child] of directRegionsByAuthoredKey) {
    const parentKey = child.body.parentKey;
    if (typeof parentKey !== "string") continue;
    const parent = present(directRegionsByAuthoredKey.get(parentKey), `parent Region ${parentKey}`);
    if (child.body.world !== parent.body.world) {
      throw regionParentError(
        "compile.region-parent-world",
        childKey,
        `The Region “${childKey}” and its parent Region must be in the same world.`,
        { parentKey },
      );
    }
    const childPriority = Number(child.body.priority ?? 0);
    const parentPriority = Number(parent.body.priority ?? 0);
    if (childPriority < parentPriority) {
      throw regionParentError(
        "compile.region-parent-priority",
        childKey,
        `The priority of the Region “${childKey}” cannot be lower than its parent Region's.`,
        { parentKey, childPriority, parentPriority },
      );
    }
    if (!isRegionPolygonContained(regionVertices(parent), regionVertices(child))) {
      throw regionParentError(
        "compile.region-parent-containment",
        childKey,
        `The Region “${childKey}” must be contained in its parent Region.`,
        { parentKey },
      );
    }
  }

  return resources.map((resource) => {
    if (resource.kind !== CONTENT_KIND.REGION || !resource.key.startsWith("direct:")) {
      return resource;
    }
    const { parentKey, ...body } = resource.body;
    if (typeof parentKey !== "string") return { ...resource, body };
    const parent = present(directRegionsByAuthoredKey.get(parentKey), `parent Region ${parentKey}`);
    return {
      ...resource,
      body: {
        ...body,
        parentResourceKey: parent.key,
      },
    };
  });
}

function regionParentError(
  code: string,
  childKey: string,
  message: string,
  details: Record<string, unknown> = {},
): RuntimeCompilationError {
  return new RuntimeCompilationError([
    {
      code,
      path: `placements.region.${childKey}.parentKey`,
      message,
      details: { childKey, ...details },
    },
  ]);
}

type RegionVertex = { x: number; z: number };

function regionVertices(resource: RuntimeResource): RegionVertex[] {
  const shape = resource.body.shape as { vertices?: RegionVertex[] } | undefined;
  return shape?.vertices ?? [];
}
