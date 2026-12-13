export interface PermissionContext {
  key: string;
  value: string;
}

export interface PermissionGrant {
  node: string;
  value: boolean;
  contexts: PermissionContext[];
  expiresAt: string | null;
}

export interface PermissionMetaValue {
  value: string;
  /** Additive portable visual model. Absent on legacy drafts and runtime resources. */
  style?: PermissionStyledText;
  /** Exact imported provider serialization. Cleared by the first authored edit. */
  source?: PermissionMetaSource;
  priority: number;
  contexts: PermissionContext[];
  expiresAt: string | null;
}

export interface PermissionMetadata {
  key: string;
  value: string;
  contexts: PermissionContext[];
  expiresAt: string | null;
}

export interface PermissionInheritance {
  roleId: string;
  contexts: PermissionContext[];
  expiresAt: string | null;
}

export interface UnsupportedPermissionNode {
  type: string;
  payload: Record<string, unknown>;
}

export interface PermissionRole {
  id: string;
  providerKey: string;
  displayName: string;
  weight: number | null;
  parents: PermissionInheritance[];
  permissions: PermissionGrant[];
  prefixes: PermissionMetaValue[];
  suffixes: PermissionMetaValue[];
  metadata: PermissionMetadata[];
  unsupportedNodes: UnsupportedPermissionNode[];
}

export interface PermissionTrack {
  id: string;
  providerKey: string;
  displayName: string;
  /** Exact promotion order. Group weight never sorts this array. */
  roleIds: string[];
}

export interface PermissionDraft {
  roles: PermissionRole[];
  tracks: PermissionTrack[];
  defaultRoleId: string | null;
}

export const EMPTY_PERMISSION_DRAFT: PermissionDraft = {
  roles: [],
  tracks: [],
  defaultRoleId: null,
};

export interface PermissionPresetRoleTemplate {
  key: string;
  displayName: string;
  weight: number;
  parentKey: string | null;
  permissionNodes: string[];
  prefixes: PermissionMetaValue[];
}

export interface PermissionPresetTrackTemplate {
  key: string;
  displayName: string;
  roleKeys: string[];
}

export interface PermissionPresetView {
  key: string;
  title: string;
  description: string;
  canApply: boolean;
  unavailableAbilities: string[];
  defaultRoleKey: string;
  roles: PermissionPresetRoleTemplate[];
  tracks: PermissionPresetTrackTemplate[];
}

export interface PermissionPresetCatalogueView {
  catalogRevision: string | null;
  nonExhaustive: true;
  presets: PermissionPresetView[];
}

export type PermissionPresentationKind = "command" | "capability" | "parent";

export type PermissionPresentationRisk =
  "standard" | "staff" | "advanced" | "critical";

/** Curated, non-authoritative display metadata for one exact permission node. */
export interface PermissionNodePresentation {
  /** Normalized exact lookup identity; never replaces the observed node spelling. */
  node: string;
  label: string;
  summary: string;
  category: string;
  kind: PermissionPresentationKind;
  risk: PermissionPresentationRisk;
  /** Command literals and aliases. They are searchable, not separate permission nodes. */
  searchTerms: string[];
}

/** A server-observed or configured permission node decorated with optional curated metadata. */
export interface PermissionCatalogItemView {
  node: string;
  provenance: string;
  description?: string;
  default?: string;
  sources?: string[];
  presentation?: PermissionNodePresentation;
}

export interface PermissionCatalogView {
  nonExhaustive: true;
  revision: string | null;
  items: PermissionCatalogItemView[];
}

export type PermissionProviderState =
  | "absent"
  | "provisioned_compatible"
  | "operator_compatible"
  | "incompatible"
  | "unavailable";

/** Authenticated plugin observation; provider-specific names stay out of authored resources. */
export interface PermissionProviderStatusReport {
  state: PermissionProviderState;
  providerVersion: string | null;
  apiVersion: string | null;
  requiredApiVersion: string;
  reason: string | null;
  fingerprint?: string;
  activeDeploymentId?: string;
}

export interface PermissionOperationView {
  id: string;
  kind: "import" | "refresh" | "repair";
  status: "waiting" | "players" | "completed" | "failed";
  processed: number;
  total: number | null;
  cursor: string | null;
  error: string | null;
}

export interface ServerPermissionView {
  enabled: boolean;
  provider: PermissionProviderStatusReport;
  draft: PermissionDraft;
  lockVersion: number;
  sourceHash: string | null;
  providerFingerprint: string | null;
  catalogRevision: string | null;
  activeDeploymentId: string | null;
  repairRequired: boolean;
  importDecision: "unanswered" | "accepted" | "declined";
  conflicts: Array<Record<string, unknown>>;
  /** Derived from the current draft; never persisted with raw permission grants. */
  permissionPresentations: PermissionNodePresentation[];
  lockedRoleIds: string[];
  lockedTrackIds: string[];
  operation?: PermissionOperationView | null;
}

export interface LivePlayerPermissionView {
  managed: boolean;
  readOnlyReason: string | null;
  directRoleIds: string[];
  directRoles: Array<{ id: string; displayName: string }>;
  availableRoles: Array<{ id: string; displayName: string }>;
  primaryGroup: string | null;
  tracks: Array<{
    id: string;
    displayName: string;
    currentRoleId: string | null;
    roles: Array<{ id: string; displayName: string }>;
  }>;
}
import type {
  PermissionMetaSource,
  PermissionStyledText,
} from "./permission-styled-text";
