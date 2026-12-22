import type { ProductRequirement } from "../product-requirement";
import { flowPageNodeSpecFor, type FlowPageBody, type FlowPageEdge, type FlowPageNode } from "../flow";
import { isQuestObjectiveNode, questProgressVariableKey } from "../quest-objectives";
import { classifyFlowQuests } from "../quest-flow-compatibility";
import { required } from "../required";
import { canonicalJson } from "../runtime-snapshot";
import { renameStoryTextKeys } from "../story-text";
import { compareCodeUnits } from "../code-unit-order";

export interface PortableChapterDocument {
  schemaVersion: 1;
  label: string;
  pages: PortableChapterPage[];
  variables: PortableChapterVariable[];
  requirements: ProductRequirement[];
  advancedQuests: string[];
}

export interface PortableChapterPage {
  label: string;
  nodes: FlowPageNode[];
  edges: FlowPageEdge[];
  namedAfterQuest?: string;
}

export interface PortableChapterVariable {
  key: string;
  label: string;
  body: Record<string, unknown>;
}

export interface ChapterInstallTarget {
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
    authoringMetadata?: { generatedName: true; questNodeId: string };
  }>;
  variables: InstalledVariable[];
  renamedVariables: ReadonlyMap<string, string>;
  unpublishedAliases: string[];
  advancedQuestKeys: string[];
}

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

export function remapFlowNodes(
  pages: readonly { nodes: readonly FlowPageNode[]; edges: readonly FlowPageEdge[] }[],
  newId: () => string,
  renamedVariables: ReadonlyMap<string, string> = new Map(),
): Array<{ nodes: FlowPageNode[]; edges: FlowPageEdge[] }> {
  const ids = new Map(pages.flatMap((page) => page.nodes.map((node) => [node.id, newId()] as const)));
  return pages.map((page) => ({
    nodes: page.nodes.map((original) => {
      const node = structuredClone(original);
      node.id = required(ids.get(original.id), `new id of node ${original.id}`);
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
    edges: page.edges.flatMap((edge) => {
      const source = ids.get(edge.source);
      const target = ids.get(edge.target);
      return source !== undefined && target !== undefined ? [{ ...edge, id: newId(), source, target }] : [];
    }),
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

function generatedProgressKey(node: FlowPageNode): string | null {
  if (!isQuestObjectiveNode(node.nodeType) || typeof node.config.questRef !== "string") return null;
  const key = node.config.progressVariableKey ?? node.config.completionVariableKey;
  return typeof key === "string" && key === questProgressVariableKey(node.config.questRef, node.id) ? key : null;
}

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
