import { decodeItemBaseAttack, itemBaseAttackSummary, replaceItemBaseAttack } from "./item-base-attack";
import type { ContentPropertyValue } from "./content-definition-v2";
import { itemMechanicPresetName, itemMechanicPresetSummary, type ItemMechanicReview } from "./item-mechanic-review";
import { ITEM_MECHANIC_PRESET_TYPES } from "./item-mechanic-presets";
import type { CapturedFlowBook } from "./authoring";
import { canonicalJson, type RuntimeResource, type RuntimeSnapshotManifest } from "./runtime-snapshot";
import { NPC_APPEARANCE_SCALE_PROPERTY, resolveEffectiveNpcScale } from "./npc-scale";
import { REGION_POLICY_LABELS } from "./region-policy";
import { flowBookReviewChanges } from "./flow-book-review";
import type { PublicationScope } from "./publication-scope";
import { compareCodeUnits } from "./code-unit-order";

export type PublicationChangeType = "added" | "modified" | "removed";
export type PublicationGroupId = "quests" | "npcs" | "items" | "world" | "server-rules" | "permissions";

export interface PublicationChangeCounts {
  added: number;
  modified: number;
  removed: number;
}

/** Immutable compare-and-set identity returned by preview and echoed by acceptance. */
export interface PublicationReviewToken {
  sourceHash: string;
  candidateContentHash: string | null;
  activeContentHash: string | null;
  activeDeploymentId: string | null;
  /** Omitted by legacy callers: full publication remains the default. */
  scope?: PublicationScope;
  /** Source identity of the selected scope, required for scoped acceptance. */
  scopeSourceHash?: string;
}

export interface PublicationFieldChange {
  field: string;
  label: string;
  before: string | null;
  after: string | null;
}

export interface PublicationChange {
  key: string;
  type: PublicationChangeType;
  category: string;
  label: string;
  summary: string;
  fields: PublicationFieldChange[];
  /** Related semantic changes rendered below this product resource. */
  children?: PublicationChange[];
  /** False for a recognizable unchanged owner introduced only as a hierarchy container. */
  counted?: boolean;
}

export interface PublicationChangeGroup {
  id: PublicationGroupId;
  label: string;
  counts: PublicationChangeCounts;
  changes: PublicationChange[];
}

export interface PublicationReviewDiff {
  counts: PublicationChangeCounts;
  groups: PublicationChangeGroup[];
}

/** Product-facing, non-blocking guidance discovered while reviewing a valid publication. */
export interface PublicationReviewAdvisory {
  code: string;
  path: string;
  message: string;
  details?: Record<string, unknown>;
}

/** Runtime-facing summary shown before publication of Global/Scoped Flow content. */
export interface PublicationFlowRuntimeSummary {
  eventFamilies: string[];
  actionTypes: string[];
  commandCount: number;
  commandModes: { server: number; player: number };
  dynamicStoryDependencies: string[];
  requiredCapabilities: string[];
}

export function buildPublicationFlowRuntimeSummary(
  manifest: RuntimeSnapshotManifest | null,
): PublicationFlowRuntimeSummary {
  const events = new Set<string>();
  const actions = new Set<string>();
  const story = new Set<string>();
  let commandCount = 0;
  const commandModes = { server: 0, player: 0 };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== "object") {
      if (typeof value === "string") {
        const matches = value.matchAll(/\{variable:([^{}]+)\}/g);
        for (const match of matches) {
          const name = match.at(1);
          if (name !== undefined) story.add(name);
        }
      }
      return;
    }
    const record = value as Record<string, unknown>;
    if (record.kind === "story-variable" && typeof record.variableKey === "string") story.add(record.variableKey);
    if (typeof record.nodeType === "string") {
      if (record.nodeType.startsWith("event.")) events.add(record.nodeType);
      if (record.nodeType.startsWith("action.")) actions.add(record.nodeType);
      if (record.nodeType === "action.command") {
        commandCount += 1;
        const mode =
          record.config &&
          typeof record.config === "object" &&
          (record.config as Record<string, unknown>).executeAs === "player"
            ? "player"
            : "server";
        commandModes[mode] += 1;
      }
    }
    Object.values(record).forEach(visit);
  };
  for (const resource of manifest?.resources ?? []) {
    if (!resource.kind.startsWith("theatron:flow.")) continue;
    const body =
      resource.kind === "theatron:flow.global" && resource.body.flow && typeof resource.body.flow === "object"
        ? resource.body.flow
        : resource.body;
    visit(body);
  }
  return {
    eventFamilies: [...events].sort(compareCodeUnits),
    actionTypes: [...actions].sort(compareCodeUnits),
    commandCount,
    commandModes,
    dynamicStoryDependencies: [...story].sort(compareCodeUnits),
    requiredCapabilities: [...new Set(manifest?.requiredCapabilities ?? [])].sort(compareCodeUnits),
  };
}

const GROUPS: Array<{ id: PublicationGroupId; label: string }> = [
  { id: "quests", label: "Quests and story" },
  { id: "npcs", label: "NPC" },
  { id: "items", label: "Items" },
  { id: "world", label: "World" },
  { id: "server-rules", label: "Rules" },
  { id: "permissions", label: "Permissions" },
];

/**
 * Product-language diff over compiled gameplay. Scenario-prefixed resources remain excluded;
 * each available surface registers an explicit presentation instead of a raw-JSON fallback.
 */
export function buildPublicationReviewDiff(
  active: RuntimeSnapshotManifest | null,
  candidate: RuntimeSnapshotManifest,
  books?: { active?: CapturedFlowBook | null; candidate?: CapturedFlowBook | null },
  itemMechanics?: { active?: ItemMechanicReview; candidate?: ItemMechanicReview },
): PublicationReviewDiff {
  if (books) {
    if (active) active = withBookReview(active, books.active);
    candidate = withBookReview(candidate, books.candidate);
  }
  if (itemMechanics) {
    if (active) active = withItemMechanicReview(active, itemMechanics.active);
    candidate = withItemMechanicReview(candidate, itemMechanics.candidate);
  }
  const before = indexed(active?.resources ?? []);
  const after = indexed(candidate.resources);
  const activePermissionNames = permissionPresentationNames(active?.resources ?? []);
  const candidatePermissionNames = permissionPresentationNames(candidate.resources);
  const changes: Array<PublicationChange & { group: PublicationGroupId; resource: RuntimeResource }> = [];

  for (const key of [...new Set([...before.keys(), ...after.keys()])].sort(compareCodeUnits)) {
    const previous = before.get(key);
    const next = after.get(key);
    const presentation = presentationFor(next ?? previous!);
    if (!presentation) continue;
    if (previous && next && semanticBytes(previous) === semanticBytes(next)) continue;
    const type: PublicationChangeType = previous ? (next ? "modified" : "removed") : "added";
    const workflow = scopedProgramOwner(next ?? previous!, new Map([...before, ...after]));
    const globalPage = globalProgramPage(next ?? previous!, new Map([...before, ...after]));
    changes.push({
      group: globalPage ? "quests" : workflow ? (workflow.body.scope === "npc" ? "npcs" : "world") : presentation.group,
      resource: next ?? previous!,
      key,
      type,
      category: contextualCategory(next ?? previous!, presentation.category, before, after),
      label: resourceLabel(next ?? previous!),
      summary: summary(type, presentation.noun),
      children: presentation.childChanges?.(presentationBody(previous), presentationBody(next)),
      fields:
        (next ?? previous!).kind === "region"
          ? regionFieldChanges(
              presentationBody(previous),
              presentationBody(next),
              activePermissionNames,
              candidatePermissionNames,
            )
          : presentation.fieldChanges(presentationBody(previous), presentationBody(next)),
    });
  }

  const groups = GROUPS.map(({ id, label }) => {
    const own = changes.filter((change) => change.group === id);
    return {
      id,
      label,
      counts: count(own),
      changes: nestProductChanges(own, before, after),
    };
  }).filter((group) => group.changes.length > 0);
  return { counts: count(changes), groups };
}

function nestProductChanges(
  changes: Array<PublicationChange & { group: PublicationGroupId; resource: RuntimeResource }>,
  before: Map<string, RuntimeResource>,
  after: Map<string, RuntimeResource>,
): PublicationChange[] {
  const resources = new Map([...before, ...after]);
  const roots = new Map<string, PublicationChange>();
  const detached: Array<{
    change: PublicationChange;
    parent: { key: string; label: string; category: string } | null;
  }> = [];
  for (const pending of changes) {
    const { resource } = pending;
    const change: PublicationChange = {
      key: pending.key,
      type: pending.type,
      category: pending.category,
      label: pending.label,
      summary: pending.summary,
      fields: pending.fields,
      children: pending.children,
    };
    const parent = productParent(resource, resources);
    detached.push({ change, parent });
    if (!parent) roots.set(change.key, change);
  }
  for (const { change, parent } of detached) {
    if (!parent) continue;
    let owner = roots.get(parent.key);
    if (!owner) {
      owner = {
        key: parent.key,
        type: "modified",
        category: parent.category,
        label: parent.label,
        summary: "Linked content changed",
        fields: [],
        children: [],
        counted: false,
      };
      roots.set(parent.key, owner);
    }
    owner.children = [...(owner.children ?? []), change];
  }
  return [...roots.values()]
    .map((change) => {
      change.children?.sort((a, b) => a.label.localeCompare(b.label, "en"));
      return { ...change, children: change.children };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
}

/** Cloud-only authoring evidence; never changes or serializes the executable manifest. */
function withBookReview(manifest: RuntimeSnapshotManifest, book?: CapturedFlowBook | null): RuntimeSnapshotManifest {
  const resources = manifest.resources.filter((resource) => resource.kind !== "theatron:flow.book");
  if (book) {
    const executable = manifest.resources.find((resource) => resource.kind === "theatron:flow.book");
    resources.push({
      key: "direct:component/server:flow-book",
      kind: "theatron:flow.book",
      schemaVersion: 3,
      body: { ...book, triggers: executable?.body.triggers ?? [] },
      labels: { it: "Flow Book" },
      requiredCapabilities: [],
    });
  }
  return { ...manifest, resources };
}

function scopedProgramOwner(
  resource: RuntimeResource,
  resources: Map<string, RuntimeResource>,
): RuntimeResource | undefined {
  if (resource.kind !== "theatron:flow.graph" || !resource.key.startsWith("module:gameplay/")) return undefined;
  return [...resources.values()].find(
    (owner) =>
      owner.kind === "theatron:flow.scoped" &&
      Array.isArray(owner.body.triggers) &&
      owner.body.triggers.some((value) => {
        if (!value || typeof value !== "object") return false;
        const program = (value as Record<string, unknown>).program;
        return program && typeof program === "object" && (program as Record<string, unknown>).key === resource.key;
      }),
  );
}

function globalProgramPage(
  resource: RuntimeResource,
  resources: Map<string, RuntimeResource>,
): { key: string; label: string; category: string } | null {
  if (resource.kind !== "theatron:flow.graph" || !resource.key.startsWith("module:global/")) return null;
  for (const owner of resources.values()) {
    if (owner.kind !== "theatron:flow.book" || !Array.isArray(owner.body.triggers)) continue;
    for (const value of owner.body.triggers) {
      if (!value || typeof value !== "object") continue;
      const trigger = value as Record<string, unknown>,
        program = trigger.program;
      if (program && typeof program === "object" && (program as Record<string, unknown>).key === resource.key)
        return { key: String(trigger.ownerKey), label: String(trigger.ownerLabel), category: "Flow Book" };
    }
  }
  return null;
}

function productParent(
  resource: RuntimeResource,
  resources: Map<string, RuntimeResource>,
): { key: string; label: string; category: string } | null {
  const globalPage = globalProgramPage(resource, resources);
  if (globalPage) return globalPage;
  const workflow = scopedProgramOwner(resource, resources);
  if (workflow) return productParent(workflow, resources);
  if (resource.kind === "theatron:flow.scoped") {
    const ownerKey = typeof resource.body.ownerKey === "string" ? resource.body.ownerKey : null;
    const owner = ownerKey
      ? resource.body.scope === "npc"
        ? findNpcOwner(resources, ownerKey)
        : findSpatialOwner(resources, ownerKey)
      : null;
    return owner
      ? {
          key: owner.key,
          label: resourceLabel(owner),
          category: resource.body.scope === "npc" ? "Characters" : scopeLabel(String(resource.body.scope ?? "world")),
        }
      : null;
  }
  if (resource.kind === "conversation") {
    const owners = conversationOwners(resource, resources);
    const [onlyOwner] = owners;
    if (owners.length === 1 && onlyOwner) {
      return {
        key: onlyOwner.key,
        label: resourceLabel(onlyOwner),
        category: "Characters",
      };
    }
    if (owners.length > 1) {
      return {
        key: "shared:npc-conversations",
        label: "Shared conversations",
        category: owners.map(resourceLabel).join(", "),
      };
    }
  }
  return null;
}

function contextualCategory(
  resource: RuntimeResource,
  fallback: string,
  before: Map<string, RuntimeResource>,
  after: Map<string, RuntimeResource>,
): string {
  const resources = new Map([...before, ...after]);
  if (resource.kind === "theatron:flow.scoped" && resource.body.scope === "npc") {
    const ownerKey = typeof resource.body.ownerKey === "string" ? resource.body.ownerKey : null;
    const owner = ownerKey ? findNpcOwner(resources, ownerKey) : null;
    return owner ? `Interactions · ${resourceLabel(owner)}` : fallback;
  }
  if (resource.kind === "theatron:flow.scoped") {
    const ownerKey = typeof resource.body.ownerKey === "string" ? resource.body.ownerKey : null;
    const owner = ownerKey ? findSpatialOwner(resources, ownerKey) : null;
    return owner ? `${scopeLabel(String(resource.body.scope ?? "world"))} · ${resourceLabel(owner)}` : fallback;
  }
  if (resource.kind === "conversation") {
    const owners = conversationOwners(resource, resources)
      .map(resourceLabel)
      .filter((label, index, labels) => labels.indexOf(label) === index);
    if (owners.length === 1) return `Conversations · ${owners[0]}`;
    if (owners.length > 1) return `Shared conversations · ${owners.join(", ")}`;
  }
  return fallback;
}

function conversationOwners(conversation: RuntimeResource, resources: Map<string, RuntimeResource>): RuntimeResource[] {
  return [...resources.values()]
    .filter((candidate) => candidate.kind === "theatron:flow.scoped" && candidate.body.scope === "npc")
    .filter((candidate) => collectStringField(candidate.body, "conversationId").has(conversation.key))
    .map((candidate) =>
      typeof candidate.body.ownerKey === "string" ? findNpcOwner(resources, candidate.body.ownerKey) : null,
    )
    .filter((candidate): candidate is RuntimeResource => candidate !== null)
    .filter((candidate, index, candidates) => candidates.findIndex((other) => other.key === candidate.key) === index);
}

function findSpatialOwner(resources: Map<string, RuntimeResource>, ownerKey: string): RuntimeResource | null {
  return (
    [...resources.values()].find(
      (candidate) => candidate.key === ownerKey || candidate.key.endsWith(`placement/${ownerKey}`),
    ) ?? null
  );
}

function findNpcOwner(resources: Map<string, RuntimeResource>, ownerKey: string): RuntimeResource | null {
  const placement = [...resources.values()].find(
    (candidate) =>
      ["npc", "theatron:npc", "marketplace-npc"].includes(candidate.kind) &&
      (candidate.key === ownerKey || candidate.key.endsWith(`placement/${ownerKey}`)),
  );
  const definitionKey = typeof placement?.body.definitionKey === "string" ? placement.body.definitionKey : null;
  return (
    (definitionKey
      ? [...resources.values()].find(
          (candidate) =>
            ["npc", "theatron:npc", "marketplace-npc"].includes(candidate.kind) &&
            candidate.key.endsWith(`component/${definitionKey}`),
        )
      : null) ??
    placement ??
    null
  );
}

function collectStringField(value: unknown, field: string, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((child) => collectStringField(child, field, out));
    return out;
  }
  if (!value || typeof value !== "object") return out;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (key === field && typeof child === "string") out.add(child);
    else collectStringField(child, field, out);
  }
  return out;
}

function presentationBody(resource: RuntimeResource | undefined): Record<string, unknown> | null {
  if (!resource) return null;
  if (resource.kind === "theatron:content.item") {
    return { ...resource.body, appearanceAssets: [...(resource.assetHashes ?? [])].sort(compareCodeUnits) };
  }
  if (resource.kind === "theatron:flow.global" && resource.body.flow && typeof resource.body.flow === "object") {
    return resource.body.flow as Record<string, unknown>;
  }
  return resource.body;
}

function indexed(resources: RuntimeResource[]): Map<string, RuntimeResource> {
  return new Map(
    resources.filter((resource) => presentationFor(resource) !== null).map((resource) => [resource.key, resource]),
  );
}

function semanticBytes(resource: RuntimeResource): string {
  if (resource.kind === "theatron:content.item") {
    // This marker describes the whole pack, so adding another item changes it too.
    // Review compares this item's own behavior and assets rather than that shared marker.
    const body = { ...resource.body };
    delete body.presentationInputHash;
    return canonicalJson({
      kind: resource.kind,
      schemaVersion: resource.schemaVersion,
      body,
      assetHashes: [...(resource.assetHashes ?? [])].sort(compareCodeUnits),
    });
  }
  if (resource.kind === "theatron:gesture.bundle") {
    // Same shared pack marker: the clip set is modified by its sources or compiler only.
    const body = { ...resource.body };
    delete body.presentationInputHash;
    return canonicalJson({ kind: resource.kind, schemaVersion: resource.schemaVersion, body });
  }
  return canonicalJson({
    kind: resource.kind,
    schemaVersion: resource.schemaVersion,
    body: resource.body,
  });
}

interface ResolvedPublicationPresentation {
  group: PublicationGroupId;
  category: string;
  noun: string;
  childChanges?: (before: Record<string, unknown> | null, after: Record<string, unknown> | null) => PublicationChange[];
  fieldChanges: (
    before: Record<string, unknown> | null,
    after: Record<string, unknown> | null,
  ) => PublicationFieldChange[];
}

interface PublicationPresentationContribution {
  id: string;
  matches: (resource: RuntimeResource) => boolean;
  resolve: (resource: RuntimeResource) => ResolvedPublicationPresentation;
}

/** Registration seam parallel to runtime compilation: no generic presentation fallback exists. */
export class PublicationPresentationRegistry {
  private readonly contributions: PublicationPresentationContribution[] = [];

  register(contribution: PublicationPresentationContribution): this {
    if (this.contributions.some((entry) => entry.id === contribution.id))
      throw new Error(`Publication presentation already registered: ${contribution.id}`);
    this.contributions.push(contribution);
    return this;
  }

  resolve(resource: RuntimeResource): ResolvedPublicationPresentation | null {
    return this.contributions.find((entry) => entry.matches(resource))?.resolve(resource) ?? null;
  }
}

const fields =
  (labels: Record<string, string>) => (before: Record<string, unknown> | null, after: Record<string, unknown> | null) =>
    fieldChanges(before, after, labels);

const publicationPresentations = new PublicationPresentationRegistry()
  .register({
    id: "content-item",
    matches: (resource) => resource.kind === "theatron:content.item",
    resolve: () => ({ group: "items", category: "Item", noun: "item", fieldChanges: itemFieldChanges }),
  })
  .register({
    id: "flow-book",
    matches: (resource) => resource.kind === "theatron:flow.book",
    resolve: () => ({
      group: "quests",
      category: "Flow Book",
      noun: "Flow Book",
      fieldChanges: () => [],
      childChanges: flowBookReviewChanges,
    }),
  })
  .register({
    id: "quest",
    matches: (resource) => resource.kind === "quest",
    resolve: () => ({
      group: "quests",
      category: "Quest",
      noun: "Quest",
      fieldChanges: fields({
        title: "Title",
        activation: "Start",
        completion: "Ending",
        objectives: "Objectives",
        rewards: "Rewards",
        completionPlan: "Completion plan",
      }),
    }),
  })
  .register({
    id: "story-variable",
    matches: (resource) => resource.kind === "variable",
    resolve: () => ({
      group: "quests",
      category: "Story states",
      noun: "story state",
      fieldChanges: fields({
        type: "Type",
        scope: "Visibility",
        initialValue: "Initial value",
        constraints: "Limits",
      }),
    }),
  })
  .register({
    id: "external-value",
    matches: (resource) => resource.kind === "external-value",
    resolve: () => ({
      group: "quests",
      category: "Linked values",
      noun: "linked value",
      fieldChanges: fields({
        type: "Type",
        scope: "Visibility",
        papiToken: "Plugin link",
      }),
    }),
  })
  .register({
    id: "standard-flow-graph",
    matches: (resource) => resource.kind === "theatron:flow.graph",
    resolve: () => ({
      group: "server-rules",
      category: "Game rules",
      noun: "Flow Graph",
      fieldChanges: extensionRevisionChanges({ compiled: "Rules and connections", lockSha256: "Required extensions" }),
    }),
  })
  .register({
    id: "extension-runtime-lock",
    matches: (resource) => resource.kind === "theatron:extensions.lock",
    resolve: () => ({
      group: "server-rules",
      category: "Extensions",
      noun: "rule extensions",
      fieldChanges: extensionRevisionChanges({
        dependencyLock: "Required extensions",
        resources: "Resources used",
        runtimeAbi: "Compatibility",
      }),
    }),
  })
  .register({
    id: "server-permissions",
    matches: (resource) => resource.kind === "server-permissions",
    resolve: () => ({
      group: "permissions",
      category: "Roles and tracks",
      noun: "permissions configuration",
      fieldChanges: fields({
        roles: "Roles",
        tracks: "Tracks",
        defaultRoleId: "Default role",
      }),
    }),
  })
  .register({
    id: "gesture-bundle",
    matches: (resource) => resource.kind === "theatron:gesture.bundle",
    resolve: () => ({
      group: "npcs",
      category: "NPC animations",
      noun: "animation",
      // The clip sources and compiler are digests: report that they changed without printing
      // artifact hashes, like Extension revisions. The shared pack hash is deliberately not a
      // field, so another item's texture edit does not mark the clips modified. The player-emote
      // decision the plan freezes into each publication (ADR-0116 §6) is a plain value.
      fieldChanges: (before, after) => [
        ...extensionRevisionChanges({ compilerVersion: "Compiler", sources: "Sources" })(before, after),
        ...valueChanges({ playerEmotes: "Player emotes" })(before, after),
      ],
    }),
  })
  .register({
    id: "npc",
    matches: (resource) => ["npc", "theatron:npc", "marketplace-npc", "npc-relation"].includes(resource.kind),
    resolve: () => ({
      group: "npcs",
      category: "Characters",
      noun: "NPC",
      fieldChanges: npcFieldChanges,
    }),
  })
  .register({
    id: "conversation",
    matches: (resource) => resource.kind === "conversation",
    resolve: () => ({
      group: "npcs",
      category: "Conversations",
      noun: "conversation",
      fieldChanges: () => [],
    }),
  })
  .register({
    id: "scoped-flow",
    matches: (resource) => resource.kind === "theatron:flow.scoped",
    resolve: (resource) => {
      const scope = typeof resource.body.scope === "string" ? resource.body.scope : "world";
      return {
        group: scope === "npc" ? "npcs" : "world",
        category: scope === "npc" ? "Interactions" : scopeLabel(scope),
        noun: "Flow",
        fieldChanges: fields({
          triggers: "Triggers and reward rules",
        }),
      };
    },
  })
  .register({
    id: "region",
    matches: (resource) => resource.kind === "region",
    resolve: () => ({
      group: "world",
      category: "Regions",
      noun: "region",
      fieldChanges: regionFieldChanges,
    }),
  })
  .register({
    id: "world",
    matches: (resource) => resource.kind === "world",
    resolve: () => ({
      group: "world",
      category: "World",
      noun: "world",
      fieldChanges: fields({
        assetHash: "Map",
        origin: "Origin",
        paste: "Placement",
      }),
    }),
  })
  .register({
    id: "world-point",
    matches: (resource) => resource.kind === "world-point" || resource.key.includes("placement/"),
    resolve: (resource) => {
      const kind = resource.body.kind;
      const category = kind === "spawn" ? "Spawn" : kind === "poi" ? "Points" : "World";
      return {
        group: "world",
        category,
        noun: category === "Spawn" ? "spawn" : "point",
        fieldChanges: fields({
          kind: "Type",
          position: "Position",
          world: "World",
        }),
      };
    },
  })
  .register({
    id: "global-flow",
    matches: (resource) => resource.kind === "theatron:flow.global",
    resolve: () => ({
      group: "world",
      category: "Global Flow",
      noun: "global Flow",
      fieldChanges: fields({ nodes: "Actions", edges: "Connections" }),
    }),
  })
  .register({
    id: "server-settings",
    matches: (resource) =>
      resource.kind === "server-settings" || resource.kind === "gamemode" || resource.key.includes("server:settings"),
    resolve: () => ({
      group: "server-rules",
      category: "Server rules",
      noun: "rule",
      fieldChanges: serverRuleFieldChanges,
    }),
  });

function presentationFor(resource: RuntimeResource): ResolvedPublicationPresentation | null {
  if (resource.key.startsWith("scenario:") || resource.kind === "item") return null;
  return publicationPresentations.resolve(resource);
}

export function publicationResourceHasPresentation(resource: RuntimeResource): boolean {
  return presentationFor(resource) !== null;
}

/** Review identifies semantic changes without exposing artifact hashes or compiler internals. */
function extensionRevisionChanges(labels: Record<string, string>) {
  return (before: Record<string, unknown> | null, after: Record<string, unknown> | null): PublicationFieldChange[] =>
    Object.entries(labels)
      .filter(
        ([field]) =>
          canonicalJson(fieldSemanticValue(before?.[field])) !== canonicalJson(fieldSemanticValue(after?.[field])),
      )
      .map(([field, label]) => ({
        field,
        label,
        before: before ? "Previous version" : null,
        after: after ? "Updated version" : null,
      }));
}

/** Labelled plain values that changed, with no "Content" fallback: for values listed beside digests. */
function valueChanges(labels: Record<string, string>) {
  return (before: Record<string, unknown> | null, after: Record<string, unknown> | null): PublicationFieldChange[] =>
    Object.entries(labels)
      .filter(
        ([field]) =>
          canonicalJson(fieldSemanticValue(before?.[field])) !== canonicalJson(fieldSemanticValue(after?.[field])),
      )
      .map(([field, label]) => ({
        field,
        label,
        before: displayValue(before?.[field]),
        after: displayValue(after?.[field]),
      }));
}

function fieldChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  labels: Record<string, string>,
): PublicationFieldChange[] {
  const out: PublicationFieldChange[] = [];
  for (const [field, label] of Object.entries(labels)) {
    // Presentation strings intentionally collapse arrays and objects to a short summary.
    // Compare their canonical semantic values first so same-shaped edits (for example a
    // different Story condition or Objective body) still appear as a field-level change.
    if (canonicalJson(fieldSemanticValue(before?.[field])) === canonicalJson(fieldSemanticValue(after?.[field])))
      continue;
    const previous = displayValue(before?.[field]);
    const next = displayValue(after?.[field]);
    out.push({ field, label, before: previous, after: next });
  }
  if (out.length > 0) return out.slice(0, 6);
  return [
    {
      field: "content",
      label: "Content",
      before: before ? "Previous version" : null,
      after: after ? "Updated version" : null,
    },
  ];
}

function fieldSemanticValue(value: unknown): unknown {
  return value === undefined || value === null || value === "" ? null : value;
}

function withItemMechanicReview(
  manifest: RuntimeSnapshotManifest,
  evidence?: ItemMechanicReview,
): RuntimeSnapshotManifest {
  const guidedPrograms = new Set(
    Object.entries(evidence ?? {}).flatMap(([key, presets]) =>
      presets
        .flatMap((preset) =>
          preset.type === "charged-thrust"
            ? ["preset:charged-thrust:charge", "preset:charged-thrust:release"]
            : [`preset:${preset.type}`],
        )
        .map((id) => `item:interaction/${key}/${id}`),
    ),
  );
  return {
    ...manifest,
    resources: manifest.resources
      .filter((resource) => resource.kind !== "theatron:flow.graph" || !guidedPrograms.has(resource.key))
      .map((resource) =>
        resource.kind === "theatron:content.item"
          ? { ...resource, body: { ...resource.body, itemMechanicReview: evidence?.[resource.key] ?? [] } }
          : resource,
      ),
  };
}

function itemFieldChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): PublicationFieldChange[] {
  const values = (body: Record<string, unknown> | null) =>
    body
      ? {
          name: recordValue(body.presentation).name,
          material: recordValue(body.carrier).material,
          lore: recordValue(body.presentation).lore,
        }
      : null;
  const changes = fieldChanges(values(before), values(after), {
    name: "Name",
    material: "Minecraft base",
    lore: "In-game description",
  }).filter((change) => change.field !== "content");
  const presets = (body: Record<string, unknown> | null) =>
    Array.isArray(body?.itemMechanicReview) ? (body.itemMechanicReview as NonNullable<ItemMechanicReview[string]>) : [];
  for (const type of ITEM_MECHANIC_PRESET_TYPES) {
    const old = presets(before).find((preset) => preset.type === type);
    const next = presets(after).find((preset) => preset.type === type);
    if (canonicalJson(old ?? null) === canonicalJson(next ?? null)) continue;
    changes.push({
      field: `mechanic.${type}`,
      label: itemMechanicPresetName(type),
      before: old ? itemMechanicPresetSummary(old) : null,
      after: next ? itemMechanicPresetSummary(next) : null,
    });
  }
  const oldAttack = decodeItemBaseAttack(before?.dataComponents),
    nextAttack = decodeItemBaseAttack(after?.dataComponents);
  if (canonicalJson(oldAttack ?? null) !== canonicalJson(nextAttack ?? null))
    changes.push({
      field: "baseAttack",
      label: "Attack",
      before: oldAttack ? itemBaseAttackSummary(oldAttack) : "Base configuration",
      after: nextAttack ? itemBaseAttackSummary(nextAttack) : "Base configuration",
    });
  const oldRecipes = Array.isArray(before?.recipes) ? before.recipes : [];
  const nextRecipes = Array.isArray(after?.recipes) ? after.recipes : [];
  if (canonicalJson(oldRecipes) !== canonicalJson(nextRecipes)) {
    const beforeSummary = itemRecipeReviewSummary(oldRecipes);
    const afterSummary = itemRecipeReviewSummary(nextRecipes);
    changes.push({
      field: "recipes",
      label: "Crafting",
      before: beforeSummary,
      after:
        oldRecipes.length > 0 && nextRecipes.length > 0 && beforeSummary === afterSummary
          ? `${afterSummary} · configuration changed`
          : afterSummary,
    });
  }
  const withoutGuidedAttack = (body: Record<string, unknown> | null) =>
    !body || !decodeItemBaseAttack(body.dataComponents)
      ? body
      : {
          ...body,
          dataComponents: replaceItemBaseAttack(body.dataComponents as Record<string, ContentPropertyValue>, null),
        };
  changes.push(
    ...extensionRevisionChanges({ appearanceAssets: "Appearance", dataComponents: "Item properties" })(
      withoutGuidedAttack(before),
      withoutGuidedAttack(after),
    ),
  );
  return changes;
}

function itemRecipeReviewSummary(recipes: unknown[]): string {
  if (!recipes.length) return "No recipe";
  const recipe = recordValue(recipes[0]);
  const amount = typeof recipe.resultAmount === "number" ? recipe.resultAmount : 1;
  const kind =
    {
      shaped: "Shaped recipe",
      shapeless: "Shapeless recipe",
      furnace: "Furnace smelting",
      blasting: "Blast furnace smelting",
      smoking: "Smoker cooking",
      campfire: "Campfire cooking",
      stonecutting: "Stonecutting",
    }[typeof recipe.type === "string" ? recipe.type : ""] ?? "Recipe";
  return recipes.length === 1 ? `${kind} · makes ${amount}` : `${recipes.length} recipes`;
}

function npcFieldChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): PublicationFieldChange[] {
  const presentedLabels = {
    name: "Name",
    entityType: "Appearance",
    appearance: "Appearance",
    movement: "Movement",
    inventory: "Inventory",
    behavior: "Behavior",
    yaw: "Orientation",
    pitch: "Orientation",
  };
  const changes = fieldChanges(before, after, presentedLabels).filter((change) => change.field !== "content");
  const scaleChange = npcScaleChange(before, after);
  if (scaleChange) {
    changes.unshift({
      field: "appearance.scale",
      label: "Appearance",
      before: scaleLabel(scaleChange.before),
      after: scaleLabel(scaleChange.after),
    });
  }
  if (npcUnpresentedBodyChanged(before, after, Object.keys(presentedLabels)))
    return [...changes.slice(0, 5), ...fieldChanges(before, after, {}).slice(0, 1)];
  return changes.length > 0 ? changes.slice(0, 6) : fieldChanges(before, after, {});
}

function npcScaleChange(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): { before: number | null; after: number | null } | null {
  const previous = npcScaleState(before);
  const next = npcScaleState(after);
  if (!previous.exists || !next.exists) {
    if (!previous.authored && !next.authored) return null;
    return {
      before: previous.exists ? previous.effective : null,
      after: next.exists ? next.effective : null,
    };
  }
  return previous.effective === next.effective ? null : { before: previous.effective, after: next.effective };
}

function regionFieldChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  beforePermissionNames: PermissionPresentationNames = EMPTY_PERMISSION_PRESENTATION_NAMES,
  afterPermissionNames: PermissionPresentationNames = EMPTY_PERMISSION_PRESENTATION_NAMES,
): PublicationFieldChange[] {
  const changes = fieldChanges(before, after, {
    shape: "Area",
    parentResourceKey: "Parent region",
  }).filter((change) => change.field !== "content" && change.field !== "flags");
  changes.push(...regionPolicyChanges(before, after, beforePermissionNames, afterPermissionNames));
  changes.push(...regionBehaviorChanges(before, after));
  const scaleChanges = regionPopulationScaleChanges(before, after);
  const scaleChange = scaleChanges[0];
  if (scaleChange) {
    changes.unshift({
      field: "appearance.scale",
      label: "Appearance",
      before: scaleLabel(scaleChange.before),
      after: scaleLabel(scaleChange.after),
    });
  }
  if (scaleChanges.length > 1 || regionUnpresentedBodyChanged(before, after))
    return [...changes.slice(0, 5), ...fieldChanges(before, after, {}).slice(0, 1)];
  return changes.length > 0 ? changes.slice(0, 6) : fieldChanges(before, after, {});
}

function regionPolicyChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  beforePermissionNames: PermissionPresentationNames,
  afterPermissionNames: PermissionPresentationNames,
): PublicationFieldChange[] {
  const previous = recordValue(before?.flags);
  const next = recordValue(after?.flags);
  const changes: PublicationFieldChange[] = [];
  for (const [field, fieldLabel] of Object.entries(REGION_POLICY_LABELS)) {
    const left = regionPolicyValue(previous[field], beforePermissionNames);
    const right = regionPolicyValue(next[field], afterPermissionNames);
    if (left !== right)
      changes.push({
        field: `flags.${field}`,
        label: fieldLabel,
        before: left,
        after: right,
      });
  }
  return changes;
}

function regionBehaviorChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): PublicationFieldChange[] {
  const indexedModules = (body: Record<string, unknown> | null) =>
    new Map(
      (Array.isArray(body?.modules) ? body.modules : [])
        .map(recordValue)
        .filter((module) => typeof module.id === "string")
        .map((module) => [String(module.id), module] as const),
    );
  const previous = indexedModules(before);
  const next = indexedModules(after);
  const changes: PublicationFieldChange[] = [];
  for (const id of [...new Set([...previous.keys(), ...next.keys()])].sort(compareCodeUnits)) {
    const left = previous.get(id);
    const right = next.get(id);
    if (canonicalJson(withoutNpcScale(left)) === canonicalJson(withoutNpcScale(right))) continue;
    const module = right ?? left!;
    const type = typeof module.type === "string" ? module.type : "Behavior";
    const label =
      typeof module.label === "string" && module.label.trim()
        ? module.label
        : type
            .split("-")
            .map((part) => (part ? `${part.charAt(0).toUpperCase()}${part.slice(1)}` : part))
            .join(" ");
    changes.push({
      field: `modules.${id}`,
      label: `Behavior · ${label}`,
      before: left ? (right ? "Previous configuration" : "Active") : null,
      after: right ? (left ? "Updated configuration" : "Active") : null,
    });
  }
  return changes;
}

function regionPolicyValue(
  value: unknown,
  permissionNames: PermissionPresentationNames = EMPTY_PERMISSION_PRESENTATION_NAMES,
): string | null {
  if (value === undefined || value === null || value === "inherit") return "Inherit";
  if (value === "allow" || value === "on") return "Allow";
  if (value === "deny" || value === "off") return "Block";
  const enums: Record<string, string> = {
    survival: "Survival",
    adventure: "Adventure",
    creative: "Creative",
    spectator: "Spectator",
    clear: "Clear",
    rain: "Rain",
    thunder: "Thunderstorm",
  };
  if (typeof value === "string") return enums[value] ?? value;
  const object = recordValue(value);
  if (object.mode === "inherit") return "Inherit";
  if (object.mode === "everyone") return "Everyone";
  if (object.mode === "nobody") return "Nobody";
  if (object.mode === "roles") {
    const roles = (Array.isArray(object.roleIds) ? object.roleIds : [])
      .filter((id): id is string => typeof id === "string")
      .map((id) => permissionNames.roles.get(id) ?? "Role not available");
    const minimumRank = recordValue(object.minimumRank);
    if (typeof minimumRank.trackId === "string" && typeof minimumRank.minimumRoleId === "string") {
      const role = permissionNames.roles.get(minimumRank.minimumRoleId) ?? "Role not available";
      const track = permissionNames.tracks.get(minimumRank.trackId) ?? "Track not available";
      roles.push(`from ${role} in ${track}`);
    }
    return roles.join(" · ") || "No role";
  }
  if (object.mode === "silent") return "Silent";
  if (object.mode === "custom" && typeof object.text === "string") return object.text || "Empty text";
  if (object.mode === "custom" && Array.isArray(object.entities))
    return object.entities.length ? object.entities.join(", ") : "No creatures";
  if (object.mode === "disabled") return "Disabled";
  if (["heal", "damage", "feed", "drain"].includes(String(object.mode))) {
    const modes: Record<string, string> = {
      heal: "Heal",
      damage: "Damage",
      feed: "Feed",
      drain: "Drain",
    };
    return `${modes[String(object.mode)]} · ${object.amount} every ${object.intervalSeconds}s · threshold ${object.threshold}`;
  }
  return displayValue(value);
}

interface PermissionPresentationNames {
  roles: Map<string, string>;
  tracks: Map<string, string>;
}

const EMPTY_PERMISSION_PRESENTATION_NAMES: PermissionPresentationNames = {
  roles: new Map(),
  tracks: new Map(),
};

function permissionPresentationNames(resources: RuntimeResource[]): PermissionPresentationNames {
  const names: PermissionPresentationNames = {
    roles: new Map(),
    tracks: new Map(),
  };
  for (const resource of resources) {
    if (resource.kind !== "server-permissions") continue;
    for (const [field, target] of [
      ["roles", names.roles],
      ["tracks", names.tracks],
    ] as const) {
      const entries = resource.body[field];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        const item = recordValue(entry);
        if (typeof item.id === "string" && typeof item.displayName === "string") {
          target.set(item.id, item.displayName);
        }
      }
    }
  }
  return names;
}

function regionPopulationScaleChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): Array<{ before: number | null; after: number | null }> {
  const previous = regionPopulationScaleStates(before);
  const next = regionPopulationScaleStates(after);
  const changes: Array<{ before: number | null; after: number | null }> = [];
  for (const key of [...new Set([...previous.keys(), ...next.keys()])].sort(compareCodeUnits)) {
    const left = previous.get(key);
    const right = next.get(key);
    if (!left || !right) {
      if (!left?.authored && !right?.authored) continue;
      changes.push({
        before: left?.effective ?? null,
        after: right?.effective ?? null,
      });
      continue;
    }
    if (left.effective !== right.effective) changes.push({ before: left.effective, after: right.effective });
  }
  return changes;
}

function regionPopulationScaleStates(
  body: Record<string, unknown> | null,
): Map<string, { authored: boolean; effective: number }> {
  const states = new Map<string, { authored: boolean; effective: number }>();
  if (!body) return states;
  const modules = Array.isArray(body.modules) ? body.modules : [];
  modules.forEach((rawModule, moduleIndex) => {
    const module = recordValue(rawModule);
    if (module.type !== "population") return;
    const inhabitants = recordValue(module.config).inhabitants;
    if (!Array.isArray(inhabitants)) return;
    inhabitants.forEach((rawInhabitant, inhabitantIndex) => {
      const inhabitant = recordValue(rawInhabitant);
      const properties = recordValue(inhabitant.properties);
      const authored = Object.hasOwn(properties, NPC_APPEARANCE_SCALE_PROPERTY);
      const property = recordValue(properties[NPC_APPEARANCE_SCALE_PROPERTY]);
      const key = `${String(module.id ?? moduleIndex)}:${String(inhabitant.index ?? inhabitantIndex)}`;
      states.set(key, {
        authored,
        effective: resolveEffectiveNpcScale(property.value),
      });
    });
  });
  return states;
}

function regionUnpresentedBodyChanged(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): boolean {
  return canonicalJson(regionUnpresentedBody(before)) !== canonicalJson(regionUnpresentedBody(after));
}

function regionUnpresentedBody(body: Record<string, unknown> | null): unknown {
  if (!body) return null;
  const unpresented = { ...body };
  delete unpresented.shape;
  delete unpresented.flags;
  delete unpresented.modules;
  return withoutNpcScale(unpresented);
}

function withoutNpcScale(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNpcScale);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => key !== NPC_APPEARANCE_SCALE_PROPERTY)
      .map(([key, child]) => [key, withoutNpcScale(child)]),
  );
}

function npcScaleState(body: Record<string, unknown> | null): {
  exists: boolean;
  authored: boolean;
  effective: number | null;
} {
  if (!body) return { exists: false, authored: false, effective: null };
  const properties = {
    ...recordValue(body.properties),
    ...recordValue(body.overrides),
  };
  const authored = Object.hasOwn(properties, NPC_APPEARANCE_SCALE_PROPERTY);
  const property = recordValue(properties[NPC_APPEARANCE_SCALE_PROPERTY]);
  return {
    exists: true,
    authored,
    effective: resolveEffectiveNpcScale(property.value),
  };
}

function npcUnpresentedBodyChanged(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  presentedFields: string[],
): boolean {
  return (
    canonicalJson(npcUnpresentedBody(before, presentedFields)) !==
    canonicalJson(npcUnpresentedBody(after, presentedFields))
  );
}

function npcUnpresentedBody(
  body: Record<string, unknown> | null,
  presentedFields: string[],
): Record<string, unknown> | null {
  if (!body) return null;
  const unpresented = { ...body };
  for (const field of presentedFields) delete unpresented[field];
  for (const surface of ["properties", "overrides"] as const) {
    const properties = { ...recordValue(unpresented[surface]) };
    delete properties[NPC_APPEARANCE_SCALE_PROPERTY];
    if (Object.keys(properties).length === 0) delete unpresented[surface];
    else unpresented[surface] = properties;
  }
  return unpresented;
}

function scaleLabel(scale: number | null): string | null {
  return scale === null ? null : `Scale ${String(scale)}×`;
}

const SERVER_RULE_LABELS: Record<string, string> = {
  pvp: "Global PvP",
  keepInventory: "Keep inventory on death",
  doDaylightCycle: "Day/night cycle",
  doWeatherCycle: "Weather cycle",
  doMobSpawning: "Creature spawning",
  mobGriefing: "Mobs can change the world",
  naturalRegeneration: "Natural regeneration",
  doImmediateRespawn: "Instant respawn",
  showDeathMessages: "Death messages",
};

function serverRuleFieldChanges(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
): PublicationFieldChange[] {
  const changes = fieldChanges(before, after, {
    difficulty: "Difficulty",
    defaultGameMode: "Game mode",
    operationalSettings: "Access and world",
  }).filter((change) => change.field !== "content");
  const previousRules = recordValue(before?.gameRules);
  const nextRules = recordValue(after?.gameRules);
  const keys = [...new Set([...Object.keys(previousRules), ...Object.keys(nextRules)])].sort(compareCodeUnits);
  for (const key of keys) {
    const previous = displayValue(previousRules[key]);
    const next = displayValue(nextRules[key]);
    if (previous === next) continue;
    changes.push({
      field: `gameRules.${key}`,
      label: SERVER_RULE_LABELS[key] ?? "Game rule",
      before: previous,
      after: next,
    });
  }
  return changes.slice(0, 8);
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function displayValue(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (Array.isArray(value)) return `${value.length}`;
  if (typeof value === "object") return `${Object.keys(value).length} fields`;
  if (typeof value === "boolean") return value ? "On" : "Off";
  return String(value).slice(0, 120);
}

function resourceLabel(resource: RuntimeResource): string {
  if (resource.kind === "theatron:content.item") {
    const name = recordValue(resource.body.presentation).name;
    if (typeof name === "string" && name.trim()) {
      return name
        .replace(/(?<!\\)<\/?(?:color:#[0-9a-f]{6}|color|rainbow|bold|italic|underlined|strikethrough)>/gi, "")
        .replace(/\\([\\<])/g, "$1");
    }
  }
  return resource.labels?.it ?? resource.labels?.en ?? resource.key.split("/").at(-1) ?? resource.key;
}

function summary(type: PublicationChangeType, noun: string): string {
  if (type === "added") return `${noun} added`;
  if (type === "removed") return `${noun} removed`;
  return `${noun} changed`;
}

function scopeLabel(scope: string): string {
  if (scope === "region") return "Region events";
  if (scope === "point") return "Points";
  if (scope === "spawn") return "Spawn";
  return "World";
}

function count(changes: Array<{ type: PublicationChangeType }>): PublicationChangeCounts {
  return {
    added: changes.filter((change) => change.type === "added").length,
    modified: changes.filter((change) => change.type === "modified").length,
    removed: changes.filter((change) => change.type === "removed").length,
  };
}
