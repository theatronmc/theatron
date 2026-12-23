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
import { nodeFamily, requireNodeFamily } from "./families";
import { pageTriggerIssues, type PageTrigger, type PageTriggerSubject } from "./page-triggers";
import { record } from "./placement-grammar";
import { validateTypedPageGraph } from "./typed-page-graph";

export interface CharacterPageEdge {
  id: string;
  source: string;
  target: string;
  sourcePort?: string;
  targetPort?: string;
  waitSeconds?: number;
}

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

export interface CharacterStanding {
  in: Readonly<Record<string, string>>;
  limits: Readonly<Record<string, { max: number; message: string }>>;
  mismatch: string;
}

export interface CharacterMapOwnership {
  fields: Readonly<Record<string, readonly string[]>>;
  standing: {
    nodeType: string;
    drawn: Record<string, unknown> | null;
  } | null;
}

export interface CharacterPageKind<C extends string = string> {
  names: { page: string; of: string };
  stem: "npc" | "place";
  chapter: ReservedChapter;
  budget: "npc" | "places";
  subject: PageTriggerSubject;
  entities: readonly string[];
  standing: CharacterStanding | null;
  map: CharacterMapOwnership;
  triggers: readonly PageTrigger[];
  interaction: readonly FlowNodeSpec[];
  fillers: readonly ScopedFlowNode[];
  /** The prefix of its triggers' program ids, which no other node may take. */
  programIdPrefix: string;
  claims(node: FlowPageNode): Array<{ token: string; key: string }>;
  codes: Readonly<Record<CharacterPageRule, C>>;
  characterCount: string;
}

/** What a projection checks, in order: it stops at the first stage that has issues, so the later ones stay unseen. */
export const PROJECTION_STAGES = ["nodes", "bindings", "keys"] as const;

export interface RefusedProjection<I> {
  ok: false;
  stage: (typeof PROJECTION_STAGES)[number];
  issues: I[];
}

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

export function kindCharacter(
  page: { nodes: readonly FlowPageNode[] },
  kind: CharacterPageKind,
): FlowPageNode | undefined {
  return page.nodes.find((node) => kind.subject.families.includes(node.nodeType));
}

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
      triggers.has(spec.type) ? { ...spec, ports: [...requireNodeFamily(spec.type).ports] } : spec,
    ),
  ];
}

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
  const unfedEdges = character
    ? nodes
        .filter(
          (node) =>
            types.has(node.nodeType) &&
            !kept.some((edge) => edge.source === character.id && edge.target === node.id && edge.targetPort === port),
        )
        .map((node) => ({ id: newId(), source: character.id, sourcePort: port, target: node.id, targetPort: port }))
    : [];
  return {
    ...page,
    nodes,
    edges: [...kept, ...unfedEdges],
  };
}

export function duplicateKeys(entries: ReadonlyArray<{ key: string }>): string[] {
  const seen = new Set<string>();
  return entries.flatMap(({ key }) => (seen.has(key) ? [key] : (seen.add(key), [])));
}

export interface CharacterPageProgram {
  flow: ScopedFlow;
  nodeIds: Record<string, string>;
}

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

function standingEdge(kind: CharacterPageKind, characterId: string, standingId: string): Omit<CharacterPageEdge, "id"> {
  return { source: characterId, sourcePort: kind.subject.input.id, target: standingId, targetPort: "subject" };
}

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
