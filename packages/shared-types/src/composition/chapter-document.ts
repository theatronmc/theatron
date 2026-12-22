import { EXTENSION_ENTRY_NODE_TYPE } from "../flow-extension-node";
import type { FlowBookBody } from "../authoring";
import type { ProductRequirement } from "../product-requirement";
import {
  extractFlowNodeVariableUsages,
  flowPageNodeSpecFor,
  type FlowPageBody,
  type FlowPageEdge,
  type FlowPageNode,
} from "../flow";
import { isQuestObjectiveNode, questProgressVariableKey } from "../quest-objectives";
import { classifyFlowQuests } from "../quest-flow-compatibility";
import { canonicalJson } from "../runtime-snapshot";
import { nodeFamily as registeredFamily, type NodeFamily } from "./families";
import { characterPageKindOf, type BookPageBody } from "./book-pages";
import { renameStoryTextKeys } from "../story-text";
import { compareCodeUnits } from "../code-unit-order";

/**
 * A chapter as it travels (ADR-0118 §6, Sprint 153): its pages without their ids or server, the
 * Story variables they use, and what a server needs to run them. The one format a tenant library
 * entry stores and a `flow` product version carries; `exportChapter` makes it, `installChapter`
 * lands it in a server.
 */
export interface PortableChapterDocument {
  schemaVersion: 1;
  label: string;
  pages: PortableChapterPage[];
  variables: PortableChapterVariable[];
  requirements: ProductRequirement[];
  /** The Quest nodes the source latched in the advanced editor (ADR-0094); a copy opens there too. */
  advancedQuests: string[];
}

export interface PortableChapterPage {
  label: string;
  nodes: FlowPageNode[];
  edges: FlowPageEdge[];
  /** The Quest node whose title names the page, when the page's name follows it. */
  namedAfterQuest?: string;
}

/** A chapter document's canonical JSON is at most this long: the library's rows stay bounded. */
export const CHAPTER_DOCUMENT_MAX_BYTES = 1_048_576;

export interface PortableChapterVariable {
  key: string;
  label: string;
  body: Record<string, unknown>;
}

export interface ChapterIssue {
  code:
    | "export.chapter-missing"
    | "export.chapter-empty"
    | "export.npc-page"
    | "export.place-page"
    | "export.too-large"
    | "export.page-missing"
    | "export.extension-node"
    | "export.unknown-family"
    | "export.server-local"
    | "export.reference-outside"
    | "export.variable-missing"
    | "export.variable-server-local";
  path: string;
  message: string;
}

/** A server's Flow Book as export reads it: the book, its pages and its Story resources. */
export interface ChapterSource {
  book: FlowBookBody;
  pages: readonly BookPageBody[];
  storyResources: readonly { key: string; kind: string; label: string; body: Record<string, unknown> }[];
  /** The Quest keys the book latched in the advanced editor. */
  advancedQuestKeys?: readonly string[];
  /** Page id → the Quest node whose title names that page. */
  questPages?: ReadonlyMap<string, string>;
}

export type ChapterExport = { ok: true; document: PortableChapterDocument } | { ok: false; issues: ChapterIssue[] };

const BINDING_LIMITS = { family: 64, subjectKey: 128, label: 160 };

/**
 * Why a character page stays home, by its kind's stem: its copy re-keys its character and dialogues,
 * which arrives with Sprint 156 — for place pages too (Sprint 155, decision 7).
 */
const CHARACTER_PAGE_EXPORT: Readonly<Record<"npc" | "place", (label: string) => string>> = {
  npc: (label) => `The page «${label}» is an NPC: NPC pages are exported from Sprint 156.`,
  place: (label) => `The page «${label}» is a Region, a Point or a Spawn: these pages are exported from Sprint 156.`,
};

interface ExportState {
  issues: ChapterIssue[];
  features: Map<string, ProductRequirement>;
  bindings: ProductRequirement[];
  variableKeys: Set<string>;
  pages: PortableChapterPage[];
}

function exportNode(
  state: ExportState,
  node: FlowPageNode,
  path: string,
  kept: FlowPageNode[],
  familyOf: (type: string) => NodeFamily | undefined,
) {
  const { issues, features, bindings, variableKeys } = state;
  if (node.nodeType === EXTENSION_ENTRY_NODE_TYPE) {
    issues.push({
      code: "export.extension-node",
      path,
      message: `The node «${nodeName(node)}» uses an extension and is not exported: extensions are not portable between servers.`,
    });
    return;
  }
  const family = familyOf(node.nodeType);
  if (!family)
    issues.push({
      code: "export.unknown-family",
      path,
      message: `The node «${nodeName(node)}» does not belong to a known family.`,
    });
  else if (family.portability === "server-local")
    issues.push({
      code: "export.server-local",
      path,
      message: `The node «${nodeName(node)}» belongs to this server and is not exported.`,
    });
  else if (family.portability === "binding") bindings.push(bindingRequirement(node));
  else {
    kept.push(node);
    for (const feature of family.requirements.features)
      features.set(canonicalJson(feature), { kind: "feature", key: feature.key, value: feature.value });
    for (const usage of extractFlowNodeVariableUsages(node)) variableKeys.add(usage.variableKey);
  }
}

function exportEntry(
  state: ExportState,
  source: ChapterSource,
  entry: FlowBookBody["pages"][number],
  index: number,
  familyOf: (type: string) => NodeFamily | undefined,
) {
  const { issues, pages } = state;
  const stored = source.pages.find((page) => page.pageId === entry.id);
  const kind = stored && characterPageKindOf(stored);
  if (kind) {
    issues.push({
      code: `export.${kind.stem}-page`,
      path: `pages.${index}`,
      message: CHARACTER_PAGE_EXPORT[kind.stem](entry.label),
    });
    return;
  }
  const body = stored as FlowPageBody | undefined;
  if (!body) {
    issues.push({
      code: "export.page-missing",
      path: `pages.${index}`,
      message: `The page «${entry.label}» was not found.`,
    });
    return;
  }
  const kept: FlowPageNode[] = [];
  for (const node of body.nodes) exportNode(state, node, `pages.${index}.nodes.${node.id}`, kept, familyOf);
  const keptIds = new Set(kept.map((node) => node.id));
  const namedAfter = source.questPages?.get(entry.id);
  pages.push({
    label: entry.label,
    nodes: kept,
    edges: body.edges.filter((edge) => keptIds.has(edge.source) && keptIds.has(edge.target)),
    ...(namedAfter && keptIds.has(namedAfter) ? { namedAfterQuest: namedAfter } : {}),
  });
}

function reportReferencesOutside(pages: readonly PortableChapterPage[], issues: ChapterIssue[]) {
  const inChapter = new Set(pages.flatMap((page) => page.nodes.map((node) => node.id)));
  for (const [index, page] of pages.entries()) {
    for (const node of page.nodes) {
      for (const target of referencedNodeIds(node)) {
        if (!inChapter.has(target))
          issues.push({
            code: "export.reference-outside",
            path: `pages.${index}.nodes.${node.id}`,
            message: `The node «${nodeName(node)}» refers to a node outside the chapter.`,
          });
      }
    }
  }
}

function exportVariables(
  variableKeys: ReadonlySet<string>,
  storyResources: ChapterSource["storyResources"],
  issues: ChapterIssue[],
): PortableChapterVariable[] {
  return [...variableKeys].sort(compareCodeUnits).flatMap((key): PortableChapterVariable[] => {
    const resource = storyResources.find((row) => row.key === key);
    if (!resource) {
      issues.push({
        code: "export.variable-missing",
        path: `variables.${key}`,
        message: `The variable ${key} does not exist.`,
      });
      return [];
    }
    if (resource.kind !== "variable") {
      issues.push({
        code: "export.variable-server-local",
        path: `variables.${key}`,
        message: `${key} is an external value of this server and is not exported.`,
      });
      return [];
    }
    return [{ key: resource.key, label: resource.label, body: resource.body }];
  });
}

/**
 * A server's chapter as a portable document. Each node is kept, stripped or refused by its
 * family's portability (ADR-0118 §5): a `binding` node — where something stands on this server's
 * map — leaves a requirement to bind it again; a `server-local` one, or one naming a node outside
 * the chapter, refuses the export. The variables the kept nodes use travel with them; the plan
 * features they need become requirements (runtime capabilities stay with publication review).
 */
export function exportChapter(
  source: ChapterSource,
  chapterId: string,
  familyOf: (type: string) => NodeFamily | undefined = registeredFamily,
): ChapterExport {
  const chapter = source.book.chapters.find((entry) => entry.id === chapterId);
  if (!chapter)
    return {
      ok: false,
      issues: [{ code: "export.chapter-missing", path: "chapterId", message: "Chapter not found." }],
    };
  const entries = source.book.pages.filter((page) => page.chapterId === chapterId);
  if (!entries.length)
    return {
      ok: false,
      issues: [{ code: "export.chapter-empty", path: "chapterId", message: "The chapter has no pages." }],
    };
  const state: ExportState = {
    issues: [],
    features: new Map(),
    bindings: [],
    variableKeys: new Set(),
    pages: [],
  };
  const { issues, features, bindings, variableKeys, pages } = state;

  for (const [index, entry] of entries.entries()) exportEntry(state, source, entry, index, familyOf);

  reportReferencesOutside(pages, issues);
  const variables = exportVariables(variableKeys, source.storyResources, issues);
  if (issues.length) return { ok: false, issues };
  const latched = new Set(source.advancedQuestKeys ?? []);
  const advancedQuests = pages.flatMap((page) =>
    page.nodes
      .filter((node) => node.nodeType === "quest" && latched.has(String(node.config.questKey)))
      .map((node) => node.id),
  );
  const document: PortableChapterDocument = {
    schemaVersion: 1,
    label: chapter.label,
    pages,
    variables,
    requirements: [...features.values(), ...bindings],
    advancedQuests,
  };
  if (new TextEncoder().encode(canonicalJson(document)).length > CHAPTER_DOCUMENT_MAX_BYTES)
    return {
      ok: false,
      issues: [
        {
          code: "export.too-large",
          path: "chapterId",
          message: "The chapter exceeds 1 MiB and is not exported: split it into smaller chapters.",
        },
      ],
    };
  return { ok: true, document };
}

/** The server a chapter lands in, as install needs it. */
export interface ChapterInstallTarget {
  /** The server's live Story resources by key; a variable identical to the chapter's is reused. */
  storyResources: ReadonlyMap<string, { kind: string; body: Record<string, unknown> }>;
  /** Every key the server's components have held, deleted ones included: a new variable takes none. */
  usedKeys?: ReadonlySet<string>;
  newId?: () => string;
}

export interface InstalledVariable extends PortableChapterVariable {
  /** Set on an objective's generated progress variable: the Quest and objective nodes it counts for. */
  generatedByObjective?: { questNodeId: string; objectiveNodeId: string };
}

export interface ChapterInstall {
  chapter: { id: string; label: string };
  pages: Array<{
    entry: { id: string; label: string; chapterId: string };
    body: FlowPageBody;
    /** Set on a page named after its Quest, so the Quest's title keeps naming it. */
    authoringMetadata?: { generatedName: true; questNodeId: string };
  }>;
  /** Variables to create; one the server already holds with the same key and body is reused instead. */
  variables: InstalledVariable[];
  /** Variable keys the install renamed because the server's own variable of that key differs. */
  renamedVariables: ReadonlyMap<string, string>;
  /** Public aliases left off copied variables because a variable on the server publishes them. */
  unpublishedAliases: string[];
  /** The copied Quests that open in the advanced editor: latched in the source, or advanced in shape. */
  advancedQuestKeys: string[];
}

/**
 * A portable chapter as a server's own: a new chapter with new page and node ids, references and
 * the quest, objective and reward keys re-derived from them, and the variables it uses — reused
 * when the server already holds the same one, renamed (`_2`) when the key is taken. A variable's
 * public alias travels only while no variable on the server publishes it: two variables publishing
 * one alias cannot compile. An objective's generated progress variable is the copy's own, keyed
 * from its new ids — never the original's, even in the server the chapter came from.
 */
export function installChapter(document: PortableChapterDocument, target: ChapterInstallTarget): ChapterInstall {
  const newId = target.newId ?? (() => crypto.randomUUID());
  const taken = new Set([...target.storyResources.keys(), ...(target.usedKeys ?? [])]);
  const aliases = new Set(
    [...target.storyResources.values()].flatMap((resource) =>
      typeof resource.body.publicAlias === "string" ? [resource.body.publicAlias] : [],
    ),
  );
  const generated = new Set(
    document.pages.flatMap((page) => page.nodes.flatMap((node) => generatedProgressKey(node) ?? [])),
  );
  const renamed = new Map<string, string>();
  const unpublishedAliases: string[] = [];
  const variables: InstalledVariable[] = [];
  for (const variable of document.variables) {
    if (generated.has(variable.key)) continue;
    const existing = target.storyResources.get(variable.key);
    if (existing?.kind === "variable" && canonicalJson(existing.body) === canonicalJson(variable.body)) continue;
    const key = taken.has(variable.key) ? freeVariableKey(variable.key, taken) : variable.key;
    taken.add(key);
    if (key !== variable.key) renamed.set(variable.key, key);
    variables.push({ ...variable, key, body: withFreeAlias(variable.body, aliases, unpublishedAliases) });
  }
  const chapter = { id: newId(), label: document.label };
  const remapped = remapFlowNodes(document.pages, newId, renamed);
  const progress = progressVariableCopies(document, remapped);
  variables.push(...progress.variables);
  for (const page of remapped)
    for (const node of page.nodes) node.config = remapVariableReferences(node, progress.renames);
  // `remapped` keeps the document's order, so each original node's copy sits at the same place.
  const copies = new Map(
    document.pages.flatMap((page, pageIndex) =>
      page.nodes.map((node, nodeIndex) => [node.id, remapped[pageIndex]?.nodes[nodeIndex]] as const),
    ),
  );
  const pages = document.pages.flatMap((page, index) => {
    const copy = remapped[index];
    if (!copy) return [];
    const pageId = newId();
    const quest = page.namedAfterQuest ? copies.get(page.namedAfterQuest) : undefined;
    return [
      {
        entry: { id: pageId, label: page.label, chapterId: chapter.id },
        body: {
          schemaVersion: 1 as const,
          pageId,
          nodes: copy.nodes,
          edges: copy.edges,
          viewport: { x: 0, y: 0, zoom: 1 },
        },
        ...(quest ? { authoringMetadata: { generatedName: true as const, questNodeId: quest.id } } : {}),
      },
    ];
  });
  const latched = document.advancedQuests.flatMap((id) => {
    const questKey = copies.get(id)?.config.questKey;
    return typeof questKey === "string" ? [questKey] : [];
  });
  const advanced = classifyFlowQuests(pages.map((page) => page.body))
    .filter((quest) => quest.status === "advanced")
    .map((quest) => quest.questKey);
  return {
    chapter,
    pages,
    variables,
    renamedVariables: renamed,
    unpublishedAliases,
    advancedQuestKeys: [...new Set([...latched, ...advanced])].sort(compareCodeUnits),
  };
}

/**
 * Fresh identities for a group of pages' nodes and edges, as one copy: references between them —
 * across pages too — follow the new ids through each node type's `referenceInputs`; quest, objective
 * and reward keys and public aliases are re-derived from the new ids; renamed variable keys are
 * rewritten wherever they appear. Provenance metadata is dropped. Shared by chapter install and the
 * Flow canvas's paste.
 */
export function remapFlowNodes(
  pages: readonly { nodes: readonly FlowPageNode[]; edges: readonly FlowPageEdge[] }[],
  newId: () => string,
  renamedVariables: ReadonlyMap<string, string> = new Map(),
): Array<{ nodes: FlowPageNode[]; edges: FlowPageEdge[] }> {
  const ids = new Map(pages.flatMap((page) => page.nodes.map((node) => [node.id, newId()] as const)));
  return pages.map((page) => ({
    nodes: page.nodes.map((original) => {
      const node = structuredClone(original);
      node.id = ids.get(original.id)!;
      delete node.authoringMetadata;
      node.config = remapVariableReferences(node, renamedVariables);
      for (const reference of flowPageNodeSpecFor(node)?.referenceInputs ?? []) {
        const value = node.config[reference.configKey];
        if (typeof value === "string" && !ids.has(value) && reference.local) delete node.config[reference.configKey];
        else if (typeof value === "string") node.config[reference.configKey] = ids.get(value) ?? value;
        else if (Array.isArray(value))
          node.config[reference.configKey] = value.map((id) => (typeof id === "string" ? (ids.get(id) ?? id) : id));
      }
      rederiveKeys(node);
      return node;
    }),
    edges: page.edges
      .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
      .map((edge) => ({ ...edge, id: newId(), source: ids.get(edge.source)!, target: ids.get(edge.target)! })),
  }));
}

function rederiveKeys(node: FlowPageNode): void {
  const compact = node.id.replaceAll("-", "");
  if (node.nodeType === "quest") {
    node.config.questKey = `quest:${node.id}`;
    node.config.publicAlias = `quest_${compact}`;
  }
  if (isQuestObjectiveNode(node.nodeType)) {
    node.config.key = `objective:${node.id}`;
    node.config.publicAlias = `objective_${compact}`;
  }
  if (node.nodeType.startsWith("action.quest-reward-")) node.config.key = `reward:${node.id}`;
}

/** The progress variable an objective writes, when it is the one generated for it (`generatedObjectiveVariable`). */
function generatedProgressKey(node: FlowPageNode): string | null {
  if (!isQuestObjectiveNode(node.nodeType) || typeof node.config.questRef !== "string") return null;
  const key = node.config.progressVariableKey ?? node.config.completionVariableKey;
  return typeof key === "string" && key === questProgressVariableKey(node.config.questRef, node.id) ? key : null;
}

/** Each copied objective's own progress variable, keyed from its new ids; `remapped` keeps the document's order. */
function progressVariableCopies(
  document: PortableChapterDocument,
  remapped: ReadonlyArray<{ nodes: readonly FlowPageNode[] }>,
): { renames: Map<string, string>; variables: InstalledVariable[] } {
  const byKey = new Map(document.variables.map((variable) => [variable.key, variable]));
  const renames = new Map<string, string>();
  const variables: InstalledVariable[] = [];
  document.pages.forEach((page, pageIndex) =>
    page.nodes.forEach((original, nodeIndex) => {
      const key = generatedProgressKey(original);
      const variable = key ? byKey.get(key) : undefined;
      if (!key || !variable || renames.has(key)) return;
      const copy = remapped[pageIndex]?.nodes[nodeIndex];
      if (!copy) return;
      const questNodeId = copy.config.questRef as string;
      const next = questProgressVariableKey(questNodeId, copy.id);
      renames.set(key, next);
      variables.push({
        key: next,
        label: variable.label,
        body: variable.body,
        generatedByObjective: { questNodeId, objectiveNodeId: copy.id },
      });
    }),
  );
  return { renames, variables };
}

/** A node as the author sees it: its label, else its type's, else the type itself. */
function nodeName(node: FlowPageNode): string {
  const label = node.config.label;
  return typeof label === "string" && label.trim() ? label.trim() : (flowPageNodeSpecFor(node)?.label ?? node.nodeType);
}

function referencedNodeIds(node: FlowPageNode): string[] {
  return (flowPageNodeSpecFor(node)?.referenceInputs ?? []).flatMap((reference) => {
    const value = node.config[reference.configKey];
    if (typeof value === "string") return [value];
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];
  });
}

/** Rewrite reference fields without replacing matching literal data. */
function remapVariableReferences(node: FlowPageNode, renamed: ReadonlyMap<string, string>): Record<string, unknown> {
  const rename = (value: unknown): unknown => (typeof value === "string" ? (renamed.get(value) ?? value) : value);
  const visit = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(visit);
    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      if (record.kind === "literal") return structuredClone(record);
      const copy = Object.fromEntries(Object.entries(record).map(([key, child]) => [key, visit(child)]));
      if (record.kind === "variable" || record.kind === "story-variable") copy.variableKey = rename(record.variableKey);
      return copy;
    }
    if (typeof value === "string") return renameStoryTextKeys(value, renamed);
    return value;
  };
  const config = visit(node.config) as Record<string, unknown>;
  if (flowPageNodeSpecFor(node)?.variableAccess === "mutation") {
    config.variableKey = rename(node.config.variableKey);
    config.value = structuredClone(node.config.value);
  }
  if (isQuestObjectiveNode(node.nodeType)) {
    for (const key of ["progressVariableKey", "completionVariableKey"]) {
      if (key in node.config) config[key] = rename(node.config[key]);
    }
  }
  return config;
}

function withFreeAlias(
  body: Record<string, unknown>,
  aliases: Set<string>,
  dropped: string[],
): Record<string, unknown> {
  const alias = body.publicAlias;
  if (typeof alias !== "string") return body;
  if (!aliases.has(alias)) {
    aliases.add(alias);
    return body;
  }
  dropped.push(alias);
  const unpublished = { ...body };
  delete unpublished.publicAlias;
  return unpublished;
}

/** `story:coins` → `story:coins_2` (then `_3`…), within a Story key's 96-character path. */
function freeVariableKey(key: string, taken: ReadonlySet<string>): string {
  const [namespace, path] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  for (let suffix = 2; ; suffix += 1) {
    const tail = `_${suffix}`;
    const candidate = `${namespace}:${path.slice(0, 96 - tail.length)}${tail}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * What a stripped `binding` node leaves behind: a requirement to bind it again on the installing
 * server's map, named by the node's own label (a placement's) and subject key, else its id.
 */
function bindingRequirement(node: FlowPageNode): ProductRequirement {
  const text = (value: unknown, fallback: string, max: number) =>
    (typeof value === "string" && value ? value : fallback).slice(0, max);
  return {
    kind: "binding",
    family: node.nodeType.slice(0, BINDING_LIMITS.family),
    subjectKey: text(node.config.subjectKey, node.id, BINDING_LIMITS.subjectKey),
    label: text(node.config.label, node.nodeType, BINDING_LIMITS.label),
  };
}
