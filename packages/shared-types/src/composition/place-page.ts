import { nodeFamily } from "./families";
import { subjectProgramPage, validateSubjectTriggers } from "./subject-program";
import type { BookPageBody } from "./book-pages";
import { CONTENT_KIND, POINT_CHAPTER, REGION_CHAPTER } from "../authoring";
import {
  SCOPED_FLOW_START_NODES,
  flowNodeSpecsFor,
  type FlowNodeSpec,
  type FlowPageNode,
  type FlowScope,
} from "../flow";
import { DEFAULT_REGION_POLICY } from "../region-policy";
import {
  characterPageCodes,
  characterPageNodeSpecs,
  characterPageProgram,
  duplicateKeys,
  isCharacterPageMapEdit,
  kindCharacter,
  newCharacterPage,
  validateCharacterPage,
  type CharacterMapOwnership,
  type CharacterPageBody,
  type CharacterPageIssue,
  type CharacterPageKind,
  type CharacterPageRule,
  type CharacterStanding,
} from "./character-page";
import {
  PAGE_TRIGGER_SUBJECTS,
  POINT_PAGE_TRIGGERS,
  REGION_PAGE_TRIGGERS,
  SPAWN_PAGE_TRIGGERS,
  type PageTrigger,
} from "./page-triggers";

// Place pages (Sprint 155, ADR-0117 §7): a Region's page — the Region, its area and its triggers — and
// a Point's or a Spawn's, each one placement-class node and its triggers. They share the page rules'
// codes, the projection into today's rows and one budget.

/** A Region's, Point's or Spawn's page as stored: a character page. */
export type PlacePageBody = CharacterPageBody;

type NewPlacePage = Pick<PlacePageBody, "nodes" | "edges" | "viewport">;

const PLACE_PAGE_CODES = characterPageCodes("place", { "standing-invalid": "place-page.area-invalid" });

export type PlacePageIssueCode = (typeof PLACE_PAGE_CODES)[CharacterPageRule];
export type PlacePageIssue = CharacterPageIssue<PlacePageIssueCode>;

/**
 * A kind of place page: a Region's, a Point's or a Spawn's. Each is a kind of its own, since its
 * character, its triggers, its vocabulary and its runtime scope differ; Points and Spawns share a
 * chapter, and all three one budget.
 */
export interface PlacePageKind extends CharacterPageKind<PlacePageIssueCode> {
  /** Its flows' vocabulary and runtime scope (`flow:<scope>/<key>`), and its character's node type. */
  scope: FlowScope;
  /** Its node vocabulary, as MCP's catalog and the editor's palette show it (`characterPageNodeSpecs`). */
  nodeSpecs: readonly FlowNodeSpec[];
}

function placePageKind(
  scope: FlowScope,
  options: {
    names: PlacePageKind["names"];
    characterCount: string;
    chapter: typeof REGION_CHAPTER | typeof POINT_CHAPTER;
    triggers: readonly PageTrigger[];
    standing: CharacterStanding | null;
    map: CharacterMapOwnership;
    entities: ReadonlyArray<Pick<FlowNodeSpec, "type" | "label" | "hint">>;
  },
): PlacePageKind {
  const starts = new Set(SCOPED_FLOW_START_NODES[scope].map((start) => start.nodeType));
  const kind: Omit<PlacePageKind, "nodeSpecs"> = {
    names: options.names,
    stem: "place",
    chapter: options.chapter,
    budget: "places",
    subject: PAGE_TRIGGER_SUBJECTS[scope],
    entities: options.entities.map((spec) => spec.type),
    standing: options.standing,
    map: options.map,
    triggers: options.triggers,
    // The scope's palette, its starts given way to the page's triggers.
    interaction: [
      ...options.triggers.map((entry) => entry.spec),
      ...flowNodeSpecsFor(scope).filter((spec) => !starts.has(spec.type)),
    ],
    // Every stored flow of the scope holds all its starts (decision 8).
    fillers: SCOPED_FLOW_START_NODES[scope],
    programIdPrefix: `start:${scope}:`,
    claims: () => [],
    codes: PLACE_PAGE_CODES,
    characterCount: options.characterCount,
    scope,
  };
  return { ...kind, nodeSpecs: characterPageNodeSpecs(kind, options.entities) };
}

/** A Region's heights, which stay unset: Regions reach from bedrock to the sky. */
const UNSET_HEIGHTS = { yMin: null, yMax: null } as const;
/** What the map owns of a Point or a Spawn: where it stands. */
const WORLD_POINT_MAP_FIELDS = ["world", "x", "z", "y"] as const;

/** The Region, Point and Spawn page kinds, by their scope. */
export const PLACE_PAGE_KINDS: Readonly<Record<FlowScope, PlacePageKind>> = {
  region: placePageKind("region", {
    names: { page: "Region page", of: "the Region" },
    characterCount: "A Region page holds a single Region.",
    chapter: REGION_CHAPTER,
    triggers: REGION_PAGE_TRIGGERS,
    // One area per Region (decision 5): several would need WorldGuard identities of their own.
    standing: {
      in: { region: "area" },
      limits: { area: { max: 1, message: "A Region has a single area." } },
      mismatch: "A Region stands in its area.",
    },
    // Its area's world and polygon (Sprint 155c); an area drawn anew is drawn as a new Region's, and
    // the Region keeps its row key.
    map: {
      fields: { area: ["world", "shape.vertices"] },
      standing: { nodeType: "area", drawn: { shape: UNSET_HEIGHTS } },
    },
    entities: [
      {
        type: "region",
        label: "Region",
        hint: "The Region: name, key, priority, parent Region, rules, titles and Behaviors. Its output carries the Region to its area and to the triggers.",
      },
      {
        type: "area",
        label: "Area",
        hint: "The Region's polygon in a world, where its rules and triggers apply. Receives the Region.",
      },
    ],
  }),
  point: placePageKind("point", {
    names: { page: "Point page", of: "the Point" },
    characterCount: "A Point page holds a single Point.",
    chapter: POINT_CHAPTER,
    triggers: POINT_PAGE_TRIGGERS,
    standing: null,
    map: { fields: { point: WORLD_POINT_MAP_FIELDS }, standing: null },
    entities: [
      {
        type: "point",
        label: "Point",
        hint: "A point of interest: world, coordinates and settings. Its output carries the point to the triggers.",
      },
    ],
  }),
  spawn: placePageKind("spawn", {
    names: { page: "Spawn page", of: "the Spawn" },
    characterCount: "A Spawn page holds a single Spawn.",
    chapter: POINT_CHAPTER,
    triggers: SPAWN_PAGE_TRIGGERS,
    standing: null,
    map: { fields: { spawn: WORLD_POINT_MAP_FIELDS }, standing: null },
    entities: [
      {
        type: "spawn",
        label: "Spawn",
        hint: "Where players appear: world, coordinates and settings. Its output carries the spawn to the triggers.",
      },
    ],
  }),
};

/** A page's place page kind: the kind of the first of its characters, a Region before a Point before a Spawn. */
function placePageKindOf(page: { nodes: readonly FlowPageNode[] }): PlacePageKind | undefined {
  return Object.values(PLACE_PAGE_KINDS).find((kind) => kindCharacter(page, kind) !== undefined);
}

/**
 * A place page's rules (`validateCharacterPage`) under its kind: one Region and at most one area, the
 * Region's triggers fed by it, and an interaction graph in the Region vocabulary; or one Point, or one
 * Spawn, with its triggers, in its vocabulary. A page with none of them is held to a Region's.
 */
export function validatePlacePage(page: PlacePageBody): PlacePageIssue[] {
  return validateCharacterPage(page, placePageKindOf(page) ?? PLACE_PAGE_KINDS.region);
}

/**
 * Whether `next` changes the place page `current` only as the map may (Sprint 155c): an area's world
 * and polygon, a Point's or a Spawn's world and coordinates; an area taken off the map with its edge,
 * the Region left "Senza area"; or, on a Region "Senza area", one area drawn — its world and polygon,
 * fed the Region. Everything else on the page stays as stored.
 */
export function isPlacePlacementEdit(current: PlacePageBody, next: PlacePageBody): boolean {
  const kind = placePageKindOf(current);
  return kind !== undefined && placePageKindOf(next) === kind && isCharacterPageMapEdit(current, next, kind);
}

/** A place page as the row capture reads today (Sprint 155b), and its program's page nodes. */
export interface PlacePageRow {
  subjectNodeId: string;
  pageId: string;
  kind: typeof CONTENT_KIND.REGION | typeof CONTENT_KIND.WORLD_POINT;
  /** Its character's `resourceKey`, else its `key`. */
  key: string;
  label: string;
  body: Record<string, unknown>;
  /** Each node of the body's flow by its node on the page (`characterPageProgram`); none without a flow. */
  nodeIds: Record<string, string>;
}

/**
 * The namespaces a place page's keys live in among capture's rows: a placement row key — one
 * namespace across kinds, NPC placements included — a Region's key, and a Point's or Spawn's key.
 */
export const PLACE_KEY_NAMESPACES = ["placement", "region", "point"] as const;
export type PlaceKeyNamespace = (typeof PLACE_KEY_NAMESPACES)[number];

/** A key a place page claims in one namespace; a Region page "Senza area" still claims its Region's. */
export interface PlacePageClaim {
  pageId: string;
  subjectNodeId: string;
  namespace: PlaceKeyNamespace;
  key: string;
}

export type PlacePageProjection =
  { ok: true; rows: PlacePageRow[]; claims: PlacePageClaim[] } | { ok: false; issues: PlacePageIssue[] };

/** The world-point kind a Point's and a Spawn's rows store. */
const WORLD_POINT_KINDS: Readonly<Record<Exclude<FlowScope, "region">, string>> = { point: "poi", spawn: "spawn" };

/**
 * Place pages as the rows capture reads today (decision 8), each body as the engine stores it after
 * its kind's parse:
 * - a Region page with its area is a `region` row — the Region's fields, the area's world and shape,
 *   and its flow — keyed by the Region's `resourceKey`, else its key, a row key the Region keeps
 *   while its area is taken off and drawn again. A Region page without an area is "Senza area"
 *   (decision 6): no row, while its key stays claimed;
 * - a Point or Spawn page is a `world-point` row of kind `poi` or `spawn`, keyed likewise.
 * A body's flow is its page's program (`characterPageProgram`), which holds every start of its scope,
 * so a page has none only without triggers. Each page's claims name the keys it holds, a Region page
 * "Senza area" its Region's among them.
 * Refused, with the pages' issues, when a page breaks its rules, or two pages hold one row key, one
 * Region key or one point key. Node ids are the book's to keep unique (`inspectFlowBookGraph`).
 */
export function projectPlacePages(pages: readonly PlacePageBody[]): PlacePageProjection {
  const issues = pages.flatMap((page) =>
    validatePlacePage(page).map((entry) => ({ ...entry, path: `pages.${page.pageId}.${entry.path}` })),
  );
  if (issues.length) return { ok: false, issues };
  return projectPlaceNodes(pages);
}

function entityConfigIssues(page: BookPageBody, entityTypes: ReadonlySet<string>): PlacePageIssue[] {
  const issues: PlacePageIssue[] = [];
  for (const [index, node] of page.nodes.entries()) {
    if (!entityTypes.has(node.nodeType)) continue;
    for (const invalid of nodeFamily(node.nodeType)!.schema(node.config))
      issues.push({
        code: "place-page.node-config-invalid",
        path: `pages.${page.pageId}.nodes.${index}.config.${invalid.path}`,
        message: invalid.message,
      });
  }
  return issues;
}

function triggerRuleIssues(page: BookPageBody, triggers: readonly PageTrigger[]): PlacePageIssue[] {
  return validateSubjectTriggers(page, triggers).map((invalid) => {
    const code =
      invalid.rule === "config"
        ? "place-page.node-config-invalid"
        : invalid.rule === "count"
          ? "place-page.trigger-count"
          : "place-page.unbound";
    return { code, path: `pages.${page.pageId}.${invalid.path}`, message: invalid.message };
  });
}

function areasByRegion(page: BookPageBody, issues: PlacePageIssue[]): Map<string, FlowPageNode> {
  const regions = new Set(page.nodes.filter((node) => node.nodeType === "region").map((node) => node.id));
  const areas = new Map<string, FlowPageNode>();
  for (const [index, area] of page.nodes.entries()) {
    if (area.nodeType !== "area") continue;
    const bindings = page.edges.filter((edge) => edge.target === area.id && edge.targetPort === "subject");
    const binding = bindings.length === 1 ? bindings[0] : undefined;
    if (!binding || binding.sourcePort !== "region" || !regions.has(binding.source)) {
      issues.push({
        code: "place-page.unbound",
        path: `pages.${page.pageId}.nodes.${index}`,
        message: "The Area must receive a single Region.",
      });
      continue;
    }
    if (areas.has(binding.source)) {
      issues.push({
        code: "place-page.area-invalid",
        path: `pages.${page.pageId}.nodes.${index}`,
        message: "The Region can have a single Area.",
      });
      continue;
    }
    areas.set(binding.source, area);
  }
  return areas;
}

function projectPlaceNode(
  page: BookPageBody,
  node: FlowPageNode,
  kind: PlacePageKind,
  areas: ReadonlyMap<string, FlowPageNode>,
  rows: PlacePageRow[],
  claims: PlacePageClaim[],
) {
  const character = node.config;
  const vocabulary = new Map(kind.nodeSpecs.map((spec) => [spec.type, spec.ports]));
  const programPage = subjectProgramPage(page, node.id, kind.triggers, (type) => vocabulary.get(type) ?? []);
  const program = programPage && characterPageProgram(programPage, kind);
  const flow = program ? { flow: program.flow } : {};
  const row = {
    subjectNodeId: node.id,
    pageId: page.pageId,
    label: character.label as string,
    nodeIds: program?.nodeIds ?? {},
  };
  const key = character.key as string;
  const rowKey = (character.resourceKey ?? key) as string;
  const claim = (namespace: PlaceKeyNamespace, claimed: string) =>
    claims.push({ pageId: page.pageId, subjectNodeId: node.id, namespace, key: claimed });
  if (kind.scope === "region") {
    claim("region", key);
    const area = areas.get(node.id)?.config;
    if (!area) return;
    claim("placement", rowKey);
    const { label, priority, parentKey, flags, modules } = character;
    const body = { key, label, world: area.world, shape: area.shape, priority, parentKey, flags, modules, ...flow };
    rows.push({ ...row, kind: CONTENT_KIND.REGION, key: rowKey, body });
  } else {
    claim("point", key);
    claim("placement", rowKey);
    const { label, world, x, z, y, config } = character;
    const body = { key, kind: WORLD_POINT_KINDS[kind.scope], label, world, x, z, y, config, ...flow };
    rows.push({ ...row, kind: CONTENT_KIND.WORLD_POINT, key: rowKey, body });
  }
}

/** Place module contribution after graph validation, resolving each Area and program by subject. */
export function projectPlaceNodes(pages: readonly BookPageBody[]): PlacePageProjection {
  const issues: PlacePageIssue[] = [];
  const rows: PlacePageRow[] = [];
  const claims: PlacePageClaim[] = [];
  const kinds = new Map(Object.values(PLACE_PAGE_KINDS).map((kind) => [kind.scope as string, kind]));
  const entityTypes = new Set(["region", "area", "point", "spawn"]);
  const triggers = Object.values(PLACE_PAGE_KINDS).flatMap((kind) => kind.triggers);
  for (const page of pages) {
    const pageIssues = [...entityConfigIssues(page, entityTypes), ...triggerRuleIssues(page, triggers)];
    issues.push(...pageIssues);
    if (pageIssues.length) continue;
    const areas = areasByRegion(page, issues);
    for (const node of page.nodes) {
      const kind = kinds.get(node.nodeType);
      if (kind) projectPlaceNode(page, node, kind, areas, rows, claims);
    }
  }
  if (issues.length) return { ok: false, issues };
  const duplicates = PLACE_KEY_NAMESPACES.flatMap((namespace) =>
    duplicateKeys(claims.filter((entry) => entry.namespace === namespace)),
  );
  if (duplicates.length)
    return {
      ok: false,
      issues: duplicates.map((key) => ({
        code: "place-page.key-duplicate",
        path: "pages",
        message: `The key ${key} appears on two pages.`,
      })),
    };
  return { ok: true, rows, claims };
}

/**
 * A new Region's page contents: the Region as a new one is stored today — priority 0, no parent, the
 * default rules, no Behaviours — its area when one is given, and its three triggers wired to it where
 * today's starts stand, as every Region's flow has held them. The map and MCP create Regions with it.
 */
export function newRegionPage(input: {
  label: string;
  key: string;
  newId: () => string;
  area?: { world: string; vertices: Array<{ x: number; z: number }> };
}): NewPlacePage {
  const { label, key, newId, area } = input;
  const region = {
    nodeType: "region",
    config: { label, key, priority: 0, parentKey: null, flags: structuredClone(DEFAULT_REGION_POLICY), modules: [] },
  };
  const standing = area
    ? { nodeType: "area", config: { world: area.world, shape: { vertices: area.vertices, ...UNSET_HEIGHTS } } }
    : null;
  return newCharacterPage(PLACE_PAGE_KINDS.region, region, standing, REGION_PAGE_TRIGGERS, newId);
}

/** Where a new Point or Spawn stands, and its settings (none by default, as the world-point kind stores them). */
export interface NewWorldPoint {
  label: string;
  key: string;
  world: string;
  x: number;
  z: number;
  y?: number | null;
  config?: Record<string, unknown>;
  newId: () => string;
}

/** A new Point's page contents: the Point, and its trigger wired to it where today's start stands. */
export function newPointPage(input: NewWorldPoint): NewPlacePage {
  return newWorldPointPage(PLACE_PAGE_KINDS.point, input);
}

/** A new Spawn's page contents: the Spawn, and its two triggers wired to it where today's starts stand. */
export function newSpawnPage(input: NewWorldPoint): NewPlacePage {
  return newWorldPointPage(PLACE_PAGE_KINDS.spawn, input);
}

function newWorldPointPage(kind: PlacePageKind, input: NewWorldPoint): NewPlacePage {
  const { label, key, world, x, z, y = null, config = {}, newId } = input;
  return newCharacterPage(
    kind,
    { nodeType: kind.scope, config: { label, key, world, x, z, y, config } },
    null,
    kind.triggers,
    newId,
  );
}
