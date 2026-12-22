import {
  FLOW_BOOK_CANVAS_LIMITS,
  scopedFlowDraftIssues,
  type FlowNodeSpec,
  type FlowPageNode,
  type FlowPageViewport,
  type FlowPortSpec,
  type ScopedFlow,
  type ScopedFlowNode,
} from "../flow";
import type { ReservedChapter } from "../authoring";
import { canonicalJson } from "../runtime-snapshot";
import { nodeFamily } from "./families";
import { pageTriggerIssues, type PageTrigger, type PageTriggerSubject } from "./page-triggers";
import { record } from "./placement-grammar";
import { validateTypedPageGraph } from "./typed-page-graph";

// A character page holds one character — an NPC or a population's crowd (Sprint 154), a Region, a
// Point or a Spawn (Sprint 155) — where it stands, and an interaction graph its triggers start. Each
// page kind declares its character, its triggers and its vocabulary; the rules, the editor's view and
// capture's program are this module's, once for every kind.

/** An edge of a character page: today's scoped edge — its ports may be implied (`out`, `in`), and it may wait. */
export interface CharacterPageEdge {
  id: string;
  source: string;
  target: string;
  sourcePort?: string;
  targetPort?: string;
  waitSeconds?: number;
}

/** A character page as stored: page nodes, and edges that keep today's scoped-flow shape. */
export interface CharacterPageBody extends Record<string, unknown> {
  schemaVersion: 1;
  pageId: string;
  nodes: FlowPageNode[];
  edges: CharacterPageEdge[];
  viewport: FlowPageViewport;
}

const CHARACTER_PAGE_RULES = [
  "limit",
  "node-id-duplicate",
  "node-id-reserved",
  "node-type-unknown",
  "node-config-invalid",
  "character-count",
  "trigger-count",
  "trigger-missing",
  "edge-invalid",
  "unbound",
  "flow-invalid",
  "key-duplicate",
  "standing-invalid",
] as const;

/** The rules a character page is held to; each page kind reports them under codes of its own. */
export type CharacterPageRule = (typeof CHARACTER_PAGE_RULES)[number];

/** A kind's issue codes: `<stem>-page.<rule>`, but for the rules the kind has always named otherwise. */
export function characterPageCodes<const S extends string, const R extends Partial<Record<CharacterPageRule, string>>>(
  stem: S,
  renamed: R,
): { readonly [K in CharacterPageRule]: K extends keyof R ? R[K] & string : `${S}-page.${K}` } {
  return Object.fromEntries(
    CHARACTER_PAGE_RULES.map((rule) => [rule, renamed[rule] ?? `${stem}-page.${rule}`]),
  ) as never;
}

export interface CharacterPageIssue<C extends string = string> {
  code: C;
  path: string;
  message: string;
}

/**
 * Where a kind's characters stand: placement-class nodes fed the character on `subject` — an NPC in
 * its placements, a crowd in its population module, a Region in its area.
 */
export interface CharacterStanding {
  /** Each character type's standing node type. */
  in: Readonly<Record<string, string>>;
  /** How many nodes of a standing type a page holds at most, and the refusal past it. */
  limits: Readonly<Record<string, { max: number; message: string }>>;
  /** The refusal of a standing node its page's character does not stand in. */
  mismatch: string;
}

/**
 * What the map owns on a kind's pages (ADR-0118): per node type, the config fields it sets — a dotted
 * path reaches into an object — and the standing node it may take off the page with its edges.
 */
export interface CharacterMapOwnership {
  fields: Readonly<Record<string, readonly string[]>>;
  /** None when the character stands where it is (a Point, a Spawn). */
  standing: {
    nodeType: string;
    /**
     * What a standing node the map draws on a page without one holds beside the fields it sets; `null`
     * when the map draws none (an NPC's placements are its page's to add).
     */
    drawn: Record<string, unknown> | null;
  } | null;
}

/** A kind of character page: its character, its rules, its vocabulary and the program capture makes of it. */
export interface CharacterPageKind<C extends string = string> {
  /** How its messages name the page ("NPC page") and its character ("the NPC"). */
  names: { page: string; of: string };
  /** The stem of its issue codes and of the Flow Book's and export's codes about it: `npc-page.*`, `place-page.*`. */
  stem: "npc" | "place";
  /** The reserved chapter its pages live in. */
  chapter: ReservedChapter;
  /** The Flow Book budget its pages spend. */
  budget: "npc" | "places";
  /** What feeds its triggers: its character types, the port they feed, and how its messages name it. */
  subject: PageTriggerSubject;
  /** The node types beside its interaction graph: its characters, where they stand, and (NPC pages) dialogues. */
  entities: readonly string[];
  /** Where its characters stand; none when the character stands where it is (a Point, a Spawn). */
  standing: CharacterStanding | null;
  /** What the map may change on its pages (`isCharacterPageMapEdit`). */
  map: CharacterMapOwnership;
  triggers: readonly PageTrigger[];
  /** Its interaction vocabulary: its triggers, then the actions, conditions and flow nodes its flows offer. */
  interaction: readonly FlowNodeSpec[];
  /**
   * The starts its every program holds, in trigger order: a page lacking one of these triggers gets
   * it, unconnected, since the program's node names (`n<i>`) count every start (Sprint 154e-3c-2).
   */
  fillers: readonly ScopedFlowNode[];
  /** The prefix of its triggers' program ids, which no other node may take. */
  programIdPrefix: string;
  /** The keys a node claims among capture's rows, each once per page. */
  claims(node: FlowPageNode): Array<{ token: string; key: string }>;
  codes: Readonly<Record<CharacterPageRule, C>>;
  /** The refusal of a page without exactly one character. */
  characterCount: string;
}

// Saved gates and predicates may still use the `condition` ports the page validator accepts too.
const LEGACY_CONDITION_OUTPUT: FlowPortSpec = {
  id: "condition",
  label: "Condition",
  direction: "output",
  kind: "condition",
  valueType: "boolean",
};
const LEGACY_GATE_INPUT: FlowPortSpec = {
  id: "condition",
  label: "Condition",
  direction: "input",
  kind: "condition",
  valueType: "boolean",
};
const TRIGGER_RULES = { count: "trigger-count", config: "flow-invalid", unbound: "unbound" } as const;

const triggerTypes = (kind: CharacterPageKind) => new Set(kind.triggers.map((entry) => entry.spec.type));

/** The page's character under its kind: its first node of one of the kind's character types. */
export function kindCharacter(
  page: { nodes: readonly FlowPageNode[] },
  kind: CharacterPageKind,
): FlowPageNode | undefined {
  return page.nodes.find((node) => kind.subject.families.includes(node.nodeType));
}

/**
 * A character page's rules — today's scoped-flow save rules, plus the entities: each entity by its
 * family grammar; interaction nodes by the kind's vocabulary and the draft rules; its triggers by the
 * trigger table (one of each type, settings valid, each fed the character); every edge's ports
 * (implied `out`/`in` between interaction nodes, named when the character travels on it); one
 * character, a trigger when there is anything to trigger, and every standing node wired to it.
 */
export function validateCharacterPage<C extends string>(
  page: CharacterPageBody,
  kind: CharacterPageKind<C>,
): CharacterPageIssue<C>[] {
  const issue = (rule: CharacterPageRule, path: string, message: string): CharacterPageIssue<C> => ({
    code: kind.codes[rule],
    path,
    message,
  });
  if (page.nodes.length > FLOW_BOOK_CANVAS_LIMITS.nodes || page.edges.length > FLOW_BOOK_CANVAS_LIMITS.edges)
    return [issue("limit", "nodes", `The ${kind.names.page} exceeds the canvas limits.`)];
  const issues: CharacterPageIssue<C>[] = [];
  const vocabulary = new Map(kind.interaction.map((spec) => [spec.type, spec]));
  const entities = new Set(kind.entities);
  const triggers = triggerTypes(kind);
  issues.push(...entityNodeIssues(page, kind, entities, triggers, issue));
  const characters = page.nodes.filter((node) => kind.subject.families.includes(node.nodeType));
  if (characters.length !== 1) issues.push(issue("character-count", "nodes", kind.characterCount));
  const character = characters[0];
  const characterType = character?.nodeType ?? kind.subject.families[0] ?? "";
  for (const entry of pageTriggerIssues(page, kind.triggers, characterType))
    issues.push(issue(TRIGGER_RULES[entry.rule], entry.path, entry.message));
  if (
    !page.nodes.some((node) => triggers.has(node.nodeType)) &&
    page.nodes.some((node) => !entities.has(node.nodeType))
  )
    issues.push(issue("trigger-missing", "nodes", `Interaction nodes start from a trigger of ${kind.names.of}.`));

  for (const invalid of structuralGraphIssues(page, kind, vocabulary, entities))
    issues.push(issue(structuralRule(invalid.code), invalid.path, invalid.message));
  issues.push(...duplicateKeyIssues(page, kind, issue));

  if (kind.standing) issues.push(...standingIssues(page, kind, kind.standing, character, characterType, issue));

  const flow = characterPageInteraction(page, kind);
  if (flow) {
    // The trigger table holds the kind's own starts, and capture fills those a page lacks; another
    // scope's start id on the page still asks for its siblings, as before pages had kinds.
    const ownStartMissing = (draft: { code: string; nodeId: string }) =>
      draft.code === "start-node-missing" && draft.nodeId.startsWith(kind.programIdPrefix);
    for (const entry of scopedFlowDraftIssues(flow).filter((draft) => !ownStartMissing(draft)))
      issues.push(
        issue("flow-invalid", `nodes.${page.nodes.findIndex((node) => node.id === entry.nodeId)}`, entry.message),
      );
  }
  return issues;
}

type CharacterIssueFactory<C extends string> = (
  rule: CharacterPageRule,
  path: string,
  message: string,
) => CharacterPageIssue<C>;

function entityNodeIssues<C extends string>(
  page: CharacterPageBody,
  kind: CharacterPageKind<C>,
  entities: ReadonlySet<string>,
  triggers: ReadonlySet<string>,
  issue: CharacterIssueFactory<C>,
): CharacterPageIssue<C>[] {
  const issues: CharacterPageIssue<C>[] = [];
  for (const [index, node] of page.nodes.entries()) {
    if (!triggers.has(node.nodeType) && node.id.startsWith(kind.programIdPrefix))
      issues.push(
        issue(
          "node-id-reserved",
          `nodes.${index}.id`,
          `Ids «${kind.programIdPrefix}…» belong to the triggers of ${kind.names.of}.`,
        ),
      );
    const family = entities.has(node.nodeType) ? nodeFamily(node.nodeType) : undefined;
    if (family) {
      for (const entry of family.schema(node.config))
        issues.push(issue("node-config-invalid", `nodes.${index}.config.${entry.path}`, entry.message));
    }
  }
  return issues;
}

function structuralGraphIssues(
  page: CharacterPageBody,
  kind: CharacterPageKind,
  vocabulary: ReadonlyMap<string, FlowNodeSpec>,
  entities: ReadonlySet<string>,
) {
  const byId = new Map<string, FlowPageNode>();
  for (const node of page.nodes) byId.set(node.id, node);
  return validateTypedPageGraph(
    {
      ...page,
      edges: page.edges.map((edge) => {
        const carriesSubject =
          entities.has(byId.get(edge.source)?.nodeType ?? "") || entities.has(byId.get(edge.target)?.nodeType ?? "");
        return {
          ...edge,
          sourcePort: edge.sourcePort ?? (carriesSubject ? "" : "out"),
          targetPort: edge.targetPort ?? (carriesSubject ? "" : "in"),
        };
      }),
    },
    {
      node: (type) =>
        (entities.has(type) && nodeFamily(type)) || vocabulary.has(type) ? { configIssues: () => [] } : undefined,
      port: (type, id, direction) =>
        portsOf(type, kind, vocabulary).find((port) => port.id === id && port.direction === direction),
    },
  );
}

function structuralRule(code: string): CharacterPageRule {
  if (code === "node-id-duplicate" || code === "node-type-unknown") return code;
  if (code.startsWith("edge-") || code === "port-multiplicity-exceeded") return "edge-invalid";
  if (code === "graph-limit-exceeded" || code === "graph-depth-exceeded") return "limit";
  return "flow-invalid";
}

function duplicateKeyIssues<C extends string>(
  page: CharacterPageBody,
  kind: CharacterPageKind<C>,
  issue: CharacterIssueFactory<C>,
): CharacterPageIssue<C>[] {
  const issues: CharacterPageIssue<C>[] = [];
  const claimed = new Set<string>();
  for (const [index, node] of page.nodes.entries()) {
    const repeated = new Set<string>();
    for (const { token, key } of kind.claims(node)) {
      if (claimed.has(token)) repeated.add(key);
      claimed.add(token);
    }
    for (const key of repeated)
      issues.push(issue("key-duplicate", `nodes.${index}.config`, `The key ${key} appears twice on the page.`));
  }
  return issues;
}

/** Each standing node is where the page's character stands, fed it on `subject`; no standing type past its limit. */
function standingIssues<C extends string>(
  page: CharacterPageBody,
  kind: CharacterPageKind<C>,
  standing: CharacterStanding,
  character: FlowPageNode | undefined,
  characterType: string,
  issue: CharacterIssueFactory<C>,
): CharacterPageIssue<C>[] {
  const issues: CharacterPageIssue<C>[] = [];
  const standingTypes = new Set(Object.values(standing.in));
  const standsIn = standing.in[characterType];
  for (const [index, node] of page.nodes.entries()) {
    if (!standingTypes.has(node.nodeType)) continue;
    if (node.nodeType !== standsIn) issues.push(issue("standing-invalid", `nodes.${index}`, standing.mismatch));
    else if (
      !page.edges.some(
        (edge) => edge.target === node.id && edge.targetPort === "subject" && edge.source === character?.id,
      )
    )
      issues.push(issue("unbound", `nodes.${index}`, `The ${node.nodeType} node must receive ${kind.subject.owner}.`));
  }
  for (const [type, limit] of Object.entries(standing.limits))
    if (page.nodes.filter((node) => node.nodeType === type).length > limit.max)
      issues.push(issue("standing-invalid", "nodes", limit.message));
  return issues;
}

function portsOf(
  nodeType: string,
  kind: CharacterPageKind,
  vocabulary: ReadonlyMap<string, FlowNodeSpec>,
): readonly FlowPortSpec[] {
  if (kind.entities.includes(nodeType) || triggerTypes(kind).has(nodeType)) return nodeFamily(nodeType)?.ports ?? [];
  const ports = vocabulary.get(nodeType)?.ports ?? [];
  if (!nodeType.startsWith("condition.")) return ports;
  return [
    ...ports,
    ...(ports.some((port) => port.id === "condition" && port.direction === "output") ? [] : [LEGACY_CONDITION_OUTPUT]),
    ...(nodeType === "condition.gate" && !ports.some((port) => port.id === "condition" && port.direction === "input")
      ? [LEGACY_GATE_INPUT]
      : []),
  ];
}

/**
 * A kind's node vocabulary, as a palette or MCP's catalog shows it: its entities, with their
 * families' ports, and its interaction vocabulary, every trigger taking the character on its input.
 */
export function characterPageNodeSpecs(
  kind: CharacterPageKind,
  entities: ReadonlyArray<Pick<FlowNodeSpec, "type" | "label" | "hint">>,
): readonly FlowNodeSpec[] {
  const triggers = triggerTypes(kind);
  return [
    ...entities.map((spec) => ({
      ...spec,
      category: "data" as const,
      ports: [...(nodeFamily(spec.type)?.ports ?? [])],
    })),
    ...kind.interaction.map((spec) =>
      triggers.has(spec.type) ? { ...spec, ports: [...nodeFamily(spec.type)!.ports] } : spec,
    ),
  ];
}

/**
 * A character page's interaction graph as the Flow editor edits it (Sprint 154e): its triggers — in
 * the trigger table's order, each a start of the graph under its page id — then its other interaction
 * nodes in page order, and the edges between them. `null` when the page has no trigger: a character
 * with no flow.
 */
export function characterPageInteraction(page: CharacterPageBody, kind: CharacterPageKind): ScopedFlow | null {
  const triggers = kind.triggers.flatMap((entry) => page.nodes.filter((node) => node.nodeType === entry.spec.type));
  if (!triggers.length) return null;
  const starts = new Set(triggers);
  const types = triggerTypes(kind);
  const interaction = [
    ...triggers,
    ...page.nodes.filter((node) => !kind.entities.includes(node.nodeType) && !types.has(node.nodeType)),
  ];
  const ids = new Set(interaction.map((node) => node.id));
  return {
    schemaVersion: 1,
    nodes: interaction.map((node) => ({
      id: node.id,
      nodeType: node.nodeType,
      config: node.config,
      x: node.x,
      y: node.y,
      ...(starts.has(node) ? { start: true, deletable: false } : {}),
    })),
    edges: page.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)),
  };
}

/**
 * An interaction graph written back onto its page (Sprint 154c, triggers 154e), the inverse of
 * `characterPageInteraction`: its nodes and edges replace the page's in place, new ones after, and the
 * entities keep their nodes and edges. A trigger the character does not feed yet — one added from the
 * palette — is bound to it by a new edge from `newId`. An unchanged graph gives back the same page.
 */
export function withCharacterPageInteraction(
  page: CharacterPageBody,
  flow: ScopedFlow,
  newId: () => string,
  kind: CharacterPageKind,
): CharacterPageBody {
  const asPageNode = ({ id, nodeType, config, x, y }: ScopedFlowNode, stored?: FlowPageNode): FlowPageNode => ({
    ...stored,
    id,
    nodeType,
    config,
    x,
    y,
  });
  const isEntity = (node: FlowPageNode) => kind.entities.includes(node.nodeType);
  const graphNodes = new Map(flow.nodes.map((node) => [node.id, node]));
  const nodes = [
    ...page.nodes.flatMap((node) => {
      if (isEntity(node)) return [node];
      const edited = graphNodes.get(node.id);
      return edited ? [asPageNode(edited, node)] : [];
    }),
    ...[...graphNodes.values()]
      .filter((node) => !page.nodes.some((stored) => stored.id === node.id))
      .map((node) => asPageNode(node)),
  ];
  const entities = new Set(page.nodes.filter(isEntity).map((node) => node.id));
  const graphEdges = new Map(flow.edges.map((edge) => [edge.id, edge]));
  const present = new Set(nodes.map((node) => node.id));
  const kept: CharacterPageEdge[] = [
    ...page.edges.flatMap((edge) => {
      if (entities.has(edge.source) || entities.has(edge.target)) return [edge];
      const edited = graphEdges.get(edge.id);
      return edited ? [edited] : [];
    }),
    ...[...graphEdges.values()].filter((edge) => !page.edges.some((stored) => stored.id === edge.id)),
  ].filter((edge) => present.has(edge.source) && present.has(edge.target));
  const character = kindCharacter(page, kind);
  const port = kind.subject.input.id;
  const types = triggerTypes(kind);
  const unfed = character
    ? nodes.filter(
        (node) =>
          types.has(node.nodeType) &&
          !kept.some((edge) => edge.source === character.id && edge.target === node.id && edge.targetPort === port),
      )
    : [];
  return {
    ...page,
    nodes,
    edges: [
      ...kept,
      ...unfed.map((node) => ({
        id: newId(),
        source: character!.id,
        sourcePort: port,
        target: node.id,
        targetPort: port,
      })),
    ],
  };
}

/** The keys two of capture's rows share, each once per repeat. */
export function duplicateKeys(entries: ReadonlyArray<{ key: string }>): string[] {
  const seen = new Set<string>();
  return entries.flatMap(({ key }) => (seen.has(key) ? [key] : (seen.add(key), [])));
}

/** A page's interaction as capture hands it to the compiler, and each program node's page node. */
export interface CharacterPageProgram {
  flow: ScopedFlow;
  /** Each flow node's node on the page: a trigger's program id names its trigger node. A filler has none. */
  nodeIds: Record<string, string>;
}

/**
 * The interaction graph as capture hands it to the compiler (Sprint 154e, owners 154e-3c, Regions
 * 155). Every trigger takes its program id and its runtime type, so the program keys it feeds depend
 * on its type alone. The starts come first, in trigger order: the page's own, and a filler for each of
 * the kind's fillers the page lacks — it compiles to no program, but as a start it holds a place in
 * the node order that names each program graph's nodes (`n<i>`), which published graphs keep. Then
 * the other interaction nodes in page order, and the edges between them. `null` without a trigger.
 */
export function characterPageProgram(page: CharacterPageBody, kind: CharacterPageKind): CharacterPageProgram | null {
  const view = characterPageInteraction(page, kind);
  if (!view) return null;
  const byType = new Map(kind.triggers.map((entry) => [entry.spec.type, entry]));
  const programIds = new Map(
    view.nodes.flatMap((node) => {
      const entry = node.start ? byType.get(node.nodeType) : undefined;
      return entry ? [[node.id, entry.programId] as const] : [];
    }),
  );
  const programId = (id: string) => programIds.get(id) ?? id;
  const starts = kind.triggers.flatMap((entry) => {
    const held = view.nodes.filter((node) => node.start && node.nodeType === entry.spec.type);
    if (held.length) return held.map((node) => ({ ...node, id: entry.programId, nodeType: entry.runtimeType }));
    const filler = kind.fillers.find((start) => start.id === entry.programId);
    return filler ? [{ ...filler, config: structuredClone(filler.config) }] : [];
  });
  return {
    flow: {
      schemaVersion: 1,
      nodes: [...starts, ...view.nodes.filter((node) => !node.start)],
      edges: view.edges.map((edge) => ({ ...edge, source: programId(edge.source), target: programId(edge.target) })),
    },
    nodeIds: Object.fromEntries(view.nodes.map((node) => [programId(node.id), node.id])),
  };
}

/**
 * A new page's contents: its character, where it stands when given, and the given triggers wired to
 * it — each where its filler start stands, else at the origin. MCP, the Flow Book and the map create
 * characters with it.
 */
export function newCharacterPage(
  kind: CharacterPageKind,
  character: Pick<FlowPageNode, "nodeType" | "config">,
  standing: Pick<FlowPageNode, "nodeType" | "config"> | null,
  triggers: readonly PageTrigger[],
  newId: () => string,
): Pick<CharacterPageBody, "nodes" | "edges" | "viewport"> {
  const port = kind.subject.input.id;
  const characterId = newId();
  const triggerNodes = triggers.map((entry): FlowPageNode => {
    const { x, y } = kind.fillers.find((start) => start.id === entry.programId) ?? { x: 0, y: 0 };
    return {
      id: newId(),
      nodeType: entry.spec.type,
      config: structuredClone(entry.defaultConfig),
      x,
      y,
    };
  });
  const nodes: FlowPageNode[] = [{ id: characterId, ...character, x: -400, y: 0 }, ...triggerNodes];
  const edges: CharacterPageEdge[] = triggerNodes.map((node) => ({
    id: newId(),
    source: characterId,
    sourcePort: port,
    target: node.id,
    targetPort: port,
  }));
  if (standing) {
    const standingId = newId();
    nodes.push({ id: standingId, ...standing, x: -400, y: 200 });
    edges.push({ id: newId(), ...standingEdge(kind, characterId, standingId) });
  }
  return { nodes, edges, viewport: { x: 0, y: 0, zoom: 1 } };
}

/** The edge feeding a standing node its character, on the character's port, bar its id. */
function standingEdge(kind: CharacterPageKind, characterId: string, standingId: string): Omit<CharacterPageEdge, "id"> {
  return { source: characterId, sourcePort: kind.subject.input.id, target: standingId, targetPort: "subject" };
}

/**
 * Whether `next` changes the `kind` page `current` only as the map may (ADR-0118; NPCs 154d, places
 * 155c): the fields `kind.map` gives it on their nodes; standing nodes taken off the page with their
 * edges; or, on a page standing nowhere, one standing node drawn — holding what the map sets and what
 * the kind's drawn node holds — fed the character by one edge. Nothing else may differ: node order, canvas
 * positions, every other field, the edges and the viewport. So the map sends a page back exactly as
 * stored but for what it owns.
 */
export function isCharacterPageMapEdit(
  current: CharacterPageBody,
  next: CharacterPageBody,
  kind: CharacterPageKind,
): boolean {
  const { fields, standing } = kind.map;
  const stored = new Set(current.nodes.map((node) => node.id));
  const kept = new Set(next.nodes.map((node) => node.id));
  const removed = new Set(
    current.nodes.filter((node) => node.nodeType === standing?.nodeType && !kept.has(node.id)).map((node) => node.id),
  );
  const added = next.nodes.filter((node) => !stored.has(node.id));
  const [firstAdded] = added;
  if (firstAdded && (added.length > 1 || !isDrawnStanding(current, next, firstAdded, kind))) return false;
  const unowned = (page: CharacterPageBody, dropped: ReadonlySet<string>) =>
    canonicalJson({
      ...page,
      nodes: page.nodes
        .filter((node) => !dropped.has(node.id))
        .map((node) => ({ ...node, config: withoutFields(node.config, fields[node.nodeType] ?? []) })),
      edges: page.edges.filter((edge) => !dropped.has(edge.source) && !dropped.has(edge.target)),
    });
  return unowned(current, removed) === unowned(next, new Set(added.map((node) => node.id)));
}

/**
 * A standing node the map drew on `page`, whose stored `current` stood nowhere: of the kind's drawn
 * type, holding what the map sets and the drawn node's rest, fed the character by one edge.
 */
function isDrawnStanding(
  current: CharacterPageBody,
  page: CharacterPageBody,
  node: FlowPageNode,
  kind: CharacterPageKind,
): boolean {
  const drawn = kind.map.standing;
  const character = kindCharacter(page, kind);
  if (
    !drawn?.drawn ||
    node.nodeType !== drawn.nodeType ||
    !character ||
    current.nodes.some((entry) => entry.nodeType === drawn.nodeType)
  )
    return false;
  const edges = page.edges.filter((edge) => edge.source === node.id || edge.target === node.id);
  return (
    canonicalJson(withoutFields(node.config, kind.map.fields[node.nodeType] ?? [])) === canonicalJson(drawn.drawn) &&
    edges.length === 1 &&
    canonicalJson(withoutFields({ ...edges[0] }, ["id"])) === canonicalJson(standingEdge(kind, character.id, node.id))
  );
}

/** A record without the given fields; `shape.vertices` takes the vertices out of the shape. */
function withoutFields(value: Record<string, unknown>, fields: readonly string[]): Record<string, unknown> {
  return fields.reduce((rest, field) => withoutPath(rest, field.split(".")), value);
}

function withoutPath(value: Record<string, unknown>, fieldPath: readonly string[]): Record<string, unknown> {
  const field = fieldPath.at(0);
  const path = fieldPath.slice(1);
  if (field === undefined || !(field in value)) return value;
  const { [field]: inner, ...rest } = value;
  if (!path.length) return rest;
  return record(inner) ? { ...rest, [field]: withoutPath(inner, path) } : value;
}
