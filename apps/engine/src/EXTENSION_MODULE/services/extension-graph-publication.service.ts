import {
  flowPageGraphPath,
  flowPageNodeDetails,
  flowPageNodePath,
  globalFlowPageNode,
  type ExtensionPageNodeSource,
} from "../../AUTHORING_MODULE/ports/flow-page-paths.port.ts";
import { pageNodeEntryIssue } from "../domain/page-node-entries.ts";
import {
  compileGlobalFlowGraphs,
  type GlobalFlowProgram,
} from "../../AUTHORING_MODULE/services/runtime-compilation/global-flow-graphs.ts";
import {
  itemInteractionPrograms,
  validateItemInteractionProgram,
  type ItemInteractionProgram,
} from "../../AUTHORING_MODULE/services/runtime-compilation/item-interaction-programs.ts";
import { validateScopedFlows } from "../../AUTHORING_MODULE/services/runtime-compilation/scoped-flow-validation.ts";
import {
  compileScopedFlowGraphs,
  type ScopedFlowProgram,
} from "../../AUTHORING_MODULE/services/runtime-compilation/scoped-flow-graphs.ts";
import { compileQuestCompletionGraph } from "../../AUTHORING_MODULE/services/runtime-compilation/quest-completion-graphs.ts";
import { compileConversationResources } from "../../AUTHORING_MODULE/services/runtime-compilation/conversations.ts";
import { RuntimeCompilationError } from "../../AUTHORING_MODULE/services/runtime-kind-compiler.registry.ts";
import {
  ConflictException,
  NotFoundException,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import {
  CONTENT_KIND,
  EXTENSION_ENTRY_NODE_TYPE,
  extensionEntryNodeConfig,
  type FlowPageBody,
  type StoryVariableBody,
  type RuntimeResource,
  type PublishCaptureCandidate,
  type RuntimeSnapshotManifest,
  type AuthoringResourceDiagnostic,
} from "@apeyron-engineering/shared-types";
import {
  extensionDigest,
  validateExtensionPublicationWire,
  validateExtensionGrammar,
  type ExtensionEntry,
  type ExtensionGraph,
  type ExtensionGraphPublicationLock,
  type LocalExtensionPin,
  type PublishedExtensionGraph,
  EXTENSION_GRAPH_RUNTIME_CAPABILITY,
  EXTENSION_GRAPH_RESOURCE_KIND,
  EXTENSION_LOCK_RESOURCE_KIND,
} from "@apeyron-engineering/shared-types/extensions";
import { GraphPublicationRepository } from "../../AUTHORING_MODULE/database/repositories/graph-publication.repository.ts";
import {
  ServerRuntimeContributorRegistry,
  type ServerRuntimeContribution,
  type ServerRuntimeRebind,
  type ServerRuntimeRebindOptions,
} from "../../AUTHORING_MODULE/services/server-runtime-contributor.registry.ts";
import { ServerExtensionDesiredRepository } from "../database/repositories/server-extension-desired.repository.ts";
import { ExtensionReleaseRepository } from "../database/repositories/extension-release.repository.ts";
import { compileExtensionGraph } from "../domain/graph/compile-extension-graph.ts";
import { availabilityDiagnostic } from "../domain/extension-availability.ts";
import { ExtensionResourceValidationService } from "./extension-resource-validation.service.ts";

@Injectable()
export class ExtensionGraphPublicationService implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ServerRuntimeContributorRegistry,
    private readonly graphs: GraphPublicationRepository,
    private readonly desired: ServerExtensionDesiredRepository,
    private readonly references: ExtensionResourceValidationService,
    private readonly releases: ExtensionReleaseRepository,
    private readonly data: DataSource,
  ) {}
  onModuleInit() {
    this.unregister = this.registry.register({
      id: "theatron:extension-graphs",
      capture: (serverId, manager, source) => this.capture(serverId, manager, source),
      rebind: (serverId, manifest, options) => this.rebind(serverId, manifest, options),
    });
  }
  onModuleDestroy() {
    this.unregister?.();
  }

  capture(
    serverId: string,
    manager?: EntityManager,
    source?: PublishCaptureCandidate,
  ): Promise<ServerRuntimeContribution | null> {
    return this.graphs.capture(
      serverId,
      async (authored, transaction) => {
        let scoped: ScopedFlowProgram[] = [];
        let global: GlobalFlowProgram[] = [];
        let items: ItemInteractionProgram[] = [];
        let generated: ReturnType<typeof compileConversationResources>["programs"] = [];
        try {
          if (source?.publishable) {
            items = itemInteractionPrograms(source);
            generated = compileConversationResources(source).programs;
            const types = (kind: string) =>
              new Map(
                source.composition.components
                  .filter((component) => component.kind === kind)
                  .map((component) => [component.key, component.body as unknown as Pick<StoryVariableBody, "type">]),
              );
            try {
              validateScopedFlows(source);
              scoped = compileScopedFlowGraphs(
                source,
                types(CONTENT_KIND.VARIABLE),
                types(CONTENT_KIND.EXTERNAL_VALUE),
              );
              generated.push(...scoped.map((program) => ({ ...program, label: `Gameplay ${program.ownerLabel}` })));
            } catch (error) {
              if (error instanceof RuntimeCompilationError) throw error;
              throw new RuntimeCompilationError([
                {
                  code: "compile.scoped-program",
                  path: "placements.flow",
                  message: error instanceof Error ? error.message : "Invalid scoped gameplay program",
                },
              ]);
            }
            try {
              global = compileGlobalFlowGraphs(
                source,
                types(CONTENT_KIND.VARIABLE),
                types(CONTENT_KIND.EXTERNAL_VALUE),
              );
              generated.push(...global);
              generated.push(
                ...global.flatMap((program) =>
                  program.forwarder ? [{ ...program.forwarder, label: program.label }] : [],
                ),
              );
            } catch (error) {
              if (error instanceof RuntimeCompilationError) throw error;
              throw new RuntimeCompilationError([
                {
                  code: "compile.global-program",
                  path: "flowBook",
                  message: error instanceof Error ? error.message : "Invalid global gameplay program",
                },
              ]);
            }
            for (const plan of source.flowBook?.completionPlans ?? []) {
              try {
                const program = compileQuestCompletionGraph(
                  plan,
                  types(CONTENT_KIND.VARIABLE),
                  types(CONTENT_KIND.EXTERNAL_VALUE),
                );
                generated.push({ ...program, label: `Quest ${plan.questKey}` });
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
        } catch (error) {
          if (!(error instanceof RuntimeCompilationError)) throw error;
          return { source: null, resources: [], diagnostics: error.diagnostics };
        }
        const rows = [
          ...authored.map((row) => ({ key: `direct:component/${row.key}`, label: row.label, body: row.body })),
          ...generated.map((row) => ({ key: row.key, label: row.label, body: { graph: row.graph } })),
          ...items.map((row) => ({ key: row.key, label: row.label, body: { graph: row.graph } })),
        ];
        const connected = new Set(
          global.flatMap((program) => [
            ...Object.values(program.pageNodes).map(flowPageNodePath),
            ...(program.forwarder ? [flowPageNodePath(program.forwarder.source)] : []),
          ]),
        );
        const detached: ExtensionPageNodeSource[] = [];
        if (source?.publishable)
          for (const component of source.composition.components) {
            if (component.kind !== CONTENT_KIND.FLOW_PAGE) continue;
            const page = component.body as unknown as FlowPageBody;
            for (const node of page.nodes) {
              if (node.nodeType !== EXTENSION_ENTRY_NODE_TYPE) continue;
              const snapshot = extensionEntryNodeConfig(node.config);
              if (!snapshot) continue;
              const saved = { pageId: page.pageId, nodeId: node.id, label: component.label, node: snapshot };
              if (!connected.has(flowPageNodePath(saved))) detached.push(saved);
            }
          }
        if (!rows.length && !detached.length) return null;
        const diagnostics: NonNullable<ServerRuntimeContribution["diagnostics"]> = [];
        const fail = (path: string, message: string) => {
          if (diagnostics.length < 64) diagnostics.push({ code: "extension.graph-publication", path, message });
        };
        const forwarders = global.flatMap((program) => (program.forwarder ? [program.forwarder] : []));
        const subscriptionCount = authored.length + items.length;
        if (subscriptionCount > 32)
          fail(
            "graphs",
            "A publication can contain at most 32 graphs with active subscriptions, including Item programs.",
          );
        for (const forwarder of forwarders.slice(Math.max(0, 32 - subscriptionCount))) {
          diagnostics.push({
            code: "extension.trigger-limit",
            path: flowPageNodePath(forwarder.source),
            message: "A publication can have at most 32 subscribed graphs, including extension triggers.",
            details: flowPageNodeDetails(forwarder.source),
          });
        }
        if (diagnostics.length) return { source: null, resources: [], diagnostics };
        for (const row of rows)
          for (const error of validateExtensionGrammar(row.body.graph, "graph"))
            fail(`${row.key}.${error.path}`, error.message);
        const definitions = rows.map((row) => ({ row, graph: row.body.graph as ExtensionGraph }));
        if (!diagnostics.length && definitions.reduce((sum, value) => sum + value.graph.nodes.length, 0) > 2048)
          fail("graphs", "A publication can contain at most 2048 standard graph nodes");
        if (diagnostics.length) return { source: null, resources: [], diagnostics };
        const runtimeEntryIds = new Set(definitions.flatMap((value) => value.graph.nodes.map((node) => node.entryId)));
        let selected: Awaited<ReturnType<ServerExtensionDesiredRepository["selectedEntries"]>>;
        const pageEntries = new Set(
          global.flatMap((program) => [
            ...Object.values(program.pageNodes).map((source) => source.node.entryId),
            ...(program.forwarder ? [program.forwarder.source.node.entryId] : []),
          ]),
        );
        for (const node of detached) pageEntries.add(node.node.entryId);
        const ids = [...new Set([...runtimeEntryIds, ...pageEntries])];
        try {
          selected = await this.desired.selectedEntries(serverId, undefined, ids, transaction, pageEntries);
        } catch (error) {
          if (!(error instanceof ConflictException) && !(error instanceof NotFoundException)) throw error;
          fail("extensions", "The extensions the graph needs are not available for this server.");
          return { source: null, resources: [], diagnostics };
        }
        const selectedById = new Map(selected.entries.map((row) => [row.entry.id, row]));
        const unavailable = new Map(selected.unavailable.map((row) => [row.entryId, row.problem]));
        const globalByKey = new Map(global.map((program) => [program.key, program]));
        for (const program of global) {
          if (program.forwarder)
            globalByKey.set(program.forwarder.key, {
              ...program,
              pageNodes: { trigger: program.forwarder.source },
            });
        }
        for (const value of definitions)
          for (const node of value.graph.nodes) {
            if (diagnostics.length >= 64) break;
            const program = globalByKey.get(value.row.key);
            const source = globalFlowPageNode(program?.pageNodes, node.id);
            const unavailableEntry = unavailable.get(node.entryId);
            if (unavailableEntry) {
              const path = source ? flowPageNodePath(source) : `${value.row.key}.nodes.${node.id}`;
              const diagnostic = availabilityDiagnostic(unavailableEntry, node.entryId, path);
              diagnostics.push(
                source
                  ? { ...diagnostic, details: { ...diagnostic.details, ...flowPageNodeDetails(source) } }
                  : diagnostic,
              );
            } else if (source && program) {
              const trigger = program.forwarder
                ? { ...program.trigger, config: { ...program.forwarder.source.node } }
                : program.trigger;
              const diagnostic = pageNodeEntryIssue(source, selectedById.get(node.entryId), trigger);
              if (diagnostic) diagnostics.push(diagnostic);
            }
          }
        for (const node of detached) {
          if (diagnostics.length >= 64) break;
          const id = node.node.entryId;
          const problem = unavailable.get(id);
          const diagnostic = problem
            ? availabilityDiagnostic(problem, id, flowPageNodePath(node))
            : pageNodeEntryIssue(node, selectedById.get(id));
          if (diagnostic)
            diagnostics.push({ ...diagnostic, details: { ...diagnostic.details, ...flowPageNodeDetails(node) } });
        }
        if (diagnostics.length) return { source: null, resources: [], diagnostics };
        if (!rows.length) return null;
        const entries = new Map(selected.entries.map((row) => [row.entry.id, row.entry]));
        const sourceByTriggerKey = new Map(forwarders.map((forwarder) => [forwarder.key, forwarder.source]));
        const triggerCount = new Map<string, number>();
        for (const { row, graph } of definitions)
          for (const node of graph.nodes) {
            const entry = entries.get(node.entryId);
            if (!entry) continue;
            const source = sourceByTriggerKey.get(row.key);
            if (row.key.startsWith("direct:component/") && node.entryId === "theatron:gameplay.forward-event") {
              fail(`${row.key}.nodes.${node.id}`, "The event forwarder is reserved for Flow Page triggers.");
            }
            if (entry.family !== "event" || row.key.startsWith("module:") || row.key.startsWith("item:interaction/"))
              continue;
            const count = (triggerCount.get(entry.id) ?? 0) + 1;
            triggerCount.set(entry.id, count);
            if (count > entry.lifecycle.maxInstances) {
              if (source)
                diagnostics.push({
                  code: "extension.trigger-limit",
                  path: flowPageNodePath(source),
                  message: "This event has reached its subscription limit.",
                  details: flowPageNodeDetails(source),
                });
              else fail(`${row.key}.nodes.${node.id}`, "This event has reached its subscription limit.");
            }
          }
        if (diagnostics.length) return { source: null, resources: [], diagnostics };
        const compiled = definitions.map((value) => ({
          ...value,
          result: compileExtensionGraph(value.graph, entries),
        }));
        for (const value of compiled)
          for (const error of value.result.diagnostics)
            fail(
              flowPageGraphPath(value.row.key, error.path, globalByKey.get(value.row.key)?.pageNodes),
              error.message,
            );
        const itemOwners = new Map(items.map((item) => [item.key, item]));
        for (const value of compiled) {
          const owner = itemOwners.get(value.row.key);
          if (owner && value.result.valid)
            for (const message of validateItemInteractionProgram(owner, value.result.compiled, entries))
              fail(value.row.key, message);
        }
        if (diagnostics.length) return { source: null, resources: [], diagnostics };
        const frozen = await this.references.freeze(
          serverId,
          definitions.flatMap((value) =>
            value.graph.nodes.map((node) => ({
              entry: entries.get(node.entryId)!,
              configuration: node.configuration,
              path: flowPageGraphPath(
                value.row.key,
                `nodes.${node.id}.configuration`,
                globalByKey.get(value.row.key)?.pageNodes,
              ),
            })),
          ),
          transaction,
        );
        for (const error of frozen.diagnostics) fail(error.path, error.message);
        if (diagnostics.length) return { source: null, resources: [], diagnostics };
        // The server's own ABI; one the standard does not name fails the wire check.
        const lock: ExtensionGraphPublicationLock = {
          protocol: 1,
          runtimeAbi: selected.runtimeAbi as ExtensionGraphPublicationLock["runtimeAbi"],
          dependencyLock: selected.dependencyLock,
          resources: frozen.identities,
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
        if (locals.size) lock.localExtensions = [...locals.keys()].sort().map((id) => locals.get(id)!);
        const sealed = pinToLock(
          lock,
          {
            key: "server:extension-lock",
            kind: EXTENSION_LOCK_RESOURCE_KIND,
            schemaVersion: 1,
            requiredCapabilities: [EXTENSION_GRAPH_RUNTIME_CAPABILITY],
            labels: { it: "Game rule extensions" },
          },
          compiled
            .filter((value) => value.result.valid)
            .map((value) => ({
              key: value.row.key,
              kind: EXTENSION_GRAPH_RESOURCE_KIND,
              schemaVersion: 1,
              body: { protocol: 1, graphSha256: value.result.graphSha256, compiled: value.result.compiled },
              requiredCapabilities: [EXTENSION_GRAPH_RUNTIME_CAPABILITY],
              labels: { it: value.row.label },
            })),
        );
        for (const error of sealed.diagnostics) fail(error.path, error.message);
        if (diagnostics.length) return { source: null, resources: [], diagnostics };
        const resources = sealed.resources;
        if (global.length)
          resources.push({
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
          });
        const owners = new Map<string, ScopedFlowProgram[]>();
        for (const program of scoped) {
          const key = `flow:${program.scope}/${program.ownerKey}`;
          owners.set(key, [...(owners.get(key) ?? []), program]);
        }
        for (const [key, programs] of owners) {
          const owner = programs[0]!;
          resources.push({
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
          });
        }
        return { source: contributionSource(sealed.lockSha256, resources), resources };
      },
      manager,
    );
  }

  /**
   * A published manifest's lock and graphs, bound to the server's current extension lock (owner Q26): the content
   * stays what the operator approved, only the pins follow. A compiled graph is a pure function of its graph and the
   * entries it uses, so when every used entry is still installed with the same revision and the same digest, the
   * programs are exactly what compiling them again would give, and so are their configuration and Item checks; only
   * the lock and the graphs' `lockSha256` change. An entry that vanished or changed needs the draft, hence a publish.
   * `null` when the manifest carries no lock or already pins the server's lock. With `expectedLock`, the desired row is
   * read with a share lock first: another installation is `superseded`, and one replaced after this SERIALIZABLE
   * transaction's snapshot fails it (40001) instead of being read stale.
   */
  rebind(
    serverId: string,
    manifest: RuntimeSnapshotManifest,
    { manager, expectedLock }: ServerRuntimeRebindOptions,
  ): Promise<ServerRuntimeRebind | null> {
    const lockResource = manifest.resources.find((resource) => resource.kind === EXTENSION_LOCK_RESOURCE_KIND);
    if (!lockResource) return Promise.resolve(null);
    const read = async (transaction: EntityManager): Promise<ServerRuntimeRebind | null> => {
      if (expectedLock) {
        const current = await this.desired.lockRef(serverId, transaction);
        if (current?.generation !== expectedLock.generation || current.lockDigest !== expectedLock.lockDigest)
          return { status: "superseded" };
      }
      const published = lockResource.body as unknown as ExtensionGraphPublicationLock;
      const graphs = manifest.resources.filter((resource) => resource.kind === EXTENSION_GRAPH_RESOURCE_KIND);
      const diagnostics: AuthoringResourceDiagnostic[] = [];
      const fail = (path: string, message: string) => {
        if (diagnostics.length < 64) diagnostics.push({ code: "extension.live-rebind", path, message });
      };
      let selection: Awaited<ReturnType<ServerExtensionDesiredRepository["selectedEntries"]>>;
      try {
        selection = await this.desired.selectedEntries(serverId, undefined, [], transaction);
      } catch (error) {
        if (!(error instanceof ConflictException) && !(error instanceof NotFoundException)) throw error;
        fail(
          "extensions",
          "The server's extension installation is for another Minecraft version than the one it runs.",
        );
        return { status: "failed", diagnostics };
      }
      const localEntries = published.localExtensions
        ? await this.desired.activeLocalEntries(serverId, transaction)
        : undefined;
      const currentLocal = new Map(Array.from(localEntries?.values() ?? [], ({ pin }) => [pin.id, pin] as const));
      for (const pin of published.localExtensions ?? []) {
        const actual = currentLocal.get(pin.id);
        if (actual === undefined)
          fail("extensions", `Local extension ${pin.id} is no longer active. Publish again once it is available.`);
        else if (extensionDigest(actual) !== extensionDigest(pin))
          fail(
            "extensions",
            `Local extension ${pin.id} changed since publication. Publish again to use the new build.`,
          );
      }
      if (diagnostics.length) return { status: "failed", diagnostics };
      if (
        extensionDigest(selection.dependencyLock) === extensionDigest(published.dependencyLock) &&
        selection.runtimeAbi === published.runtimeAbi
      )
        return null;
      if (selection.dependencyLock.target !== published.dependencyLock.target) {
        fail(
          "extensions",
          `The server now runs ${selection.dependencyLock.target}; the publication was built for ${published.dependencyLock.target}.`,
        );
        return { status: "failed", diagnostics };
      }
      const ids = [
        ...new Set(
          graphs.flatMap((graph) =>
            (graph.body as unknown as PublishedExtensionGraph).compiled.nodes.map((node) => node.entryId),
          ),
        ),
      ];
      const pins = new Map(selection.dependencyLock.releases.map((pin) => [pin.releaseId, pin]));
      const entries = new Map<string, { entry: ExtensionEntry; extension: string } | null>();
      for (const row of await this.releases.entriesInSelection(transaction, [...pins.keys()], ids)) {
        const pin = pins.get(row.releaseId)!;
        // Two installed releases defining one entry: no single program could bind it.
        for (const entry of row.entries)
          entries.set(
            entry.id,
            entries.has(entry.id) ? null : { entry, extension: `${pin.extensionId} ${pin.version}` },
          );
      }
      const publishedLocalIds = new Set(published.localExtensions?.map((pin) => pin.id));
      for (const [id, found] of localEntries ?? []) {
        if (!ids.includes(id) || !publishedLocalIds.has(found.pin.id)) continue;
        // A first-party takeover of an entry would change its implementation without an explicit publish.
        entries.set(id, entries.has(id) ? null : found);
      }
      for (const graph of graphs)
        for (const node of (graph.body as unknown as PublishedExtensionGraph).compiled.nodes) {
          const path = `${graph.key}.nodes.${node.id}`;
          const found = entries.get(node.entryId);
          if (found === undefined) fail(path, `${node.entryId} is not in the server's installed extensions any more.`);
          else if (found === null) fail(path, `${node.entryId} is defined by more than one installed extension.`);
          else if (found.entry.revision !== node.revision)
            fail(
              path,
              `${node.entryId} changed in ${found.extension} (revision ${node.revision} to ${found.entry.revision}).`,
            );
          else if (extensionDigest(found.entry) !== node.entrySha256)
            fail(path, `${node.entryId} changed its definition in ${found.extension}.`);
        }
      if (diagnostics.length) return { status: "failed", diagnostics };
      const sealed = pinToLock(
        {
          protocol: 1,
          runtimeAbi: selection.runtimeAbi as ExtensionGraphPublicationLock["runtimeAbi"],
          dependencyLock: selection.dependencyLock,
          resources: published.resources,
          ...(published.localExtensions ? { localExtensions: published.localExtensions } : {}),
        },
        lockResource,
        graphs,
      );
      for (const error of sealed.diagnostics) fail(error.path, error.message);
      return diagnostics.length
        ? { status: "failed", diagnostics }
        : {
            status: "rebound",
            resources: sealed.resources,
            source: contributionSource(sealed.lockSha256, sealed.resources),
          };
    };
    return manager ? read(manager) : this.data.transaction(read);
  }
}

/**
 * The lock resource and its graphs, each pinned to `lock` by its digest, with the wire check every published lock and
 * graph passes: shared by a publication's capture and a live publication's re-bind, so both seal alike.
 */
function pinToLock(
  lock: ExtensionGraphPublicationLock,
  lockResource: Omit<RuntimeResource, "body">,
  graphs: RuntimeResource[],
) {
  const lockSha256 = extensionDigest(lock);
  const resources: RuntimeResource[] = [
    { ...lockResource, body: { ...lock, lockSha256 } },
    ...graphs.map((graph) => ({ ...graph, body: { ...graph.body, lockSha256 } })),
  ];
  const diagnostics = resources.flatMap((resource) => {
    const wire = validateExtensionPublicationWire(
      resource.body,
      resource.kind === EXTENSION_LOCK_RESOURCE_KIND ? "publicationLock" : "publishedGraph",
    );
    return wire.valid
      ? []
      : wire.diagnostics.map((error) => ({ path: `${resource.key}.${error.path}`, message: error.message }));
  });
  return { lockSha256, resources, diagnostics };
}

/** What the contribution adds to a publication's source hash: its lock and each graph's hash, by key. */
function contributionSource(lockSha256: string, resources: RuntimeResource[]) {
  return {
    lockSha256,
    graphs: resources
      .filter((resource) => resource.kind === EXTENSION_GRAPH_RESOURCE_KIND)
      .map((resource) => ({ key: resource.key, hash: resource.body.graphSha256 }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)),
  };
}
