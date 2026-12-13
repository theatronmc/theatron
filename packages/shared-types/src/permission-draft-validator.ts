import type {
  PermissionContext,
  PermissionDraft,
  PermissionGrant,
  PermissionMetaValue,
  PermissionMetadata,
  PermissionRole,
  PermissionTrack,
  UnsupportedPermissionNode,
} from "./permissions";
import type {
  PermissionMetaSource,
  PermissionStyledText,
} from "./permission-styled-text";
import { normalizePermissionStyledText } from "./permission-styled-text";

const PROVIDER_KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const NODE = /^[^\s]{1,200}$/;

export class PermissionDraftValidationError extends Error {
  readonly code = "INVALID_PERMISSION_DRAFT";
}

export function parsePermissionDraft(input: unknown): PermissionDraft {
  const source = object(input, "draft");
  exactKeys(source, ["roles", "tracks", "defaultRoleId"], "draft");
  const roles = array(source.roles, "draft.roles", 256).map((role, index) =>
    parseRole(role, index),
  );
  const tracks = array(source.tracks, "draft.tracks", 128).map((track, index) =>
    parseTrack(track, index),
  );
  unique(roles.map((role) => role.id), "role id");
  unique(roles.map((role) => role.providerKey), "role providerKey");
  unique(tracks.map((track) => track.id), "track id");
  unique(tracks.map((track) => track.providerKey), "track providerKey");
  const roleIds = new Set(roles.map((role) => role.id));
  for (const role of roles) {
    for (const parent of role.parents) {
      if (!roleIds.has(parent.roleId)) {
        fail(`Role ${role.id} references missing parent ${parent.roleId}.`);
      }
      if (parent.roleId === role.id) fail(`Role ${role.id} cannot inherit itself.`);
    }
  }
  rejectCycles(roles);
  for (const track of tracks) {
    unique(track.roleIds, `role in track ${track.id}`);
    for (const roleId of track.roleIds) {
      if (!roleIds.has(roleId)) {
        fail(`Track ${track.id} references missing role ${roleId}.`);
      }
    }
  }
  const defaultRoleId =
    source.defaultRoleId === null
      ? null
      : text(source.defaultRoleId, "draft.defaultRoleId", 128);
  if (defaultRoleId !== null && !roleIds.has(defaultRoleId)) {
    fail(`Default role ${defaultRoleId} does not exist.`);
  }
  return { roles, tracks, defaultRoleId };
}

function parseRole(input: unknown, index: number): PermissionRole {
  const path = `draft.roles[${index}]`;
  const value = object(input, path);
  exactKeys(
    value,
    [
      "id",
      "providerKey",
      "displayName",
      "weight",
      "parents",
      "permissions",
      "prefixes",
      "suffixes",
      "metadata",
      "unsupportedNodes",
    ],
    path,
  );
  const providerKey = text(value.providerKey, `${path}.providerKey`, 64);
  if (!PROVIDER_KEY.test(providerKey)) fail(`${path}.providerKey is invalid.`);
  const weight =
    value.weight === null
      ? null
      : integer(value.weight, `${path}.weight`, -1_000_000, 1_000_000);
  return {
    id: text(value.id, `${path}.id`, 128),
    providerKey,
    displayName: text(value.displayName, `${path}.displayName`, 128),
    weight,
    parents: array(value.parents, `${path}.parents`, 64).map((item, i) =>
      parseInheritance(item, `${path}.parents[${i}]`),
    ),
    permissions: array(value.permissions, `${path}.permissions`, 1024).map(
      (item, i) => parseGrant(item, `${path}.permissions[${i}]`),
    ),
    prefixes: array(value.prefixes, `${path}.prefixes`, 64).map((item, i) =>
      parseMetaValue(item, `${path}.prefixes[${i}]`),
    ),
    suffixes: array(value.suffixes, `${path}.suffixes`, 64).map((item, i) =>
      parseMetaValue(item, `${path}.suffixes[${i}]`),
    ),
    metadata: array(value.metadata, `${path}.metadata`, 128).map((item, i) =>
      parseMetadata(item, `${path}.metadata[${i}]`),
    ),
    unsupportedNodes: array(
      value.unsupportedNodes,
      `${path}.unsupportedNodes`,
      256,
    ).map((item, i) => parseUnsupported(item, `${path}.unsupportedNodes[${i}]`)),
  };
}

function parseTrack(input: unknown, index: number): PermissionTrack {
  const path = `draft.tracks[${index}]`;
  const value = object(input, path);
  exactKeys(value, ["id", "providerKey", "displayName", "roleIds"], path);
  const providerKey = text(value.providerKey, `${path}.providerKey`, 64);
  if (!PROVIDER_KEY.test(providerKey)) fail(`${path}.providerKey is invalid.`);
  return {
    id: text(value.id, `${path}.id`, 128),
    providerKey,
    displayName: text(value.displayName, `${path}.displayName`, 128),
    roleIds: array(value.roleIds, `${path}.roleIds`, 256).map((item, i) =>
      text(item, `${path}.roleIds[${i}]`, 128),
    ),
  };
}

function parseGrant(input: unknown, path: string): PermissionGrant {
  const value = object(input, path);
  exactKeys(value, ["node", "value", "contexts", "expiresAt"], path);
  const node = text(value.node, `${path}.node`, 200);
  if (!NODE.test(node)) fail(`${path}.node is invalid.`);
  if (typeof value.value !== "boolean") fail(`${path}.value must be boolean.`);
  return {
    node,
    value: value.value,
    contexts: contexts(value.contexts, `${path}.contexts`),
    expiresAt: expiry(value.expiresAt, `${path}.expiresAt`),
  };
}

function parseMetaValue(input: unknown, path: string): PermissionMetaValue {
  const value = object(input, path);
  exactKeysWithOptional(
    value,
    ["value", "priority", "contexts", "expiresAt"],
    ["style", "source"],
    path,
  );
  const rawValue = text(value.value, `${path}.value`, 2_048, true);
  return {
    value: rawValue,
    ...(value.style === undefined
      ? {}
      : { style: parseStyledText(value.style, `${path}.style`) }),
    ...(value.source === undefined
      ? {}
      : { source: parseMetaSource(value.source, rawValue, `${path}.source`) }),
    priority: integer(value.priority, `${path}.priority`, -1_000_000, 1_000_000),
    contexts: contexts(value.contexts, `${path}.contexts`),
    expiresAt: expiry(value.expiresAt, `${path}.expiresAt`),
  };
}

function parseStyledText(input: unknown, path: string): PermissionStyledText {
  const value = object(input, path);
  exactKeysWithOptional(value, ["text", "paint"], ["decorations"], path);
  const paintValue = object(value.paint, `${path}.paint`);
  const kind = text(paintValue.kind, `${path}.paint.kind`, 16);
  exactKeys(
    paintValue,
    kind === "solid" ? ["kind", "color"] : ["kind"],
    `${path}.paint`,
  );
  if (kind !== "solid" && kind !== "rainbow") {
    fail(`${path}.paint.kind is invalid.`);
  }
  const decorationsValue =
    value.decorations === undefined
      ? undefined
      : object(value.decorations, `${path}.decorations`);
  if (decorationsValue) {
    noExtraKeys(
      decorationsValue,
      ["bold", "italic", "underline", "strikethrough"],
      `${path}.decorations`,
    );
    if (Object.values(decorationsValue).some((enabled) => enabled !== true)) {
      fail(`${path}.decorations is invalid.`);
    }
  }
  try {
    return normalizePermissionStyledText({
      text: text(value.text, `${path}.text`, 512),
      paint:
        kind === "rainbow"
          ? { kind }
          : { kind, color: text(paintValue.color, `${path}.paint.color`, 7) },
      ...(decorationsValue
        ? { decorations: decorationsValue as PermissionStyledText["decorations"] }
        : {}),
    });
  } catch (error) {
    fail(error instanceof Error ? error.message : `${path} is invalid.`);
  }
}

function parseMetaSource(
  input: unknown,
  outerValue: string,
  path: string,
): PermissionMetaSource {
  const value = object(input, path);
  exactKeys(value, ["syntax", "value"], path);
  const syntax = text(value.syntax, `${path}.syntax`, 32);
  if (!["plain", "legacy_ampersand", "legacy_section", "minimessage", "opaque"].includes(syntax)) {
    fail(`${path}.syntax is invalid.`);
  }
  const sourceValue = text(value.value, `${path}.value`, 2_048, true);
  if (sourceValue !== outerValue) fail(`${path}.value must match the provider value.`);
  return { syntax: syntax as PermissionMetaSource["syntax"], value: sourceValue };
}

function parseMetadata(input: unknown, path: string): PermissionMetadata {
  const value = object(input, path);
  exactKeys(value, ["key", "value", "contexts", "expiresAt"], path);
  return {
    key: text(value.key, `${path}.key`, 128),
    value: text(value.value, `${path}.value`, 500, true),
    contexts: contexts(value.contexts, `${path}.contexts`),
    expiresAt: expiry(value.expiresAt, `${path}.expiresAt`),
  };
}

function parseInheritance(input: unknown, path: string) {
  const value = object(input, path);
  exactKeys(value, ["roleId", "contexts", "expiresAt"], path);
  return {
    roleId: text(value.roleId, `${path}.roleId`, 128),
    contexts: contexts(value.contexts, `${path}.contexts`),
    expiresAt: expiry(value.expiresAt, `${path}.expiresAt`),
  };
}

function expiry(input: unknown, path: string): string | null {
  const expiresAt = input === null ? null : text(input, path, 64);
  if (expiresAt !== null && !Number.isFinite(Date.parse(expiresAt))) {
    fail(`${path} must be ISO-8601.`);
  }
  return expiresAt;
}

function parseUnsupported(
  input: unknown,
  path: string,
): UnsupportedPermissionNode {
  const value = object(input, path);
  exactKeys(value, ["type", "payload"], path);
  const payload = object(value.payload, `${path}.payload`);
  if (new TextEncoder().encode(JSON.stringify(payload)).byteLength > 65_536) {
    fail(`${path}.payload is too large.`);
  }
  return { type: text(value.type, `${path}.type`, 64), payload };
}

function contexts(input: unknown, path: string): PermissionContext[] {
  const parsed = array(input, path, 16).map((item, index) => {
    const value = object(item, `${path}[${index}]`);
    exactKeys(value, ["key", "value"], `${path}[${index}]`);
    return {
      key: text(value.key, `${path}[${index}].key`, 64),
      value: text(value.value, `${path}[${index}].value`, 128),
    };
  });
  unique(
    parsed.map((context) => `${context.key}\0${context.value}`),
    `context in ${path}`,
  );
  return parsed;
}

function rejectCycles(roles: PermissionRole[]): void {
  const parents = new Map(
    roles.map((role) => [role.id, role.parents.map((parent) => parent.roleId)]),
  );
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): void => {
    if (visiting.has(id)) fail(`Role inheritance contains a cycle at ${id}.`);
    if (visited.has(id)) return;
    visiting.add(id);
    for (const parent of parents.get(id) ?? []) visit(parent);
    visiting.delete(id);
    visited.add(id);
  };
  roles.forEach((role) => visit(role.id));
}

function object(value: unknown, path: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    fail(`${path} must be an object.`);
  }
  return value as Record<string, unknown>;
}

function array(value: unknown, path: string, maximum: number): unknown[] {
  if (!Array.isArray(value) || value.length > maximum) {
    fail(`${path} must be an array with at most ${maximum} entries.`);
  }
  return value;
}

function text(
  value: unknown,
  path: string,
  maximum: number,
  allowEmpty = false,
): string {
  if (
    typeof value !== "string" ||
    value.length > maximum ||
    (!allowEmpty && value.length === 0)
  ) {
    fail(`${path} is invalid.`);
  }
  return value;
}

function integer(
  value: unknown,
  path: string,
  minimum: number,
  maximum: number,
): number {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    fail(`${path} is invalid.`);
  }
  return value;
}

function unique(values: string[], label: string): void {
  if (new Set(values).size !== values.length) fail(`Duplicate ${label}.`);
}

function exactKeys(
  value: Record<string, unknown>,
  keys: string[],
  path: string,
): void {
  const allowed = new Set(keys);
  const extra = Object.keys(value).find((key) => !allowed.has(key));
  if (extra) fail(`${path}.${extra} is not supported.`);
  const missing = keys.find((key) => !(key in value));
  if (missing) fail(`${path}.${missing} is required.`);
}

function noExtraKeys(
  value: Record<string, unknown>,
  allowedKeys: string[],
  path: string,
): void {
  const allowed = new Set(allowedKeys);
  const extra = Object.keys(value).find((key) => !allowed.has(key));
  if (extra) fail(`${path}.${extra} is not supported.`);
}

function exactKeysWithOptional(
  value: Record<string, unknown>,
  required: string[],
  optional: string[],
  path: string,
): void {
  noExtraKeys(value, [...required, ...optional], path);
  const missing = required.find((key) => !(key in value));
  if (missing) fail(`${path}.${missing} is required.`);
}

function fail(message: string): never {
  throw new PermissionDraftValidationError(message);
}
