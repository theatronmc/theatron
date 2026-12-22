import { isDeepStrictEqual } from "node:util";
import {
  CONTENT_KIND,
  projectPlaceNodes,
  regionRuntimeKey,
  type AuthoringResourceDiagnostic,
  type BookPageBody,
  type PlaceKeyNamespace,
  type PlacePageBody,
  type PlacePageClaim,
  type PlacePageRow,
} from "@apeyron-engineering/shared-types";
import type { ModuleRegistry } from "engine/modules/authoring/modules/module.registry.ts";
import type { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { admitPages, type PageClashes } from "./page-admission.ts";
import type { RegionRow } from "./region-population.ts";

// Place pages beside the rows they stand for (Sprint 155b): the rules their rows are written by, and
// the one path capture, the save's checks and the readers share.

/** What a composition's rows hold that a place page may collide with, by namespace (decision 3). */
export type StoredPlaceKeys = Readonly<Record<PlaceKeyNamespace, ReadonlySet<string>>>;

/**
 * What placement rows hold, as a place page may collide with it: every row key — one namespace
 * across kinds, NPC pages' placements included (`UQ_placements_composition_key`) — and the Regions'
 * and world points' runtime keys, by which population bindings, Quest targets and teleports address
 * them (a Point and a Spawn share one).
 */
export function storedPlaceKeys(
  placements: ReadonlyArray<{ kind: string; key: string; body: Record<string, unknown> }>,
): StoredPlaceKeys {
  return {
    placement: new Set(placements.map((row) => row.key)),
    region: new Set(placements.filter((row) => row.kind === CONTENT_KIND.REGION).map(regionRuntimeKey)),
    point: new Set(
      placements.filter((row) => row.kind === CONTENT_KIND.WORLD_POINT).map((row) => row.body.key as string),
    ),
  };
}

/** Place pages as capture publishes them: their written rows, and the Regions admitted without an area. */
export interface PublishedPlacePages {
  rows: PlacePageRow[];
  /**
   * Each admitted Region page without an area, by its Region (`placePageRegion`): no row stands for
   * it, and the populations it holds wait for its area (Sprint 155c).
   */
  unplacedRegions: RegionRow[];
}

/**
 * Place pages as capture publishes them, the one path capture, the save's integrity check and the
 * save-time readers share: each page projected once; its rows written as a stored row was
 * (`writtenCandidate`) — a page whose rows break those rules left out, each refusal on its node; the
 * rest admitted against what `stored` holds (`admitPlacePages`). The rows are the written ones.
 */
export function publishedPlacePages(
  pages: readonly PlacePageBody[],
  stored: StoredPlaceKeys,
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
): PublishedPlacePages & { diagnostics: AuthoringResourceDiagnostic[] } {
  const written = candidates(pages).map((candidate) => writtenCandidate(candidate, kinds, modules));
  const admitted = admitPlacePages(
    written.flatMap((entry) => (entry.ok ? [entry.candidate] : [])),
    stored,
  );
  return {
    ...admitted,
    diagnostics: [...written.flatMap((entry) => (entry.ok ? [] : entry.issues)), ...admitted.diagnostics],
  };
}

/**
 * Every Region node as population rules read it: its stable key and Behaviours,
 * whether or not it has an Area. Page membership does not determine Region identity.
 */
export function placePageRegions(page: BookPageBody): Array<RegionRow & { subjectNodeId: string }> {
  return page.nodes
    .filter((node) => node.nodeType === "region")
    .map((node) => {
      const { key, modules } = node.config;
      return { subjectNodeId: node.id, key: String(key), body: { key, modules } };
    });
}

/**
 * A Region page's Behaviours a save may not add or edit, as the `region-behaviors` unit refuses them
 * (Sprint 155b): a module its registry does not offer for authoring, unless the page held the same
 * module, identical, under its id before the save. Capture publishes what stands; an unknown module is
 * the row rules' to refuse.
 */
export function unavailableBehaviourIssues(
  page: PlacePageBody,
  previous: BookPageBody | undefined,
  registry: ModuleRegistry,
): AuthoringResourceDiagnostic[] {
  const previousNodes = new Map(previous?.nodes.map((node) => [node.id, node]) ?? []);
  return page.nodes.flatMap((node, index) => {
    if (node.nodeType !== "region") return [];
    const before = new Map(behavioursOf(previousNodes.get(node.id)?.config).map((module) => [module.id, module]));
    return behavioursOf(node.config).flatMap((module, at) => {
      if (!registry.has(module.type)) return [];
      const descriptor = registry.descriptor(module.type);
      if (descriptor.authoringAvailability === "available" || isDeepStrictEqual(before.get(module.id), module))
        return [];
      return [
        {
          code: "place-page.behavior-unavailable",
          path: `pages.${page.pageId}.nodes.${index}.config.modules.${at}`,
          message: `The behavior “${descriptor.label}” cannot be added or edited.`,
          details: { pageId: page.pageId, moduleId: module.id, reason: descriptor.authoringReason },
        },
      ];
    });
  });
}

/** A place page projected on its own: its rows and the keys it claims. */
interface PlacePageCandidate {
  page: PlacePageBody;
  rows: PlacePageRow[];
  claims: PlacePageClaim[];
}

/** Each page projected once. A page that breaks its own rules has none: the `flow-page` kind refuses it at save and capture. */
function candidates(pages: readonly PlacePageBody[]): PlacePageCandidate[] {
  return pages.flatMap((page) => {
    const projection = projectPlaceNodes([page]);
    return projection.ok ? [{ page, rows: projection.rows, claims: projection.claims }] : [];
  });
}

/** A Region's fields its area holds; every other field is its character node's. */
const AREA_FIELDS = new Set(["world", "shape"]);

/**
 * A place page's rows held to the rules today's rows are saved by (decision 2), and written as a
 * stored row was: a Region's Behaviours stamped by their modules (as `ModuleRegistry.validateAll`
 * stamps them for the `region-behaviors` unit), then each body through its kind's parse and
 * `normalize` — flag defaults and the Region policy, priority and heights, module configs, the
 * canonical vertex order; a world point's height and settings. One diagnostic per offending field, on
 * the node holding it: a Region's world and shape on its area.
 */
function writtenCandidate(
  candidate: PlacePageCandidate,
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
): { ok: true; candidate: PlacePageCandidate } | { ok: false; issues: AuthoringResourceDiagnostic[] } {
  const { page } = candidate;
  const issues: AuthoringResourceDiagnostic[] = [];
  const refuse = (subjectNodeId: string, refused: ReadonlyArray<{ path: string; message: string }>) =>
    issues.push(
      ...refused.map(({ path, message }) => ({
        code: "place-page.row-invalid",
        path: `pages.${page.pageId}.nodes.${holderIndex(page, subjectNodeId, path)}`,
        message,
        details: { pageId: page.pageId, field: path },
      })),
    );
  const rows = candidate.rows.map((row) => {
    const written = writtenBody(row, kinds, modules);
    if (written.ok) return { ...row, body: written.body };
    refuse(row.subjectNodeId, written.issues);
    return row;
  });
  // A Region without an area writes no row, yet its Behaviours stand as its row's will once its area is drawn.
  const placedSubjects = new Set(rows.map((row) => row.subjectNodeId));
  for (const unplaced of placePageRegions(page).filter((region) => !placedSubjects.has(region.subjectNodeId))) {
    const stamped = modules.safeValidateAll(unplaced.body.modules as unknown[]);
    if (!stamped.ok) refuse(unplaced.subjectNodeId, stamped.issues);
  }
  return issues.length ? { ok: false, issues } : { ok: true, candidate: { ...candidate, rows } };
}

function writtenBody(
  row: PlacePageRow,
  kinds: ContentKindRegistry,
  modules: ModuleRegistry,
): { ok: true; body: Record<string, unknown> } | { ok: false; issues: Array<{ path: string; message: string }> } {
  if (row.kind !== CONTENT_KIND.REGION) return kinds.safeValidate(row.kind, row.body);
  // The Region family holds each Behaviour to an id, a type and a config; the registry knows the types.
  const stamped = modules.safeValidateAll(row.body.modules as unknown[]);
  return stamped.ok ? kinds.safeValidate(row.kind, { ...row.body, modules: stamped.modules }) : stamped;
}

const PLACE_PAGE_CLASHES: PageClashes = {
  conflict: {
    code: "place-page.key-conflict",
    message: (key) => `The page uses the key ${key}, which is already used by content on the server.`,
  },
  duplicate: {
    code: "place-page.key-duplicate",
    message: (key) => `The key ${key} appears on another Region or Point page.`,
  },
};

/**
 * Projected place pages admitted by the rule NPC pages follow (`admitPages`): a page any of whose keys
 * — its row key, its Region's key (a Region without an area included) or its point's key — a stored row
 * holds or another page claims contributes nothing, each clash reported on it.
 */
function admitPlacePages(
  pages: readonly PlacePageCandidate[],
  stored: StoredPlaceKeys,
): PublishedPlacePages & { diagnostics: AuthoringResourceDiagnostic[] } {
  const claimed = pages.map((candidate) => ({
    ...candidate,
    claims: candidate.claims.map(({ namespace, key }) => ({
      token: `${namespace} ${key}`,
      key,
      held: stored[namespace].has(key),
    })),
  }));
  const { admitted, diagnostics } = admitPages(claimed, PLACE_PAGE_CLASHES);
  return {
    rows: admitted.flatMap(({ rows }) => rows),
    // Unplaced Region nodes still participate in population and key validation.
    unplacedRegions: admitted.flatMap(({ page, rows }) => {
      const placedSubjects = new Set(rows.map((row) => row.subjectNodeId));
      return placePageRegions(page).filter((region) => !placedSubjects.has(region.subjectNodeId));
    }),
    diagnostics,
  };
}

/** The page node holding a row field: a Region's world and shape are its area's, the rest its character's. */
function holderIndex(page: PlacePageBody, subjectNodeId: string, field: string): number {
  if (AREA_FIELDS.has(field.split(".", 1)[0] ?? "")) {
    const areaIds = new Set(
      page.edges
        .filter(
          (edge) => edge.source === subjectNodeId && edge.sourcePort === "region" && edge.targetPort === "subject",
        )
        .map((edge) => edge.target),
    );
    const index = page.nodes.findIndex((node) => node.nodeType === "area" && areaIds.has(node.id));
    if (index >= 0) return index;
  }
  return page.nodes.findIndex((node) => node.id === subjectNodeId);
}

/** A Region node's Behaviours, as its family holds them (an id, a type, a config). */
function behavioursOf(config: Record<string, unknown> | undefined): Array<{ id: string; type: string }> {
  return Array.isArray(config?.modules) ? (config.modules as Array<{ id: string; type: string }>) : [];
}
