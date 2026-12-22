import {
  CONTENT_KIND,
  characterPageKindOf,
  formatPackNames,
  gestureCatalogEntry,
  type AuthoringResourceDiagnostic,
  type FlowPageNode,
  type PublicationCatalog,
  type PublishCaptureCandidate,
} from "@apeyron-engineering/shared-types";
import { skinLocked, type CatalogLocks, type CatalogPackRef } from "engine/modules/authoring/domain/catalog-locks.ts";
import { presetKeysIn } from "engine/modules/authoring/domain/preset-skin-keys.ts";
import { shippedNodes } from "./feature-gates.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

export const PRODUCT_UNOWNED = "product.unowned";

const GESTURE_NODE_TYPE = "action.npc-gesture";
const KEEPS_ACTIVE = "the version already live in game does not change.";

/**
 * A character page is captured as the rows it projects — an NPC page's character and placements, a
 * place page's Region or world point — and read there.
 */
function projectedAsRows(resource: { kind: string; body: Record<string, unknown> }): boolean {
  return (
    resource.kind === CONTENT_KIND.FLOW_PAGE &&
    Array.isArray(resource.body.nodes) &&
    characterPageKindOf(resource.body as { nodes: FlowPageNode[] }) !== undefined
  );
}

export function publicationCatalog(
  candidate: PublishCaptureCandidate,
  bundledClips: readonly string[] = [],
): PublicationCatalog {
  const { items, components, placements } = candidate.composition;
  const skinKeys = new Set<string>();
  for (const resource of [...components, ...placements]) {
    if (projectedAsRows(resource)) continue;
    for (const key of presetKeysIn(resource.body)) skinKeys.add(key);
  }
  const clipIds = new Set(bundledClips);
  for (const node of shippedNodes(candidate)) {
    if (node.nodeType !== GESTURE_NODE_TYPE) continue;
    const id = (node.config as { clipId?: unknown } | null)?.clipId;
    if (typeof id === "string") clipIds.add(id);
  }
  return {
    items: (items ?? []).flatMap(({ key, platformItemVersionId }) =>
      platformItemVersionId ? [{ key, versionId: platformItemVersionId }] : [],
    ),
    skinKeys: [...skinKeys].sort(compareCodeUnits),
    clipIds: [...clipIds].sort(compareCodeUnits),
  };
}

/**
 * `product.unowned` for every preset skin the workspace does not hold (ADR-0125 §5) and every
 * gesture clip a pack it does not hold locks. The pack already leaves a locked clip
 * out; this tells the author why, before a Gesture falls silent in game. Skins are read from every
 * component and placement, as capture reads them — a character page's once, through the rows it
 * projects; clips from what ships.
 */
export function unownedCatalogDiagnostics(
  candidate: PublishCaptureCandidate,
  locks: CatalogLocks,
): AuthoringResourceDiagnostic[] {
  return [...unownedSkinDiagnostics(candidate, locks), ...unownedClipDiagnostics(candidate, locks)];
}

function unownedSkinDiagnostics(
  candidate: PublishCaptureCandidate,
  locks: CatalogLocks,
): AuthoringResourceDiagnostic[] {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  if (locks.skins.owned === null) return diagnostics;
  const owners = [
    ["components", candidate.composition.components],
    ["placements", candidate.composition.placements],
  ] as const;
  for (const [owner, resources] of owners) {
    for (const resource of resources) {
      if (projectedAsRows(resource)) continue;
      for (const presetKey of new Set(presetKeysIn(resource.body))) {
        if (!skinLocked(locks.skins, presetKey)) continue;
        const packs = locks.skins.unlockers.get(presetKey) ?? [];
        diagnostics.push({
          code: PRODUCT_UNOWNED,
          path: `${owner}.${resource.key}.skin`,
          message: unownedSkinMessage(presetKey, resource.label, packs),
          details: { presetKey, ownerKey: resource.key, productIds: packs.map((pack) => pack.productId) },
        });
      }
    }
  }
  return diagnostics;
}

function unownedSkinMessage(presetKey: string, label: string, packs: readonly CatalogPackRef[]): string {
  return packs.length
    ? `The skin “${presetKey}” of “${label}” is unlocked by ${formatPackNames(packs)}, which the workspace does not own. ` +
        `${buyOne(packs)} in the Store or choose another skin: ${KEEPS_ACTIVE}`
    : `The skin “${presetKey}” of “${label}” is not in the workspace library and is not for sale. ` +
        `Choose another skin: ${KEEPS_ACTIVE}`;
}

function unownedClipDiagnostics(
  candidate: PublishCaptureCandidate,
  locks: CatalogLocks,
): AuthoringResourceDiagnostic[] {
  const diagnostics: AuthoringResourceDiagnostic[] = [];
  if (locks.clips.size === 0) return diagnostics;
  for (const shipped of shippedNodes(candidate)) {
    if (shipped.nodeType !== GESTURE_NODE_TYPE) continue;
    const clipId = (shipped.config as { clipId?: unknown } | null)?.clipId;
    const packs = typeof clipId === "string" ? locks.clips.get(clipId) : undefined;
    if (!packs) continue;
    diagnostics.push({
      code: PRODUCT_UNOWNED,
      path: shipped.path,
      message: !packs.length
        ? `The gesture “${clipId}” is unavailable on this installation. Choose another gesture: ${KEEPS_ACTIVE}`
        : `The gesture “${gestureCatalogEntry(clipId)?.label ?? clipId}” ${shipped.place} is unlocked by ${formatPackNames(packs)}, ` +
          `which the workspace does not own. ${buyOne(packs)} in the Store or choose another gesture: ${KEEPS_ACTIVE}`,
      details: { ...shipped.details, clipId, productIds: packs.map((pack) => pack.productId) },
    });
  }
  return diagnostics;
}

function buyOne(packs: readonly CatalogPackRef[]): string {
  return packs.length === 1 ? "Buy it" : "Buy one";
}
