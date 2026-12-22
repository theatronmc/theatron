import {
  compileConversationResources,
  compileGlobalFlowGraphs,
  compileQuestCompletionGraph,
  compileScopedFlowGraphs,
  type CompositionComponent,
  type ExtensionPageNodeSource,
  flowPageGraphPath,
  flowPageNodeDetails,
  flowPageNodePath,
  globalFlowPageNode,
  type GlobalFlowProgram,
  type ItemInteractionProgram,
  itemInteractionPrograms,
  RuntimeCompilationError,
  type ScopedFlowProgram,
  type ServerRuntimeContribution,
  validateItemInteractionProgram,
  validateScopedFlows,
} from "engine/modules/authoring";
import { pageNodeEntryIssue } from "engine/modules/extension/domain/page-node-entries.ts";
import {
  CONTENT_KIND,
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeConfig,
  type FlowPageBody,
  type PublishCaptureCandidate,
  type RuntimeResource,
  type StoryVariableBody,
} from "@apeyron-engineering/shared-types";
import {
  EXTENSION_GRAPH_RESOURCE_KIND,
  EXTENSION_GRAPH_RUNTIME_CAPABILITY,
  type ExtensionEntry,
  type ExtensionGraph,
  type ExtensionGraphPublicationLock,
  type LocalExtensionPin,
  validateExtensionGrammar,
} from "@apeyron-engineering/shared-types/extensions";
import type { ServerExtensionDesiredRepository } from "engine/modules/extension/database/repositories/server-extension-desired.repository.ts";
import { compileExtensionGraph } from "engine/modules/extension/domain/graph/compile-extension-graph.ts";
import { availabilityDiagnostic } from "engine/modules/extension/domain/extension-availability.ts";
import { compareCodeUnits } from "@apeyron-engineering/shared-types";

export type PublicationDiagnostics = NonNullable<ServerRuntimeContribution["diagnostics"]>;
export type SelectedEntries = Awaited<ReturnType<ServerExtensionDesiredRepository["selectedEntries"]>>;
type GeneratedPrograms = ReturnType<typeof compileConversationResources>["programs"];

const MAX_DIAGNOSTICS = 64;
const MAX_SUBSCRIPTIONS = 32;
const MAX_STANDARD_NODES = 2048;

export interface DiagnosticSink {
  diagnostics: PublicationDiagnostics;
  fail(path: string, message: string): void;
}

export function diagnosticSink(code: string): DiagnosticSink {
  const diagnostics: PublicationDiagnostics = [];
  return {
    diagnostics,
    fail: (path, message) => {
      if (diagnostics.length < MAX_DIAGNOSTICS) diagnostics.push({ code, path, message });
    },
  };
}

export function rejected(diagnostics: PublicationDiagnostics) {
  return { source: null, resources: [], diagnostics };
}

export interface FlowPrograms {
  scoped: ScopedFlowProgram[];
  global: GlobalFlowProgram[];
  items: ItemInteractionProgram[];
  generated: GeneratedPrograms;
}

function variableTypes(source: PublishCaptureCandidate, kind: string) {
  return new Map(
    source.composition.components
      .filter((component) => component.kind === kind)
      .map((component) => [component.key, component.body as unknown as Pick<StoryVariableBody, "type">]),
  );
}

function asCompilationError(error: unknown, code: string, path: string, fallback: string) {
  if (error instanceof RuntimeCompilationError) return error;
  return new RuntimeCompilationError([{ code, path, message: error instanceof Error ? error.message : fallback }]);
}

function compileScoped(source: PublishCaptureCandidate, programs: FlowPrograms) {
  try {
    validateScopedFlows(source);
    programs.scoped = compileScopedFlowGraphs(
      source,
      variableTypes(source, CONTENT_KIND.VARIABLE),
      variableTypes(source, CONTENT_KIND.EXTERNAL_VALUE),
    );
    programs.generated.push(
      ...programs.scoped.map((program) => ({ ...program, label: `Gameplay ${program.ownerLabel}` })),
    );
  } catch (error) {
    throw asCompilationError(error, "compile.scoped-program", "placements.flow", "Invalid scoped gameplay program");
  }
}

function compileGlobal(source: PublishCaptureCandidate, programs: FlowPrograms) {
  try {
    programs.global = compileGlobalFlowGraphs(
      source,
      variableTypes(source, CONTENT_KIND.VARIABLE),
      variableTypes(source, CONTENT_KIND.EXTERNAL_VALUE),
    );
    programs.generated.push(...programs.global);
    programs.generated.push(
      ...programs.global.flatMap((program) =>
        program.forwarder ? [{ ...program.forwarder, label: program.label }] : [],
      ),
    );
  } catch (error) {
    throw asCompilationError(error, "compile.global-program", "flowBook", "Invalid global gameplay program");
  }
}

function compileCompletionPlans(source: PublishCaptureCandidate, programs: FlowPrograms) {
  for (const plan of source.flowBook?.completionPlans ?? []) {
    try {
      const program = compileQuestCompletionGraph(
        plan,
        variableTypes(source, CONTENT_KIND.VARIABLE),
        variableTypes(source, CONTENT_KIND.EXTERNAL_VALUE),
      );
      programs.generated.push({ ...program, label: `Quest ${plan.questKey}` });
    } catch (error) {
      throw new RuntimeCompilationError([
        {
          code: "compile.quest-program",
          path: `quests.${plan.questKey}.completionPlan`,
          message: error instanceof Error ? error.message : "Invalid Quest completion program",
        },
      ]);
    }
  }
}

/** Throws a `RuntimeCompilationError` for a flow that does not compile. */
export function compileFlowPrograms(source: PublishCaptureCandidate | undefined): FlowPrograms {
  const programs: FlowPrograms = { scoped: [], global: [], items: [], generated: [] };
  if (!source?.publishable) return programs;
  programs.items = itemInteractionPrograms(source);
  programs.generated = compileConversationResources(source).programs;
  compileScoped(source, programs);
  compileGlobal(source, programs);
  compileCompletionPlans(source, programs);
  return programs;
}

export function publicationRows(authored: CompositionComponent[], { generated, items }: FlowPrograms) {
  return [
    ...authored.map((row) => ({ key: `direct:component/${row.key}`, label: row.label, body: row.body })),
    ...generated.map((row) => ({ key: row.key, label: row.label, body: { graph: row.graph } })),
    ...items.map((row) => ({ key: row.key, label: row.label, body: { graph: row.graph } })),
  ];
}
export type PublicationRow = ReturnType<typeof publicationRows>[number];

function detachedNodesOf(
  component: PublishCaptureCandidate["composition"]["components"][number],
  connected: Set<string>,
): ExtensionPageNodeSource[] {
  if (component.kind !== CONTENT_KIND.FLOW_PAGE) return [];
  const page = component.body as unknown as FlowPageBody;
  return page.nodes.flatMap((node) => {
    if (node.nodeType !== EXTENSION_ENTRY_NODE_TYPE) return [];
    const snapshot = extensionEntryNodeConfig(node.config);
    if (!snapshot) return [];
    const saved = { pageId: page.pageId, nodeId: node.id, label: component.label, node: snapshot };
    return connected.has(flowPageNodePath(saved)) ? [] : [saved];
  });
}

/** Extension nodes saved on a Flow Page that no compiled global program reaches. */
export function detachedPageNodes(
  source: PublishCaptureCandidate | undefined,
  global: GlobalFlowProgram[],
): ExtensionPageNodeSource[] {
  if (!source?.publishable) return [];
  const connected = new Set(
    global.flatMap((program) => [
      ...Object.values(program.pageNodes).map(flowPageNodePath),
      ...(program.forwarder ? [flowPageNodePath(program.forwarder.source)] : []),
    ]),
  );
  return source.composition.components.flatMap((component) => detachedNodesOf(component, connected));
}

export function checkSubscriptionLimits(
  { diagnostics, fail }: DiagnosticSink,
  subscriptionCount: number,
  forwarders: NonNullable<GlobalFlowProgram["forwarder"]>[],
) {
  if (subscriptionCount > MAX_SUBSCRIPTIONS)
    fail("graphs", "A publication can contain at most 32 graphs with active subscriptions, including Item programs.");
  for (const forwarder of forwarders.slice(Math.max(0, MAX_SUBSCRIPTIONS - subscriptionCount))) {
    diagnostics.push({
      code: "extension.trigger-limit",
      path: flowPageNodePath(forwarder.source),
      message: "A publication can have at most 32 subscribed graphs, including extension triggers.",
      details: flowPageNodeDetails(forwarder.source),
    });
  }
}

export function graphDefinitions(rows: PublicationRow[]) {
  return rows.map((row) => ({ row, graph: row.body.graph as ExtensionGraph }));
}
export type GraphDefinition = ReturnType<typeof graphDefinitions>[number];

export function checkGraphGrammar(sink: DiagnosticSink, rows: PublicationRow[]) {
  for (const row of rows)
    for (const error of validateExtensionGrammar(row.body.graph, "graph"))
      sink.fail(`${row.key}.${error.path}`, error.message);
}

export function checkGraphSize({ diagnostics, fail }: DiagnosticSink, definitions: GraphDefinition[]) {
  if (!diagnostics.length && definitions.reduce((sum, value) => sum + value.graph.nodes.length, 0) > MAX_STANDARD_NODES)
    fail("graphs", "A publication can contain at most 2048 standard graph nodes");
}

export function pageEntryIds(global: GlobalFlowProgram[], detached: ExtensionPageNodeSource[]) {
  const pageEntries = new Set(
    global.flatMap((program) => [
      ...Object.values(program.pageNodes).map((source) => source.node.entryId),
      ...(program.forwarder ? [program.forwarder.source.node.entryId] : []),
    ]),
  );
  for (const node of detached) pageEntries.add(node.node.entryId);
  return pageEntries;
}

export function graphEntryIds(definitions: GraphDefinition[]) {
  return new Set(definitions.flatMap((value) => value.graph.nodes.map((node) => node.entryId)));
}

export function globalProgramsByKey(global: GlobalFlowProgram[]) {
  const globalByKey = new Map(global.map((program) => [program.key, program]));
  for (const program of global) {
    if (program.forwarder)
      globalByKey.set(program.forwarder.key, {
        ...program,
        pageNodes: { trigger: program.forwarder.source },
      });
  }
  return globalByKey;
}
export type GlobalProgramsByKey = ReturnType<typeof globalProgramsByKey>;

export interface EntryAvailability {
  globalByKey: GlobalProgramsByKey;
  unavailable: Map<string, Parameters<typeof availabilityDiagnostic>[0]>;
  selectedById: Map<string, SelectedEntries["entries"][number]>;
}

export function entryAvailability(selected: SelectedEntries, global: GlobalFlowProgram[]): EntryAvailability {
  return {
    selectedById: new Map(selected.entries.map((row) => [row.entry.id, row])),
    unavailable: new Map(selected.unavailable.map((row) => [row.entryId, row.problem])),
    globalByKey: globalProgramsByKey(global),
  };
}

function nodeEntryDiagnostic(
  row: PublicationRow,
  node: GraphDefinition["graph"]["nodes"][number],
  { globalByKey, unavailable, selectedById }: EntryAvailability,
) {
  const program = globalByKey.get(row.key);
  const source = globalFlowPageNode(program?.pageNodes, node.id);
  const unavailableEntry = unavailable.get(node.entryId);
  if (unavailableEntry) {
    const path = source ? flowPageNodePath(source) : `${row.key}.nodes.${node.id}`;
    const diagnostic = availabilityDiagnostic(unavailableEntry, node.entryId, path);
    return source ? { ...diagnostic, details: { ...diagnostic.details, ...flowPageNodeDetails(source) } } : diagnostic;
  }
  if (source && program) {
    const trigger = program.forwarder
      ? { ...program.trigger, config: { ...program.forwarder.source.node } }
      : program.trigger;
    return pageNodeEntryIssue(source, selectedById.get(node.entryId), trigger);
  }
  return undefined;
}

export function checkGraphNodeAvailability(
  { diagnostics }: DiagnosticSink,
  definitions: GraphDefinition[],
  availability: EntryAvailability,
) {
  for (const value of definitions)
    for (const node of value.graph.nodes) {
      if (diagnostics.length >= MAX_DIAGNOSTICS) break;
      const diagnostic = nodeEntryDiagnostic(value.row, node, availability);
      if (diagnostic) diagnostics.push(diagnostic);
    }
}

export function checkDetachedAvailability(
  { diagnostics }: DiagnosticSink,
  detached: ExtensionPageNodeSource[],
  { unavailable, selectedById }: EntryAvailability,
) {
  for (const node of detached) {
    if (diagnostics.length >= MAX_DIAGNOSTICS) break;
    const id = node.node.entryId;
    const problem = unavailable.get(id);
    const diagnostic = problem
      ? availabilityDiagnostic(problem, id, flowPageNodePath(node))
      : pageNodeEntryIssue(node, selectedById.get(id));
    if (diagnostic)
      diagnostics.push({ ...diagnostic, details: { ...diagnostic.details, ...flowPageNodeDetails(node) } });
  }
}

interface TriggerScan {
  sink: DiagnosticSink;
  entries: Map<string, ExtensionEntry>;
  sourceByTriggerKey: Map<string, ExtensionPageNodeSource>;
  triggerCount: Map<string, number>;
}

function checkNodeTrigger(
  { sink, entries, sourceByTriggerKey, triggerCount }: TriggerScan,
  row: PublicationRow,
  node: GraphDefinition["graph"]["nodes"][number],
) {
  const entry = entries.get(node.entryId);
  if (!entry) return;
  const source = sourceByTriggerKey.get(row.key);
  if (row.key.startsWith("direct:component/") && node.entryId === "theatron:gameplay.forward-event") {
    sink.fail(`${row.key}.nodes.${node.id}`, "The event forwarder is reserved for Flow Page triggers.");
  }
  if (entry.family !== "event" || row.key.startsWith("module:") || row.key.startsWith("item:interaction/")) return;
  const count = (triggerCount.get(entry.id) ?? 0) + 1;
  triggerCount.set(entry.id, count);
  if (count <= entry.lifecycle.maxInstances) return;
  if (source)
    sink.diagnostics.push({
      code: "extension.trigger-limit",
      path: flowPageNodePath(source),
      message: "This event has reached its subscription limit.",
      details: flowPageNodeDetails(source),
    });
  else sink.fail(`${row.key}.nodes.${node.id}`, "This event has reached its subscription limit.");
}

export function checkTriggerLimits(
  sink: DiagnosticSink,
  definitions: GraphDefinition[],
  entries: Map<string, ExtensionEntry>,
  forwarders: NonNullable<GlobalFlowProgram["forwarder"]>[],
) {
  const scan: TriggerScan = {
    sink,
    entries,
    sourceByTriggerKey: new Map(forwarders.map((forwarder) => [forwarder.key, forwarder.source])),
    triggerCount: new Map<string, number>(),
  };
  for (const { row, graph } of definitions) for (const node of graph.nodes) checkNodeTrigger(scan, row, node);
}

export function compileDefinitions(definitions: GraphDefinition[], entries: Map<string, ExtensionEntry>) {
  return definitions.map((value) => ({
    ...value,
    result: compileExtensionGraph(value.graph, entries),
  }));
}
export type CompiledDefinition = ReturnType<typeof compileDefinitions>[number];

export function checkCompiledGraphs(
  { fail }: DiagnosticSink,
  compiled: CompiledDefinition[],
  items: ItemInteractionProgram[],
  entries: Map<string, ExtensionEntry>,
  globalByKey: GlobalProgramsByKey,
) {
  for (const value of compiled)
    for (const error of value.result.diagnostics)
      fail(flowPageGraphPath(value.row.key, error.path, globalByKey.get(value.row.key)?.pageNodes), error.message);
  const itemOwners = new Map(items.map((item) => [item.key, item]));
  for (const value of compiled) {
    const owner = itemOwners.get(value.row.key);
    if (owner && value.result.valid)
      for (const message of validateItemInteractionProgram(owner, value.result.compiled, entries))
        fail(value.row.key, message);
  }
}

export function resourceReferences(
  definitions: GraphDefinition[],
  entries: Map<string, ExtensionEntry>,
  globalByKey: GlobalProgramsByKey,
) {
  return definitions.flatMap((value) =>
    value.graph.nodes.map((node) => ({
      entry: entries.get(node.entryId)!,
      configuration: node.configuration,
      path: flowPageGraphPath(
        value.row.key,
        `nodes.${node.id}.configuration`,
        globalByKey.get(value.row.key)?.pageNodes,
      ),
    })),
  );
}

export function publicationLock(
  selected: SelectedEntries,
  runtimeEntryIds: Set<string>,
  identities: ExtensionGraphPublicationLock["resources"],
): ExtensionGraphPublicationLock {
  // The server's own ABI; one the standard does not name fails the wire check.
  const lock: ExtensionGraphPublicationLock = {
    protocol: 1,
    runtimeAbi: selected.runtimeAbi as ExtensionGraphPublicationLock["runtimeAbi"],
    dependencyLock: selected.dependencyLock,
    resources: identities,
  };
  const locals = new Map<string, LocalExtensionPin>();
  for (const row of selected.entries)
    if (row.origin === "local" && runtimeEntryIds.has(row.entry.id))
      locals.set(row.extensionId, {
        origin: "local",
        id: row.extensionId,
        version: row.version,
        manifestSha256: row.manifestSha256,
        artifactSha256: row.artifactSha256,
      });
  if (locals.size) lock.localExtensions = [...locals.keys()].sort(compareCodeUnits).map((id) => locals.get(id)!);
  return lock;
}

export function compiledGraphResources(compiled: CompiledDefinition[]): RuntimeResource[] {
  return compiled
    .filter((value) => value.result.valid)
    .map((value) => ({
      key: value.row.key,
      kind: EXTENSION_GRAPH_RESOURCE_KIND,
      schemaVersion: 1,
      body: { protocol: 1, graphSha256: value.result.graphSha256, compiled: value.result.compiled },
      requiredCapabilities: [EXTENSION_GRAPH_RUNTIME_CAPABILITY],
      labels: { it: value.row.label },
    }));
}

export function flowBookResources(global: GlobalFlowProgram[]): RuntimeResource[] {
  if (!global.length) return [];
  return [
    {
      key: "direct:component/server:flow-book",
      kind: "theatron:flow.book",
      schemaVersion: 3,
      body: {
        triggers: global.map((program) => ({
          ...program.trigger,
          ownerKey: program.ownerKey,
          ownerLabel: program.ownerLabel,
          program: { key: program.key, root: program.root },
          rewards: program.rewards,
          writes: program.writes,
          durableNodes: program.durableNodes,
        })),
      },
      requiredCapabilities: ["flow", "flow:gameplay-events", EXTENSION_GRAPH_RUNTIME_CAPABILITY],
      labels: { it: "Flow Book" },
    },
  ];
}

export function scopedFlowResources(scoped: ScopedFlowProgram[]): RuntimeResource[] {
  const owners = new Map<string, ScopedFlowProgram[]>();
  for (const program of scoped) {
    const key = `flow:${program.scope}/${program.ownerKey}`;
    owners.set(key, [...(owners.get(key) ?? []), program]);
  }
  return [...owners].flatMap(([key, programs]) => {
    const [owner] = programs;
    if (!owner) return [];
    return [
      {
        key,
        kind: "theatron:flow.scoped",
        schemaVersion: 3,
        body: {
          scope: owner.scope,
          ownerKey: owner.ownerKey,
          ownerLabel: owner.ownerLabel,
          triggers: programs.map((program) => ({
            ...program.trigger,
            program: { key: program.key, root: program.root },
            rewards: program.rewards,
          })),
        },
        requiredCapabilities: [
          "flow",
          EXTENSION_GRAPH_RUNTIME_CAPABILITY,
          ...programs.flatMap((program) => program.requiredCapabilities),
        ],
        labels: { it: owner.ownerLabel },
      },
    ];
  });
}
