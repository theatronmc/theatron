import type {
  PermissionDraft,
  PermissionGrant,
  PermissionPresetView,
  PermissionRole,
  PermissionTrack,
} from "@apeyron-engineering/shared-types";
import { parsePermissionDraft } from "@apeyron-engineering/shared-types";

export interface InheritedPermissionGrant {
  grant: PermissionGrant;
  sourceRoleId: string;
  sourceRoleName: string;
}

export interface NewPermissionRoleValues {
  id: string;
  displayName: string;
  existingProviderKeys: string[];
  weight: number | null;
  parentRoleId: string | null;
}

export interface AppliedPermissionPreset {
  draft: PermissionDraft;
  roleIdsByKey: Record<string, string>;
}

export function applyPermissionPreset(
  draft: PermissionDraft,
  preset: PermissionPresetView,
  createId: () => string = () => crypto.randomUUID(),
): AppliedPermissionPreset {
  if (!preset.canApply)
    throw new Error("The Permission Preset is not available for this server.");

  const existingFoundation =
    draft.defaultRoleId &&
    draft.roles.some((role) => role.id === draft.defaultRoleId)
      ? draft.defaultRoleId
      : null;
  const roleIdsByKey: Record<string, string> = existingFoundation
    ? { [preset.defaultRoleKey]: existingFoundation }
    : {};
  const displayNames = new Set(
    draft.roles.map((role) => role.displayName.toLowerCase()),
  );
  const roleProviderKeys = new Set(
    draft.roles.map((role) => role.providerKey.toLowerCase()),
  );
  const roles = [...draft.roles];

  for (const template of preset.roles) {
    if (existingFoundation && template.key === preset.defaultRoleKey) continue;
    const parentId = template.parentKey
      ? roleIdsByKey[template.parentKey]
      : null;
    if (template.parentKey && !parentId)
      throw new Error(
        `Permission Preset parent is missing: ${template.parentKey}`,
      );
    const id = createId();
    roleIdsByKey[template.key] = id;
    roles.push({
      id,
      providerKey: uniquePresetProviderKey(template.key, roleProviderKeys),
      displayName: uniquePresetDisplayName(
        template.displayName,
        `${preset.title} preset`,
        displayNames,
      ),
      weight: template.weight,
      parents: parentId
        ? [{ roleId: parentId, contexts: [], expiresAt: null }]
        : [],
      permissions: template.permissionNodes.map((node) => ({
        node,
        value: true,
        contexts: [],
        expiresAt: null,
      })),
      prefixes: structuredClone(template.prefixes),
      suffixes: [],
      metadata: [],
      unsupportedNodes: [],
    });
  }

  const trackDisplayNames = new Set(
    draft.tracks.map((track) => track.displayName.toLowerCase()),
  );
  const trackProviderKeys = new Set(
    draft.tracks.map((track) => track.providerKey.toLowerCase()),
  );
  const tracks = [
    ...draft.tracks,
    ...preset.tracks.map((template) => {
      const roleIds = template.roleKeys.map((key) => roleIdsByKey[key]);
      if (roleIds.some((id) => !id))
        throw new Error(
          `Permission Preset track references an unknown role: ${template.key}`,
        );
      return {
        id: createId(),
        providerKey: uniquePresetProviderKey(template.key, trackProviderKeys),
        displayName: uniquePresetDisplayName(
          template.displayName,
          `${preset.title} preset`,
          trackDisplayNames,
        ),
        roleIds,
      };
    }),
  ];

  const candidate = {
    roles,
    tracks,
    defaultRoleId:
      existingFoundation ?? roleIdsByKey[preset.defaultRoleKey] ?? null,
  };
  const validated = parsePermissionDraft(candidate);

  return {
    draft: validated,
    roleIdsByKey,
  };
}

export function createPermissionRole(
  values: NewPermissionRoleValues,
): PermissionRole {
  return {
    id: values.id,
    displayName: values.displayName,
    providerKey: createProviderKey(
      values.displayName,
      values.existingProviderKeys,
    ),
    weight: values.weight,
    parents: values.parentRoleId
      ? [{ roleId: values.parentRoleId, contexts: [], expiresAt: null }]
      : [],
    permissions: [],
    prefixes: [],
    suffixes: [],
    metadata: [],
    unsupportedNodes: [],
  };
}

export function addPermissionRole(
  draft: PermissionDraft,
  role: PermissionRole,
  makeDefault: boolean,
): PermissionDraft {
  return {
    ...draft,
    roles: [...draft.roles, role],
    defaultRoleId: makeDefault ? role.id : draft.defaultRoleId,
  };
}

export function deletePermissionRole(
  draft: PermissionDraft,
  roleId: string,
): PermissionDraft {
  return {
    roles: draft.roles
      .filter((role) => role.id !== roleId)
      .map((role) => ({
        ...role,
        parents: role.parents.filter((parent) => parent.roleId !== roleId),
      })),
    tracks: draft.tracks.map((track) => ({
      ...track,
      roleIds: track.roleIds.filter((candidate) => candidate !== roleId),
    })),
    defaultRoleId: draft.defaultRoleId === roleId ? null : draft.defaultRoleId,
  };
}

export function createPermissionTrack(values: {
  id: string;
  displayName: string;
  existingProviderKeys: string[];
}): PermissionTrack {
  return {
    id: values.id,
    displayName: values.displayName,
    providerKey: createProviderKey(
      values.displayName,
      values.existingProviderKeys,
    ),
    roleIds: [],
  };
}

function createProviderKey(
  displayName: string,
  existingProviderKeys: string[],
): string {
  const normalized = displayName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 128);
  const base = normalized || "permission";
  const existing = new Set(existingProviderKeys);
  if (!existing.has(base)) return base;

  for (let suffix = 2; ; suffix += 1) {
    const suffixText = `_${suffix}`;
    const candidate = `${base.slice(0, 128 - suffixText.length)}${suffixText}`;
    if (!existing.has(candidate)) return candidate;
  }
}

function uniquePresetDisplayName(
  base: string,
  collisionLabel: string,
  existing: Set<string>,
): string {
  if (!existing.has(base.toLowerCase())) {
    existing.add(base.toLowerCase());
    return base;
  }
  for (let suffix = 1; ; suffix += 1) {
    const candidate =
      suffix === 1
        ? `${base} (${collisionLabel})`
        : `${base} (${collisionLabel} ${suffix})`;
    const normalized = candidate.toLowerCase();
    if (!existing.has(normalized)) {
      existing.add(normalized);
      return candidate;
    }
  }
}

function uniquePresetProviderKey(base: string, existing: Set<string>): string {
  const normalized = base.toLowerCase();
  if (!existing.has(normalized)) {
    existing.add(normalized);
    return normalized;
  }
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${normalized}-${suffix}`;
    if (!existing.has(candidate)) {
      existing.add(candidate);
      return candidate;
    }
  }
}

export function initialPermissionRoleId(draft: PermissionDraft): string | null {
  if (
    draft.defaultRoleId &&
    draft.roles.some((role) => role.id === draft.defaultRoleId)
  ) {
    return draft.defaultRoleId;
  }
  return draft.roles[0]?.id ?? null;
}

export function initialPermissionTrackId(
  draft: PermissionDraft,
  preferredId?: string | null,
): string | null {
  if (preferredId && draft.tracks.some((track) => track.id === preferredId)) {
    return preferredId;
  }
  return draft.tracks[0]?.id ?? null;
}

export function inheritedPermissionGrants(
  role: PermissionRole,
  roles: PermissionRole[],
): InheritedPermissionGrant[] {
  const rolesById = new Map(
    roles.map((candidate) => [candidate.id, candidate]),
  );
  const visited = new Set<string>();
  const inherited: InheritedPermissionGrant[] = [];

  function collect(parentRoleId: string): void {
    if (visited.has(parentRoleId)) return;
    visited.add(parentRoleId);

    const parent = rolesById.get(parentRoleId);
    if (!parent) return;

    inherited.push(
      ...parent.permissions.map((grant) => ({
        grant,
        sourceRoleId: parent.id,
        sourceRoleName: parent.displayName,
      })),
    );
    parent.parents.forEach((ancestor) => collect(ancestor.roleId));
  }

  role.parents.forEach((parent) => collect(parent.roleId));
  return inherited;
}
