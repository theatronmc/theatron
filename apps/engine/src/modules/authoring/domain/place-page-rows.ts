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

export type StoredPlaceKeys = Readonly<Record<PlaceKeyNamespace, ReadonlySet<string>>>;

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

export interface PublishedPlacePages {
  rows: PlacePageRow[];
  unplacedRegions: RegionRow[];
}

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

export function placePageRegions(page: BookPageBody): Array<RegionRow & { subjectNodeId: string }> {
  return page.nodes
    .filter((node) => node.nodeType === "region")
    .map((node) => {
      const { key, modules } = node.config;
      return { subjectNodeId: node.id, key: String(key), body: { key, modules } };
    });
}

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

interface PlacePageCandidate {
  page: PlacePageBody;
  rows: PlacePageRow[];
  claims: PlacePageClaim[];
}

function candidates(pages: readonly PlacePageBody[]): PlacePageCandidate[] {
  return pages.flatMap((page) => {
    const projection = projectPlaceNodes([page]);
    return projection.ok ? [{ page, rows: projection.rows, claims: projection.claims }] : [];
  });
}

const AREA_FIELDS = new Set(["world", "shape"]);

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
    unplacedRegions: admitted.flatMap(({ page, rows }) => {
      const placedSubjects = new Set(rows.map((row) => row.subjectNodeId));
      return placePageRegions(page).filter((region) => !placedSubjects.has(region.subjectNodeId));
    }),
    diagnostics,
  };
}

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

function behavioursOf(config: Record<string, unknown> | undefined): Array<{ id: string; type: string }> {
  return Array.isArray(config?.modules) ? (config.modules as Array<{ id: string; type: string }>) : [];
}
