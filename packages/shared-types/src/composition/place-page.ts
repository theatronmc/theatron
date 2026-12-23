import { requireNodeFamily } from "./families";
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
  type RefusedProjection,
} from "./character-page";
import {
  PAGE_TRIGGER_SUBJECTS,
  POINT_PAGE_TRIGGERS,
  REGION_PAGE_TRIGGERS,
  SPAWN_PAGE_TRIGGERS,
  type PageTrigger,
} from "./page-triggers";

export type PlacePageBody = CharacterPageBody;

type NewPlacePage = Pick<PlacePageBody, "nodes" | "edges" | "viewport">;

const PLACE_PAGE_CODES = characterPageCodes("place", { "standing-invalid": "place-page.area-invalid" });

export type PlacePageIssueCode = (typeof PLACE_PAGE_CODES)[CharacterPageRule];
export type PlacePageIssue = CharacterPageIssue<PlacePageIssueCode>;

export interface PlacePageKind extends CharacterPageKind<PlacePageIssueCode> {
  scope: FlowScope;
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
    interaction: [
      ...options.triggers.map((entry) => entry.spec),
      ...flowNodeSpecsFor(scope).filter((spec) => !starts.has(spec.type)),
    ],
    fillers: SCOPED_FLOW_START_NODES[scope],
    programIdPrefix: `start:${scope}:`,
    claims: () => [],
    codes: PLACE_PAGE_CODES,
    characterCount: options.characterCount,
    scope,
  };
  return { ...kind, nodeSpecs: characterPageNodeSpecs(kind, options.entities) };
}

const UNSET_HEIGHTS = { yMin: null, yMax: null } as const;
const WORLD_POINT_MAP_FIELDS = ["world", "x", "z", "y"] as const;

export const PLACE_PAGE_KINDS: Readonly<Record<FlowScope, PlacePageKind>> = {
  region: placePageKind("region", {
    names: { page: "Region page", of: "the Region" },
    characterCount: "A Region page holds a single Region.",
    chapter: REGION_CHAPTER,
    triggers: REGION_PAGE_TRIGGERS,
    standing: {
      in: { region: "area" },
      limits: { area: { max: 1, message: "A Region has a single area." } },
      mismatch: "A Region stands in its area.",
    },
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

function placePageKindOf(page: { nodes: readonly FlowPageNode[] }): PlacePageKind | undefined {
  return Object.values(PLACE_PAGE_KINDS).find((kind) => kindCharacter(page, kind) !== undefined);
}

export function validatePlacePage(page: PlacePageBody): PlacePageIssue[] {
  return validateCharacterPage(page, placePageKindOf(page) ?? PLACE_PAGE_KINDS.region);
}

export function isPlacePlacementEdit(current: PlacePageBody, next: PlacePageBody): boolean {
  const kind = placePageKindOf(current);
  return kind !== undefined && placePageKindOf(next) === kind && isCharacterPageMapEdit(current, next, kind);
}

export interface PlacePageRow {
  subjectNodeId: string;
  pageId: string;
  kind: typeof CONTENT_KIND.REGION | typeof CONTENT_KIND.WORLD_POINT;
  key: string;
  label: string;
  body: Record<string, unknown>;
  nodeIds: Record<string, string>;
}

export const PLACE_KEY_NAMESPACES = ["placement", "region", "point"] as const;
export type PlaceKeyNamespace = (typeof PLACE_KEY_NAMESPACES)[number];

export interface PlacePageClaim {
  pageId: string;
  subjectNodeId: string;
  namespace: PlaceKeyNamespace;
  key: string;
}

export type PlacePageProjection =
  { ok: true; rows: PlacePageRow[]; claims: PlacePageClaim[] } | RefusedProjection<PlacePageIssue>;

const WORLD_POINT_KINDS: Readonly<Record<Exclude<FlowScope, "region">, string>> = { point: "poi", spawn: "spawn" };

export function projectPlacePages(pages: readonly PlacePageBody[]): PlacePageProjection {
  const issues = pages.flatMap((page) =>
    validatePlacePage(page).map((entry) => ({ ...entry, path: `pages.${page.pageId}.${entry.path}` })),
  );
  if (issues.length) return { ok: false, stage: "nodes", issues };
  return projectPlaceNodes(pages);
}

function entityConfigIssues(page: BookPageBody, entityTypes: ReadonlySet<string>): PlacePageIssue[] {
  const issues: PlacePageIssue[] = [];
  for (const [index, node] of page.nodes.entries()) {
    if (!entityTypes.has(node.nodeType)) continue;
    for (const invalid of requireNodeFamily(node.nodeType).schema(node.config))
      issues.push({
        code: "place-page.node-config-invalid",
        path: `pages.${page.pageId}.nodes.${index}.config.${invalid.path}`,
        message: invalid.message,
      });
  }
  return issues;
}

const TRIGGER_RULE_CODE = {
  config: "place-page.node-config-invalid",
  count: "place-page.trigger-count",
  unbound: "place-page.unbound",
} as const;

function triggerRuleIssues(page: BookPageBody, triggers: readonly PageTrigger[]): PlacePageIssue[] {
  return validateSubjectTriggers(page, triggers).map((invalid) => {
    const code = TRIGGER_RULE_CODE[invalid.rule];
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

export function projectPlaceNodes(pages: readonly BookPageBody[]): PlacePageProjection {
  const issues: PlacePageIssue[] = [];
  let stage: RefusedProjection<PlacePageIssue>["stage"] = "bindings";
  const rows: PlacePageRow[] = [];
  const claims: PlacePageClaim[] = [];
  const kinds = new Map(Object.values(PLACE_PAGE_KINDS).map((kind) => [kind.scope as string, kind]));
  const entityTypes = new Set(["region", "area", "point", "spawn"]);
  const triggers = Object.values(PLACE_PAGE_KINDS).flatMap((kind) => kind.triggers);
  for (const page of pages) {
    const pageIssues = [...entityConfigIssues(page, entityTypes), ...triggerRuleIssues(page, triggers)];
    issues.push(...pageIssues);
    if (pageIssues.length) {
      stage = "nodes";
      continue;
    }
    const areas = areasByRegion(page, issues);
    for (const node of page.nodes) {
      const kind = kinds.get(node.nodeType);
      if (kind) projectPlaceNode(page, node, kind, areas, rows, claims);
    }
  }
  if (issues.length) return { ok: false, stage, issues };
  const duplicates = PLACE_KEY_NAMESPACES.flatMap((namespace) =>
    duplicateKeys(claims.filter((entry) => entry.namespace === namespace)),
  );
  if (duplicates.length)
    return {
      ok: false,
      stage: "keys",
      issues: duplicates.map((key) => ({
        code: "place-page.key-duplicate",
        path: "pages",
        message: `The key ${key} appears on two pages.`,
      })),
    };
  return { ok: true, rows, claims };
}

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

export function newPointPage(input: NewWorldPoint): NewPlacePage {
  return newWorldPointPage(PLACE_PAGE_KINDS.point, input);
}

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
