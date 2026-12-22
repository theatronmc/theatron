import {
  formatPackMegabytes,
  resourcePackBuildInputBytes,
  flowNodeAvailability,
  flowNodeRequiredFeature,
  bookNodeSpec,
  normalizeScopedFlow,
  type AuthoringResourceDiagnostic,
  type WorkspaceValues,
  type PublishCaptureCandidate,
  type ResourcePackBuildInput,
  type RuntimeSnapshotManifest,
  type ScopedFlow,
} from "@apeyron-engineering/shared-types";
import {
  isRuntimeStartNode,
  placementFlowSite,
  reachableNodeIds,
  scopedFlowOwners,
  type FlowSite,
} from "./scoped-flow-model.ts";
import { npcPageFlowSite } from "./npc-interactions.ts";
import { authoredConversations, referencedConversationRefs } from "./conversations.ts";
import { PLAN_SIZE_FAILURE } from "engine/modules/authoring/domain/resource-pack-build-failure.ts";

/**
 * The player-emote decision a publication freezes into its Gesture bundle (ADR-0116 §6,
 * `gesture.player-emotes` is `frozenAtPublication`): the plugin refuses `/theatron emote` when
 * false, and only the next full publication changes it. Always the tenant's own values
 * (`UsagePolicy.workspaceValues`): an operator publishing for a tenant grants nothing.
 */
export function playerEmotesAllowed(features: WorkspaceValues): boolean {
  return features["gesture.player-emotes"] === true;
}

/**
 * `resource-pack.plan-size` when a pack's input already exceeds the plan's
 * `resource-pack.max-bytes` (ADR-0116 §6): an estimate on the sources the build reads, which
 * blocks at review. It leaves out what the compiler generates (models, Gesture artifacts), so the
 * build worker also holds the real artifact to the same limit, stored on the build.
 */
export function resourcePackPlanSizeDiagnostic(
  input: ResourcePackBuildInput,
  limitBytes: number,
): AuthoringResourceDiagnostic | null {
  const estimatedBytes = resourcePackBuildInputBytes(input);
  if (estimatedBytes <= limitBytes) return null;
  return {
    code: PLAN_SIZE_FAILURE,
    path: "resourcePack",
    message:
      `The resource pack weighs about ${formatPackMegabytes(estimatedBytes)} MB, over the ` +
      `${formatPackMegabytes(limitBytes)} MB limit of the workspace's plan. Shrink it or switch to a plan with a higher limit.`,
    details: { estimatedBytes, limitBytes },
  };
}

/** The emote decision a manifest's Gesture bundle carries, or null when it ships no bundle. */
export function frozenPlayerEmotes(manifest: RuntimeSnapshotManifest): boolean | null {
  const bundle = manifest.resources.find((resource) => resource.kind === "theatron:gesture.bundle");
  return bundle ? bundle.body.playerEmotes === true : null;
}

/** One node a publication would ship, and where an author finds it. */
export interface ShippedNode {
  nodeType: string;
  config: unknown;
  path: string;
  /** Where it sits, for the message: "in the Flow of “Ada”", "in the Page “Intro”", "in the dialogue “Greeting”". */
  place: string;
  details: Record<string, unknown>;
}

/**
 * `feature.locked` for every node the publication would ship that the tenant's plan does not
 * include (ADR-0116 §6). Drafts are never blocked — only publication asks, and the Active
 * Deployment is never rewritten. It reads the draft, not the runtime snapshot, so the snapshot and
 * its content hash carry no plan data. `features` is asked only when a gated node ships, so a
 * publication without one reads no plan; it answers null for a platform operator, gating nothing.
 */
export async function lockedFeatureDiagnostics(
  candidate: PublishCaptureCandidate,
  features: () => Promise<WorkspaceValues | null>,
): Promise<AuthoringResourceDiagnostic[]> {
  const gated = shippedNodes(candidate).filter((shipped) => flowNodeRequiredFeature(shipped.nodeType));
  if (gated.length === 0) return [];
  const values = await features();
  if (!values) return [];
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  const seen = new Set<string>();
  for (const shipped of gated) {
    const availability = flowNodeAvailability(shipped.nodeType, values);
    if (availability.available || seen.has(shipped.path)) continue;
    seen.add(shipped.path);
    const label = bookNodeSpec(shipped.nodeType)?.label ?? shipped.nodeType;
    diagnostics.push({
      code: "feature.locked",
      path: shipped.path,
      message:
        `The node “${label}” ${shipped.place} requires “${availability.title}”, which the workspace's plan does not include. ` +
        "Remove it or switch to a plan that includes it: the version already live in game does not change.",
      details: {
        ...shipped.details,
        nodeType: shipped.nodeType,
        feature: availability.requires.key,
        required: availability.requires.value,
        current: values[availability.requires.key],
      },
    });
  }
  return diagnostics;
}

/**
 * What compiles: Global Pages whole (they are recorded with the publication), a Scoped Flow what
 * its start nodes reach, a Conversation every action — when something that ships opens it. The
 * plan gates and the catalog-unlock check both read it.
 */
export function shippedNodes(candidate: PublishCaptureCandidate): ShippedNode[] {
  const nodes: ShippedNode[] = [];
  for (const page of candidate.flowBook?.pages ?? []) {
    for (const node of page.nodes) {
      nodes.push({
        nodeType: node.nodeType,
        config: node.config,
        path: `pages.${page.id}.nodes.${node.id}`,
        place: `in the Page “${page.label}”`,
        details: { pageId: page.id, nodeId: node.id },
      });
    }
  }
  for (const owner of scopedFlowOwners(candidate))
    nodes.push(...reachableFlowNodes(placementFlowSite(owner), normalizeScopedFlow(owner.scope, owner.flow)));
  // An NPC page's interaction once per page, however many NPCs run it (Sprint 154e-3c).
  for (const page of candidate.npcPrograms.programs)
    nodes.push(...reachableFlowNodes(npcPageFlowSite(page), normalizeScopedFlow("npc-page", page.flow)));
  const opened = new Set(referencedConversationRefs(candidate).map((ref) => ref.conversationId));
  for (const conversation of authoredConversations(candidate.composition.components).values()) {
    if (!opened.has(conversation.id)) continue;
    for (const node of conversation.nodes) {
      if (node.kind !== "action") continue;
      nodes.push({
        nodeType: node.actionType,
        config: node.config,
        path: `components.server:conversations.${conversation.id}.${node.id}`,
        place: `in the dialogue “${conversation.title}”`,
        details: { conversationId: conversation.id, nodeId: node.id },
      });
    }
  }
  return nodes;
}

/**
 * What a flow's start nodes reach, each where its flow is reported. Every reachable node is asked
 * about, the right-click capture adds to an NPC page included: no plan gates it.
 */
function reachableFlowNodes(site: FlowSite, flow: ScopedFlow): ShippedNode[] {
  const reachable = reachableNodeIds(
    flow.nodes.filter(isRuntimeStartNode).map((node) => node.id),
    flow.edges,
  );
  return flow.nodes
    .filter((node) => reachable.has(node.id))
    .map((node) => ({
      nodeType: node.nodeType,
      config: node.config,
      path: site.nodePath(node.id),
      place: `in the Flow of “${site.label}”`,
      details: { ...site.namedDetails, nodeId: site.nodeId(node.id) },
    }));
}
