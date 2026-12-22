import { Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import {
  LOCAL_EXTENSION_RESERVED_NAMESPACE,
  type ExtensionInstallationView,
  type LocalExtensionRefusedReason,
  type LocalExtensionSync,
} from "@apeyron-engineering/shared-types/extensions";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { ServerExtensionDesired } from "engine/modules/extension/database/entities/server-extension-desired.entity.ts";
import { ServerLocalExtension } from "engine/modules/extension/database/entities/server-local-extension.entity.ts";
import { entryIdsOf } from "engine/modules/extension/domain/local-extension-entries.ts";
import { ExtensionReleaseRepository } from "./extension-release.repository.ts";

/** Extensions a server stopped reporting are kept, as `missing`, so Flow Check can still name them; at most this many. */
const MAX_MISSING = 32;

const inReservedNamespace = (id: string) => id.startsWith(`${LOCAL_EXTENSION_RESERVED_NAMESPACE}:`);

@Injectable()
export class ServerLocalExtensionRepository extends TenantScopedRepository<ServerLocalExtension> {
  constructor(
    data: DataSource,
    context: TenantContextService,
    private readonly releases: ExtensionReleaseRepository,
  ) {
    super(data.getRepository(ServerLocalExtension), context);
  }

  forServer(serverId: string, manager?: EntityManager) {
    if (!manager) return this.findBy({ serverId });
    return manager.getRepository(ServerLocalExtension).findBy({ tenantId: this.tenantCtx.requireTenantId(), serverId });
  }

  async viewsFor(serverId: string): Promise<ExtensionInstallationView["local"]> {
    const rows = await this.find({
      where: { serverId },
      select: {
        extensionId: true,
        state: true,
        reason: true,
        version: true,
        manifestSha256: true,
        artifactSha256: true,
        details: true,
        reportedAt: true,
      },
      order: { reportedAt: "DESC", extensionId: "ASC" },
    });
    const visible = rows.filter((row) => !inReservedNamespace(row.extensionId));
    return {
      reportedAt: visible[0]?.reportedAt.toISOString() ?? null,
      extensions: visible.map((row) => ({
        id: row.extensionId,
        state: row.state,
        reason: row.reason,
        version: row.state === "missing" ? null : row.version,
        manifestSha256: row.state === "missing" ? null : row.manifestSha256,
        artifactSha256: row.state === "missing" ? null : row.artifactSha256,
        providerIssues: row.details.providerIssues ?? [],
        skippedGraphs: row.details.skippedGraphs ?? [],
        reportedAt: row.reportedAt.toISOString(),
      })),
    };
  }

  /** The entries of the releases the server installs that a local extension of its report also names. */
  private async firstPartyEntryIds(manager: EntityManager, serverId: string, candidates: string[]) {
    const desired = await manager
      .getRepository(ServerExtensionDesired)
      .findOneBy({ tenantId: this.tenantCtx.requireTenantId(), serverId });
    const found = desired
      ? await this.releases.entriesInSelection(
          manager,
          desired.dependencyLock.releases.map((pin) => pin.releaseId),
          candidates,
        )
      : [];
    return new Set(found.flatMap((row) => row.entries.map((entry) => entry.id)));
  }

  /**
   * Replaces the server's whole set of local extensions in the caller's transaction, which holds the server's
   * runtime lock. Refused as `reserved_id` whatever the server said: the `theatron:` namespace (first-party), an id
   * that names a release the engine distributes (admission does not force the namespace) and an extension that
   * declares an entry the server's first-party extensions already have. A later extension of the report that declares
   * an entry an earlier one (by id) already has is `duplicate_id`; one entry id never has two owners.
   */
  async replaceIn(manager: EntityManager, serverId: string, report: LocalExtensionSync) {
    const tenantId = this.tenantCtx.requireTenantId();
    const loaded = report.extensions
      .flatMap((row) =>
        row.state === "refused" ? [] : [{ id: row.id, entryIds: row.manifest.entries.map((entry) => entry.id) }],
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const shadowing = await this.releases.visibleExtensionIds(
      report.extensions.map((row) => row.id),
      manager,
    );
    const firstParty = await this.firstPartyEntryIds(
      manager,
      serverId,
      loaded.flatMap((row) => row.entryIds),
    );
    const owners = new Map<string, string>();
    const refusals = new Map<string, LocalExtensionRefusedReason>();
    for (const { id, entryIds } of loaded) {
      if (inReservedNamespace(id) || shadowing.has(id)) continue;
      if (entryIds.some((entry) => firstParty.has(entry))) refusals.set(id, "reserved_id");
      else if (entryIds.some((entry) => owners.has(entry))) refusals.set(id, "duplicate_id");
      else for (const entry of entryIds) owners.set(entry, id);
    }
    const refusal = (id: string) =>
      inReservedNamespace(id) || shadowing.has(id) ? ("reserved_id" as const) : refusals.get(id);
    const [clock] = await manager.query<{ at: Date }[]>("SELECT clock_timestamp() AS at");
    if (!clock) throw new Error("The database returned no clock reading");
    const { at } = clock;
    const repo = manager.getRepository(ServerLocalExtension);
    const current = await repo.findBy({ tenantId, serverId });
    const byId = new Map(current.map((row) => [row.extensionId, row]));
    const rows = report.extensions.map((reported) => {
      const previous = byId.get(reported.id);
      const base = { ...(previous ?? {}), tenantId, serverId, extensionId: reported.id, reportedAt: at };
      const refuse = (reason: LocalExtensionRefusedReason) =>
        repo.create({
          ...base,
          version: null,
          manifest: null,
          manifestSha256: null,
          artifactSha256: null,
          state: "refused" as const,
          reason,
          details: { entryIds: entryIdsOf(previous) },
        });
      const forced = refusal(reported.id);
      if (reported.state === "refused") return refuse(forced ?? reported.reason);
      if (forced) return refuse(forced);
      return repo.create({
        ...base,
        version: reported.manifest.version,
        manifest: reported.manifest,
        manifestSha256: reported.manifestSha256,
        artifactSha256: reported.artifactSha256,
        state: reported.state,
        reason: reported.reason ?? null,
        details: {
          ...(reported.providerIssues && { providerIssues: reported.providerIssues }),
          ...(reported.skippedGraphs && { skippedGraphs: reported.skippedGraphs }),
        },
      });
    });
    const reported = new Set(report.extensions.map((row) => row.id));
    const gone = current
      .filter((row) => !reported.has(row.extensionId))
      .map((row) =>
        row.state === "missing"
          ? row
          : repo.create({
              ...row,
              state: "missing" as const,
              reason: null,
              details: { entryIds: entryIdsOf(row) },
              reportedAt: at,
            }),
      )
      .sort((a, b) => b.reportedAt.getTime() - a.reportedAt.getTime());
    const pruned = gone.slice(MAX_MISSING);
    if (pruned.length) await repo.remove(pruned);
    await repo.save([...rows, ...gone.slice(0, MAX_MISSING)]);
    return { accepted: true, extensions: rows.length };
  }
}
