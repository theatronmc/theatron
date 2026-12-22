import { subjectProgramPage, validateSubjectTriggers } from "./subject-program";
import { requireNodeFamily } from "./families";
import type { BookPageBody } from "./book-pages";
import { required } from "../required";
import {
  NPC_CHAPTER,
  canonicalWorldMapLocalId,
  type CapturedNpcProgram,
  type CapturedNpcProgramOwner,
} from "../authoring";
import type { ConversationDefinition } from "../conversation";
import {
  flowNodeSpecsFor,
  type FlowNodeSpec,
  type FlowPageNode,
  type FlowPortSpec,
  type FlowVocabulary,
  type ScopedFlow,
} from "../flow";
import {
  characterPageCodes,
  characterPageInteraction,
  characterPageNodeSpecs,
  characterPageProgram,
  duplicateKeys,
  isCharacterPageMapEdit,
  kindCharacter,
  newCharacterPage,
  validateCharacterPage,
  withCharacterPageInteraction,
  type CharacterPageBody,
  type CharacterPageEdge,
  type CharacterPageIssue,
  type CharacterPageKind,
  type CharacterPageRule,
} from "./character-page";
import { NPC_PAGE_TRIGGERS, PAGE_TRIGGER_SUBJECTS, npcTrigger } from "./page-triggers";

export const NPC_PAGE_ENTITY_TYPES = ["npc", "crowd", "placement", "population", "dialogue"] as const;
export const NPC_RIGHT_CLICK = "event.npc-right-click";

const RIGHT_CLICK = required(npcTrigger(NPC_RIGHT_CLICK), `trigger ${NPC_RIGHT_CLICK}`);

export type NpcPageEdge = CharacterPageEdge;

export type NpcPageBody = CharacterPageBody;

const NPC_PAGE_CODES = characterPageCodes("npc", {
  "character-count": "npc-page.npc-count",
  "standing-invalid": "npc-page.population-invalid",
});

export type NpcPageIssueCode = (typeof NPC_PAGE_CODES)[CharacterPageRule];
export type NpcPageIssue = CharacterPageIssue<NpcPageIssueCode>;

export interface PopulationCaptureRow {
  subjectNodeId: string;
  pageId: string;
  region: string;
  module: string;
  crowd: Record<string, unknown>;
}

export interface NpcCaptureRows {
  definitions: Array<{ key: string; label: string; body: Record<string, unknown> }>;
  placements: Array<{ key: string; label: string; body: Record<string, unknown> }>;
  programs: Array<Omit<CapturedNpcProgram, "label">>;
  owners: CapturedNpcProgramOwner[];
  dialogues: Array<{ key: string; label: string; body: { conversation: ConversationDefinition } }>;
  populations: PopulationCaptureRow[];
}

export type NpcPageProjection = { ok: true; rows: NpcCaptureRows } | { ok: false; issues: NpcPageIssue[] };

export const NPC_INTERACTION_SPECS: readonly FlowNodeSpec[] = [
  ...NPC_PAGE_TRIGGERS.map((entry) => entry.spec),
  ...flowNodeSpecsFor("npc-page"),
];

export const NPC_PAGE_KIND: CharacterPageKind<NpcPageIssueCode> = {
  names: { page: "NPC page", of: "the NPC" },
  stem: "npc",
  chapter: NPC_CHAPTER,
  budget: "npc",
  subject: PAGE_TRIGGER_SUBJECTS.npc,
  entities: NPC_PAGE_ENTITY_TYPES,
  standing: {
    in: { npc: "placement", crowd: "population" },
    limits: { population: { max: 1, message: "A population lives in a single Population module." } },
    mismatch: "An NPC stands in a Placement, a population in a Population module.",
  },
  map: {
    fields: { placement: ["world", "position", "orientation"] },
    standing: { nodeType: "placement", drawn: null },
  },
  triggers: NPC_PAGE_TRIGGERS,
  interaction: NPC_INTERACTION_SPECS,
  fillers: [
    {
      id: RIGHT_CLICK.programId,
      nodeType: NPC_RIGHT_CLICK,
      config: { ...RIGHT_CLICK.defaultConfig },
      x: 0,
      y: 0,
      start: true,
      deletable: false,
    },
  ],
  programIdPrefix: "start:npc:",
  claims: claimedKeys,
  codes: NPC_PAGE_CODES,
  characterCount: "An NPC page holds a single character: an NPC or a population.",
};

export function pageCharacter(page: { nodes: readonly FlowPageNode[] }): FlowPageNode | undefined {
  return kindCharacter(page, NPC_PAGE_KIND);
}

export function isNpcPage(page: { nodes: readonly FlowPageNode[] }): boolean {
  return pageCharacter(page) !== undefined;
}

export function npcDefinitionNode(
  page: { nodes: readonly FlowPageNode[] },
  subjectNodeId?: string,
): FlowPageNode | undefined {
  const characters = page.nodes.filter((node) => node.nodeType === "npc");
  return subjectOrOnly(characters, subjectNodeId);
}

function subjectOrOnly<T extends { id: string }>(characters: readonly T[], subjectNodeId?: string): T | undefined {
  if (subjectNodeId) return characters.find((node) => node.id === subjectNodeId);
  return characters.length === 1 ? characters[0] : undefined;
}

export function npcPlacementSubject(page: BookPageBody, placementNodeId: string): FlowPageNode | undefined {
  const bindings = page.edges.filter(
    (edge) => edge.target === placementNodeId && edge.targetPort === "subject" && edge.sourcePort === "npc",
  );
  const [binding] = bindings;
  return binding && bindings.length === 1 ? npcDefinitionNode(page, binding.source) : undefined;
}

export function npcPageName(page: { nodes: readonly FlowPageNode[] }): string | null {
  if (page.nodes.some((node) => !NPC_PAGE_NODE_SPECS.some((spec) => spec.type === node.nodeType))) return null;
  const character = npcDefinitionNode(page);
  if (character?.nodeType !== "npc") return null;
  const definition = character.config.definition as { name?: unknown } | undefined;
  const name =
    typeof definition?.name === "string" && definition.name.trim() ? definition.name : character.config.label;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

const NPC_PAGE_ENTITY_SPECS: ReadonlyArray<Pick<FlowNodeSpec, "type" | "label" | "hint">> = [
  {
    type: "npc",
    label: "NPC",
    hint: "The character: name, appearance and interactions. Its output carries the NPC to the nodes that use it.",
  },
  {
    type: "crowd",
    label: "Population",
    hint: "The inhabitants of a Population module: the common name, the goal and the profiles by index. Its output carries the NPCs to the triggers.",
  },
  {
    type: "placement",
    label: "Placement",
    hint: "Where the character stands: world, coordinates and orientation. Receives the NPC.",
  },
  {
    type: "population",
    label: "Population module",
    hint: "The Region and the Population module where the inhabitants live; the Region decides how many and when. Receives the population.",
  },
  {
    type: "dialogue",
    label: "Dialogue",
    hint: "One of the character's conversations, opened by «Open dialogue» with its id.",
  },
];

export function flowVocabularySpecs(vocabulary: FlowVocabulary): readonly FlowNodeSpec[] {
  return vocabulary === "npc-page" ? NPC_INTERACTION_SPECS : flowNodeSpecsFor(vocabulary);
}

export const NPC_PAGE_NODE_SPECS: readonly FlowNodeSpec[] = characterPageNodeSpecs(
  NPC_PAGE_KIND,
  NPC_PAGE_ENTITY_SPECS,
);

export function newNpcPage(input: {
  label: string;
  key: string;
  newId: () => string;
  definition?: Record<string, unknown>;
  placement?: {
    world: string;
    position: { x: number; y?: number | null; z: number };
    orientation?: { yaw?: number; pitch?: number };
  };
}): Pick<NpcPageBody, "nodes" | "edges" | "viewport"> {
  const { label, key, newId, placement } = input;
  const definition = input.definition ?? {
    schemaVersion: 2,
    name: label.slice(0, 64),
    entityType: "minecraft:player",
    lifecycle: { mode: "persistent", respawn: { enabled: true, delaySeconds: 5 } },
    properties: {},
    traits: [],
  };
  const standing = placement
    ? {
        nodeType: "placement",
        config: {
          label,
          key,
          world: placement.world,
          position: placement.position,
          ...(placement.orientation ? { orientation: placement.orientation } : {}),
        },
      }
    : null;
  return newCharacterPage(
    NPC_PAGE_KIND,
    { nodeType: "npc", config: { label, key, definition: { ...definition, id: key } } },
    standing,
    [RIGHT_CLICK],
    newId,
  );
}

export function newPopulationPage(input: {
  label: string;
  region: string;
  module: string;
  crowd?: Record<string, unknown>;
  newId: () => string;
}): Pick<NpcPageBody, "nodes" | "edges" | "viewport"> {
  const { label, region, module, crowd, newId } = input;
  return newCharacterPage(
    NPC_PAGE_KIND,
    { nodeType: "crowd", config: { ...crowd, label } },
    { nodeType: "population", config: { region, module } },
    [RIGHT_CLICK],
    newId,
  );
}

export function isNpcPlacementEdit(current: NpcPageBody, next: NpcPageBody): boolean {
  return isCharacterPageMapEdit(current, next, NPC_PAGE_KIND);
}

export type PopulationRegionMove = { region: string; modules: ReadonlySet<string> } | null;

export function reboundPopulations(page: NpcPageBody, moves: ReadonlyMap<string, PopulationRegionMove>): NpcPageBody {
  const dropped = new Set<string>();
  let changed = false;
  const nodes = page.nodes.flatMap((node) => {
    const region = node.config.region;
    if (node.nodeType !== "population" || typeof region !== "string" || !moves.has(region)) return [node];
    const move = moves.get(region);
    if (!move || !move.modules.has(String(node.config.module))) {
      dropped.add(node.id);
      return [];
    }
    if (move.region === region) return [node];
    changed = true;
    return [{ ...node, config: { ...node.config, region: move.region } }];
  });
  if (!changed && !dropped.size) return page;
  return { ...page, nodes, edges: page.edges.filter((edge) => !dropped.has(edge.source) && !dropped.has(edge.target)) };
}

export function validateNpcPage(page: NpcPageBody): NpcPageIssue[] {
  return validateCharacterPage(page, NPC_PAGE_KIND);
}

export function projectNpcPages(pages: readonly NpcPageBody[]): NpcPageProjection {
  const issues = pages.flatMap((page) =>
    validateNpcPage(page).map((entry) => ({ ...entry, path: `pages.${page.pageId}.${entry.path}` })),
  );
  if (issues.length) return { ok: false, issues };
  return projectNpcNodes(pages);
}

type NpcPageNode = BookPageBody["nodes"][number];

function entityConfigIssues(page: BookPageBody, entityTypes: ReadonlySet<string>): NpcPageIssue[] {
  const issues: NpcPageIssue[] = [];
  for (const [index, node] of page.nodes.entries()) {
    if (!entityTypes.has(node.nodeType)) continue;
    for (const invalid of requireNodeFamily(node.nodeType).schema(node.config))
      issues.push({
        code: "npc-page.node-config-invalid",
        path: `pages.${page.pageId}.nodes.${index}.config.${invalid.path}`,
        message: invalid.message,
      });
  }
  return issues;
}

const TRIGGER_RULE_CODE = {
  config: "npc-page.node-config-invalid",
  count: "npc-page.trigger-count",
  unbound: "npc-page.unbound",
} as const;

function triggerRuleIssues(page: BookPageBody): NpcPageIssue[] {
  return validateSubjectTriggers(page, NPC_PAGE_TRIGGERS).map((invalid) => {
    const code = TRIGGER_RULE_CODE[invalid.rule];
    return { code, path: `pages.${page.pageId}.${invalid.path}`, message: invalid.message };
  });
}

function projectCharacters(
  page: BookPageBody,
  characters: ReadonlyMap<string, NpcPageNode>,
  vocabulary: ReadonlyMap<string, readonly FlowPortSpec[]>,
  rows: NpcCaptureRows,
) {
  for (const character of characters.values()) {
    const definitionKey = character.nodeType === "npc" ? (character.config.key as string) : null;
    const programPage = subjectProgramPage(page, character.id, NPC_PAGE_TRIGGERS, (type) => vocabulary.get(type) ?? []);
    const interaction = programPage && characterPageProgram(programPage, NPC_PAGE_KIND);
    if (interaction)
      rows.programs.push({ subjectNodeId: character.id, pageId: page.pageId, ...interaction, definitionKey });
    if (character.nodeType === "npc" && definitionKey !== null)
      rows.definitions.push({
        key: definitionKey,
        label: character.config.label as string,
        body: character.config.definition as Record<string, unknown>,
      });
  }
}

function projectPlacement(rows: NpcCaptureRows, page: BookPageBody, node: NpcPageNode, character: NpcPageNode) {
  const placement = {
    key: (node.config.resourceKey ?? node.config.key) as string,
    label: node.config.label as string,
    body: placementBody(node.config, character.config.key as string),
  };
  rows.placements.push(placement);
  rows.owners.push({
    subjectNodeId: character.id,
    origin: "placement",
    ownerKey: npcPlacementIdentity(placement.key, placement.body.key),
    label: placement.label,
    pageId: page.pageId,
    sourceKey: placement.key,
  });
}

function projectPopulation(
  rows: NpcCaptureRows,
  page: BookPageBody,
  node: NpcPageNode,
  character: NpcPageNode,
  populationSubjects: Set<string>,
): boolean {
  if (populationSubjects.has(character.id)) return false;
  populationSubjects.add(character.id);
  rows.populations.push({
    subjectNodeId: character.id,
    pageId: page.pageId,
    region: node.config.region as string,
    module: node.config.module as string,
    crowd: crowdFields(character.config),
  });
  return true;
}

function projectBoundNode(
  rows: NpcCaptureRows,
  issues: NpcPageIssue[],
  page: BookPageBody,
  node: NpcPageNode,
  index: number,
  characters: ReadonlyMap<string, NpcPageNode>,
  populationSubjects: Set<string>,
) {
  const bindings = page.edges.filter(
    (edge) => edge.target === node.id && edge.targetPort === "subject" && edge.sourcePort === "npc",
  );
  const [binding] = bindings;
  const character = binding && bindings.length === 1 ? characters.get(binding.source) : undefined;
  const expected = node.nodeType === "placement" ? "npc" : "crowd";
  if (!character || character.nodeType !== expected) {
    issues.push({
      code: "npc-page.unbound",
      path: `pages.${page.pageId}.nodes.${index}`,
      message: `The ${node.nodeType} node must receive a single ${expected}.`,
    });
    return;
  }
  if (node.nodeType === "placement") projectPlacement(rows, page, node, character);
  else if (!projectPopulation(rows, page, node, character, populationSubjects))
    issues.push({
      code: "npc-page.population-invalid",
      path: `pages.${page.pageId}.nodes.${index}`,
      message: "The population can be connected to a single module.",
    });
}

function projectPageNodes(
  rows: NpcCaptureRows,
  issues: NpcPageIssue[],
  page: BookPageBody,
  characters: ReadonlyMap<string, NpcPageNode>,
) {
  const populationSubjects = new Set<string>();
  for (const [index, node] of page.nodes.entries()) {
    if (node.nodeType === "placement" || node.nodeType === "population")
      projectBoundNode(rows, issues, page, node, index, characters, populationSubjects);
    if (node.nodeType === "dialogue") {
      const conversation = node.config.conversation as ConversationDefinition;
      rows.dialogues.push({
        key: `conversation:${conversation.id}`,
        label: node.config.label as string,
        body: { conversation },
      });
    }
  }
}

export function projectNpcNodes(pages: readonly BookPageBody[]): NpcPageProjection {
  const issues: NpcPageIssue[] = [];
  const rows: NpcCaptureRows = {
    definitions: [],
    placements: [],
    programs: [],
    owners: [],
    dialogues: [],
    populations: [],
  };
  const vocabulary = new Map(NPC_PAGE_NODE_SPECS.map((spec) => [spec.type, spec.ports]));
  const entityTypes = new Set<string>(NPC_PAGE_ENTITY_TYPES);
  for (const page of pages) {
    const pageIssues = [...entityConfigIssues(page, entityTypes), ...triggerRuleIssues(page)];
    issues.push(...pageIssues);
    if (pageIssues.length) continue;
    const characters = new Map(
      page.nodes.filter((node) => node.nodeType === "npc" || node.nodeType === "crowd").map((node) => [node.id, node]),
    );
    projectCharacters(page, characters, vocabulary, rows);
    projectPageNodes(rows, issues, page, characters);
  }
  if (issues.length) return { ok: false, issues };
  const duplicates = [
    rows.definitions,
    rows.placements,
    rows.dialogues,
    rows.populations.map((row) => ({ key: populationKey(row) })),
  ].flatMap(duplicateKeys);
  if (duplicates.length)
    return {
      ok: false,
      issues: duplicates.map((key) => ({
        code: "npc-page.key-duplicate",
        path: "pages",
        message: `The key ${key} appears on two NPC pages.`,
      })),
    };
  return { ok: true, rows };
}

const NPC_KEY_STEM_MAX = 96;

export function npcKeyCandidate(label: string, attempt = 1): string {
  const suffix = attempt > 1 ? `-${attempt}` : "";
  const stem = canonicalWorldMapLocalId(label).replace(/^[^a-z0-9]+/, "") || "npc";
  return `npc:${stem.slice(0, NPC_KEY_STEM_MAX - suffix.length)}${suffix}`;
}

export interface NpcPageSummary {
  pageId: string;
  subjectNodeId?: string;
  label: string;
  lockVersion: number;
  character: { key: string | null; label: string };
  placements: Array<{
    nodeId: string;
    key: string;
    world: string;
    position: { x: number; y?: number | null; z: number };
  }>;
  /** The Region module a crowd lives in; `null` for an NPC, or a crowd not bound yet. */
  population: { region: string; module: string } | null;
}

export function summarizeNpcPage(
  page: NpcPageBody,
  label: string,
  lockVersion: number,
  subjectNodeId?: string,
): NpcPageSummary {
  const characters = page.nodes.filter((node) => node.nodeType === "npc" || node.nodeType === "crowd");
  const character = subjectOrOnly(characters, subjectNodeId);
  if (!character) throw new Error("The summary needs an explicit subject.");
  const bound = new Set(
    page.edges
      .filter((edge) => edge.source === character.id && edge.sourcePort === "npc" && edge.targetPort === "subject")
      .map((edge) => edge.target),
  );
  const population = page.nodes.find((node) => node.nodeType === "population" && bound.has(node.id));
  return {
    pageId: page.pageId,
    subjectNodeId: character.id,
    label,
    lockVersion,
    character: {
      key: character.nodeType === "npc" ? String(character.config.key) : null,
      label: String(character.config.label),
    },
    placements: page.nodes
      .filter((node) => node.nodeType === "placement" && bound.has(node.id))
      .map((node) => {
        const { key, resourceKey, world, position } = node.config as {
          key?: unknown;
          resourceKey?: unknown;
          world: string;
          position: { x: number; y?: number | null; z: number };
        };
        return { nodeId: node.id, key: npcPlacementIdentity(String(resourceKey ?? key), key), world, position };
      }),
    population: population
      ? { region: String(population.config.region), module: String(population.config.module) }
      : null,
  };
}

export function npcPlacementIdentity(rowKey: string, key: unknown): string {
  return typeof key === "string" ? key : `direct:placement/${rowKey}`;
}

function claimedKeys(node: FlowPageNode): Array<{ token: string; key: string }> {
  const { key, resourceKey, conversation } = node.config as {
    key?: unknown;
    resourceKey?: unknown;
    conversation?: { id?: unknown };
  };
  const rowKey = resourceKey ?? key;
  if (node.nodeType === "placement" && typeof rowKey === "string") {
    const identity = npcPlacementIdentity(rowKey, key);
    return [
      { token: `placement ${rowKey}`, key: rowKey },
      { token: `npc ${identity}`, key: identity },
    ];
  }
  if (node.nodeType === "dialogue" && typeof conversation?.id === "string")
    return [{ token: `dialogue ${conversation.id}`, key: conversation.id }];
  return [];
}

export function populationSubject(
  page: NpcPageBody,
  binding: { region: string; module: string },
): FlowPageNode | undefined {
  const populations = page.nodes.filter(
    (node) =>
      node.nodeType === "population" && node.config.region === binding.region && node.config.module === binding.module,
  );
  const [population] = populations;
  if (populations.length !== 1 || !population) return undefined;
  const edges = page.edges.filter(
    (edge) => edge.target === population.id && edge.targetPort === "subject" && edge.sourcePort === "npc",
  );
  const [edge] = edges;
  if (edges.length !== 1 || !edge) return undefined;
  return page.nodes.find((node) => node.id === edge.source && node.nodeType === "crowd");
}

export function withCrowdInhabitant(
  page: NpcPageBody,
  index: number,
  profile: Record<string, unknown> | null,
  subjectNodeId?: string,
): NpcPageBody {
  const crowds = page.nodes.filter(
    (node) => node.nodeType === "crowd" && (!subjectNodeId || node.id === subjectNodeId),
  );
  const [crowd] = crowds;
  if (crowds.length !== 1 || !crowd) throw new Error("Select exactly one crowd node before editing an inhabitant.");
  if (!Number.isInteger(index) || index < 0)
    throw new RangeError(`Inhabitant index ${index} is not a population index.`);
  const indexOf = (entry: unknown) => Number((entry as { index?: unknown } | null)?.index);
  return {
    ...page,
    nodes: page.nodes.map((node) => {
      if (node.id !== crowd.id) return node;
      const stored = Array.isArray(node.config.inhabitants) ? node.config.inhabitants : undefined;
      const others = (stored ?? []).filter((entry) => indexOf(entry) !== index);
      const inhabitants = (profile ? [...others, { ...profile, index }] : others).sort(
        (a, b) => indexOf(a) - indexOf(b),
      );
      return { ...node, config: { ...node.config, ...(stored || inhabitants.length ? { inhabitants } : {}) } };
    }),
  };
}

export function regionRuntimeKey(region: { key: string; body: Record<string, unknown> }): string {
  return typeof region.body.key === "string" ? region.body.key : region.key;
}

export function pagePopulation(page: { nodes: readonly FlowPageNode[] }): { region: string; module: string } | null {
  const node = page.nodes.find((entry) => entry.nodeType === "population");
  return node ? { region: String(node.config.region), module: String(node.config.module) } : null;
}

export function populationKey(row: Pick<PopulationCaptureRow, "region" | "module">): string {
  return `${row.region}/${row.module}`;
}

export function crowdFields(config: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(config).filter(([field]) => field !== "label"));
}

export function npcPageInteraction(page: NpcPageBody): ScopedFlow | null {
  return characterPageInteraction(page, NPC_PAGE_KIND);
}

export function withNpcPageInteraction(page: NpcPageBody, flow: ScopedFlow, newId: () => string): NpcPageBody {
  return withCharacterPageInteraction(page, flow, newId, NPC_PAGE_KIND);
}

function placementBody(config: Record<string, unknown>, definitionKey: string): Record<string, unknown> {
  const position = config.position as Record<string, unknown>;
  const orientation = (config.orientation ?? {}) as { yaw?: number; pitch?: number };
  return {
    ...(config.key !== undefined ? { key: config.key } : {}),
    definitionKey,
    worldKey: config.world,
    x: position.x,
    ...("y" in position ? { y: position.y } : {}),
    z: position.z,
    ...(orientation.yaw !== undefined ? { yaw: orientation.yaw } : {}),
    ...(orientation.pitch !== undefined ? { pitch: orientation.pitch } : {}),
    ...(config.overrides !== undefined ? { overrides: config.overrides } : {}),
  };
}
