import {
  GraphPublications,
  RuntimeCompilationError,
  type ServerRuntimeContribution,
  ServerRuntimeContributorRegistry,
  type ServerRuntimeRebind,
  type ServerRuntimeRebindOptions,
} from "engine/modules/authoring";
import {
  ConflictException,
  NotFoundException,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type {
  AuthoringResourceDiagnostic,
  PublishCaptureCandidate,
  RuntimeResource,
  RuntimeSnapshotManifest,
} from "@apeyron-engineering/shared-types";
import {
  extensionDigest,
  type ExtensionGraphPublicationLock,
  EXTENSION_GRAPH_RUNTIME_CAPABILITY,
  EXTENSION_GRAPH_RESOURCE_KIND,
  EXTENSION_LOCK_RESOURCE_KIND,
} from "@apeyron-engineering/shared-types/extensions";
import { ServerExtensionDesiredRepository } from "engine/modules/extension/database/repositories/server-extension-desired.repository.ts";
import { ExtensionReleaseRepository } from "engine/modules/extension/database/repositories/extension-release.repository.ts";
import { Transactions } from "engine/shared/transactions.ts";
import { ExtensionResourceValidationService } from "./extension-resource-validation.service.ts";
import {
  checkCompiledGraphs,
  checkDetachedAvailability,
  checkGraphGrammar,
  checkGraphNodeAvailability,
  checkGraphSize,
  checkSubscriptionLimits,
  checkTriggerLimits,
  compileDefinitions,
  compiledGraphResources,
  compileFlowPrograms,
  detachedPageNodes,
  diagnosticSink,
  entryAvailability,
  flowBookResources,
  graphDefinitions,
  graphEntryIds,
  pageEntryIds,
  publicationLock,
  publicationRows,
  rejected,
  resourceReferences,
  scopedFlowResources,
} from "./extension-graph-capture.ts";
import { checkLocalPins, checkPublishedNodes, graphEntryIdsOf, installedEntries } from "./extension-graph-rebind.ts";
import { contributionSource, pinToLock } from "./extension-graph-seal.ts";

const MAX_DIAGNOSTICS = 64;

@Injectable()
export class ExtensionGraphPublicationService implements OnModuleInit, OnModuleDestroy {
  private unregister?: () => void;
  constructor(
    private readonly registry: ServerRuntimeContributorRegistry,
    private readonly graphs: GraphPublications,
    private readonly desired: ServerExtensionDesiredRepository,
    private readonly references: ExtensionResourceValidationService,
    private readonly releases: ExtensionReleaseRepository,
    private readonly transactions: Transactions,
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
      (authored, transaction) => this.captureContribution(serverId, authored, transaction, source),
      manager,
    );
  }

  private async captureContribution(
    serverId: string,
    authored: Parameters<typeof publicationRows>[0],
    transaction: EntityManager,
    source: PublishCaptureCandidate | undefined,
  ): Promise<ServerRuntimeContribution | null> {
    let programs: ReturnType<typeof compileFlowPrograms>;
    try {
      programs = compileFlowPrograms(source);
    } catch (error) {
      if (!(error instanceof RuntimeCompilationError)) throw error;
      return rejected(error.diagnostics);
    }
    const { scoped, global, items } = programs;
    const rows = publicationRows(authored, programs);
    const detached = detachedPageNodes(source, global);
    if (!rows.length && !detached.length) return null;
    const sink = diagnosticSink("extension.graph-publication");
    const { diagnostics, fail } = sink;
    const forwarders = global.flatMap((program) => (program.forwarder ? [program.forwarder] : []));
    checkSubscriptionLimits(sink, authored.length + items.length, forwarders);
    if (diagnostics.length) return rejected(diagnostics);
    checkGraphGrammar(sink, rows);
    const definitions = graphDefinitions(rows);
    checkGraphSize(sink, definitions);
    if (diagnostics.length) return rejected(diagnostics);
    const runtimeEntryIds = graphEntryIds(definitions);
    const pageEntries = pageEntryIds(global, detached);
    const ids = [...new Set([...runtimeEntryIds, ...pageEntries])];
    let selected: Awaited<ReturnType<ServerExtensionDesiredRepository["selectedEntries"]>>;
    try {
      selected = await this.desired.selectedEntries(serverId, undefined, ids, transaction, pageEntries);
    } catch (error) {
      if (!(error instanceof ConflictException) && !(error instanceof NotFoundException)) throw error;
      fail("extensions", "The extensions the graph needs are not available for this server.");
      return rejected(diagnostics);
    }
    const availability = entryAvailability(selected, global);
    checkGraphNodeAvailability(sink, definitions, availability);
    checkDetachedAvailability(sink, detached, availability);
    if (diagnostics.length) return rejected(diagnostics);
    if (!rows.length) return null;
    const entries = new Map(selected.entries.map((row) => [row.entry.id, row.entry]));
    checkTriggerLimits(sink, definitions, entries, forwarders);
    if (diagnostics.length) return rejected(diagnostics);
    const compiled = compileDefinitions(definitions, entries);
    checkCompiledGraphs(sink, compiled, items, entries, availability.globalByKey);
    if (diagnostics.length) return rejected(diagnostics);
    const frozen = await this.references.freeze(
      serverId,
      resourceReferences(definitions, entries, availability.globalByKey),
      transaction,
    );
    for (const error of frozen.diagnostics) fail(error.path, error.message);
    if (diagnostics.length) return rejected(diagnostics);
    const sealed = pinToLock(
      publicationLock(selected, runtimeEntryIds, frozen.identities),
      {
        key: "server:extension-lock",
        kind: EXTENSION_LOCK_RESOURCE_KIND,
        schemaVersion: 1,
        requiredCapabilities: [EXTENSION_GRAPH_RUNTIME_CAPABILITY],
        labels: { it: "Game rule extensions" },
      },
      compiledGraphResources(compiled),
    );
    for (const error of sealed.diagnostics) fail(error.path, error.message);
    if (diagnostics.length) return rejected(diagnostics);
    const resources = sealed.resources;
    resources.push(...flowBookResources(global), ...scopedFlowResources(scoped));
    return { source: contributionSource(sealed.lockSha256, resources), resources };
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
    return this.transactions.run(manager, (transaction) =>
      this.rebindInTransaction(serverId, manifest, lockResource, expectedLock, transaction),
    );
  }

  private async rebindInTransaction(
    serverId: string,
    manifest: RuntimeSnapshotManifest,
    lockResource: RuntimeResource,
    expectedLock: ServerRuntimeRebindOptions["expectedLock"],
    transaction: EntityManager,
  ): Promise<ServerRuntimeRebind | null> {
    if (expectedLock) {
      const current = await this.desired.lockRef(serverId, transaction);
      if (current?.generation !== expectedLock.generation || current.lockDigest !== expectedLock.lockDigest)
        return { status: "superseded" };
    }
    const published = lockResource.body as unknown as ExtensionGraphPublicationLock;
    const graphs = manifest.resources.filter((resource) => resource.kind === EXTENSION_GRAPH_RESOURCE_KIND);
    const diagnostics: AuthoringResourceDiagnostic[] = [];
    const fail = (path: string, message: string) => {
      if (diagnostics.length < MAX_DIAGNOSTICS) diagnostics.push({ code: "extension.live-rebind", path, message });
    };
    let selection: Awaited<ReturnType<ServerExtensionDesiredRepository["selectedEntries"]>>;
    try {
      selection = await this.desired.selectedEntries(serverId, undefined, [], transaction);
    } catch (error) {
      if (!(error instanceof ConflictException) && !(error instanceof NotFoundException)) throw error;
      fail("extensions", "The server's extension installation is for another Minecraft version than the one it runs.");
      return { status: "failed", diagnostics };
    }
    const localEntries = published.localExtensions
      ? await this.desired.activeLocalEntries(serverId, transaction)
      : undefined;
    checkLocalPins(published, localEntries, fail);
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
    const entries = await installedEntries(
      this.releases,
      transaction,
      selection,
      graphEntryIdsOf(graphs),
      published,
      localEntries,
    );
    checkPublishedNodes(graphs, entries, fail);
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
  }
}
