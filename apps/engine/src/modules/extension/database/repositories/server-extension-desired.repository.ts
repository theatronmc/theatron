import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import {
  extensionDigest,
  type ExtensionDependencyLock,
  type ExtensionEntry,
  type ExtensionNodeCatalog,
  type ExtensionOrigin,
  type LocalExtensionPin,
} from "@apeyron-engineering/shared-types/extensions";
import { TenantContextService, TenantScopedRepository } from "engine/modules/tenancy";
import { Server } from "engine/modules/core";
import { ServerExtensionDesired } from "engine/modules/extension/database/entities/server-extension-desired.entity.ts";
import { ExtensionReleaseRepository } from "./extension-release.repository.ts";
import {
  serverExtensionRuntimeAbi,
  serverExtensionTarget,
} from "engine/modules/extension/domain/server-extension-target.ts";
import { ServerExtensionObserved } from "engine/modules/extension/database/entities/server-extension-observed.entity.ts";
import { ServerLocalExtensionRepository } from "./server-local-extension.repository.ts";
import { entryIdsOf } from "engine/modules/extension/domain/local-extension-entries.ts";
import { localContent } from "engine/modules/extension/domain/local-extension-content.ts";
import { mergeLocalEntries } from "engine/modules/extension/domain/local-node-catalog.ts";
import {
  blockedFirstParty,
  unavailableLocal,
  type UnavailableExtension,
} from "engine/modules/extension/domain/extension-availability.ts";
import type { ExtensionLockRef } from "engine/modules/authoring";

interface ExtensionSelection {
  installed: boolean;
  generation: number;
  lockDigest: string;
  target: string;
  dependencyLock: ExtensionDependencyLock;
}

export interface SelectedEntryRow {
  releaseId: string | null;
  origin: ExtensionOrigin;
  extensionId: string;
  version: string;
  manifestSha256: string;
  artifactSha256: string;
  entry: ExtensionEntry;
}

function emptySelection(server: Server): ExtensionSelection {
  const target =
    server.pluginTarget ??
    ((server.minecraftVersion ?? server.declaredMinecraftVersion)
      ? `paper-${server.minecraftVersion ?? server.declaredMinecraftVersion}`
      : "unconfigured");
  const dependencyLock: ExtensionDependencyLock = { protocol: 1, target, roots: [], releases: [], modules: [] };
  return {
    installed: false,
    generation: 0,
    lockDigest: extensionDigest(dependencyLock),
    target,
    dependencyLock,
  };
}

function installedSelection(desired: ServerExtensionDesired, server: Server): ExtensionSelection {
  if (desired.dependencyLock.target !== serverExtensionTarget(server))
    throw new ConflictException("Extension selection changed; reload the server catalog");
  return {
    installed: true,
    generation: desired.generation,
    lockDigest: desired.lockDigest,
    target: desired.dependencyLock.target,
    dependencyLock: desired.dependencyLock,
  };
}

function collectLocalEntries(
  local: Awaited<ReturnType<ServerLocalExtensionRepository["forServer"]>>,
  requested: Set<string>,
  firstParty: Set<string>,
  entries: SelectedEntryRow[],
) {
  const localUnavailable = new Map<string, UnavailableExtension>();
  for (const row of local) {
    const problem = unavailableLocal(row);
    if (problem) {
      for (const entryId of entryIdsOf(row))
        if (requested.has(entryId) && !firstParty.has(entryId) && !localUnavailable.has(entryId))
          localUnavailable.set(entryId, problem);
      continue;
    }
    const { manifest, version, manifestSha256, artifactSha256 } = localContent(row);
    for (const entry of manifest.entries)
      if (requested.has(entry.id) && !firstParty.has(entry.id))
        entries.push({
          releaseId: null,
          origin: "local",
          extensionId: row.extensionId,
          version,
          manifestSha256,
          artifactSha256,
          entry,
        });
  }
  return localUnavailable;
}

function assertEntriesResolved(
  entries: SelectedEntryRow[],
  unavailable: { entryId: string }[],
  requested: Set<string>,
  reportMissing: ReadonlySet<string> | undefined,
) {
  const resolved = [...entries.map((row) => row.entry.id), ...unavailable.map((row) => row.entryId)];
  const resolvedIds = new Set(resolved);
  if (
    resolved.length !== resolvedIds.size ||
    [...requested].some((id) => !resolvedIds.has(id) && !reportMissing?.has(id))
  )
    throw new NotFoundException("Selected extension entry not found or ambiguous");
}

@Injectable()
export class ServerExtensionDesiredRepository extends TenantScopedRepository<ServerExtensionDesired> {
  constructor(
    data: DataSource,
    context: TenantContextService,
    private readonly releases: ExtensionReleaseRepository,
    private readonly local: ServerLocalExtensionRepository,
  ) {
    super(data.getRepository(ServerExtensionDesired), context);
  }

  forServer(serverId: string) {
    return this.findOneBy({ serverId });
  }

  async lockRef(serverId: string, manager: EntityManager): Promise<ExtensionLockRef | null> {
    const tenantId = this.tenantCtx.requireTenantId();
    const row = await manager
      .getRepository(ServerExtensionDesired)
      .findOne({ where: { tenantId, serverId }, lock: { mode: "pessimistic_read" } });
    return row && { generation: row.generation, lockDigest: row.lockDigest };
  }

  async selectedEntry(serverId: string, expectedLockDigest: string, entryId: string) {
    const { generation, lockDigest, target, entries } = await this.selectedEntries(serverId, expectedLockDigest, [
      entryId,
    ]);
    if (!entries[0]) throw new NotFoundException("The extension of this entry cannot run on this server");
    const { releaseId, origin, extensionId, manifestSha256, artifactSha256, entry } = entries[0];
    return { generation, lockDigest, target, releaseId, origin, extensionId, manifestSha256, artifactSha256, entry };
  }

  async selectedEntries(
    serverId: string,
    expectedLockDigest: string | undefined,
    entryIds: string[],
    manager?: EntityManager,
    reportMissing?: ReadonlySet<string>,
  ) {
    const tenantId = this.tenantCtx.requireTenantId();
    if (entryIds.length > 256) throw new ConflictException("Entry selection exceeds graph bounds");
    const read = async (manager: EntityManager) => {
      const server = await manager
        .getRepository(Server)
        .createQueryBuilder("server")
        .where("server.id = :serverId AND server.tenantId = :tenantId", { serverId, tenantId })
        .setLock("pessimistic_read")
        .getOne();
      if (!server) throw new NotFoundException("Server not found");
      const desired = await manager.getRepository(ServerExtensionDesired).findOneBy({ tenantId, serverId });
      const selection = desired ? installedSelection(desired, server) : emptySelection(server);
      if (expectedLockDigest !== undefined && selection.lockDigest !== expectedLockDigest)
        throw new ConflictException("Extension selection changed; reload the server catalog");
      const releaseIds = selection.dependencyLock.releases.map((pin) => pin.releaseId);
      await this.releases.lockVisibleForInstallation(manager, releaseIds);
      const requested = new Set(entryIds);
      const { blocked, local } = await this.availability(manager, serverId, selection);
      const entries: SelectedEntryRow[] = [];
      const unavailable: { entryId: string; problem: UnavailableExtension }[] = [];
      for (const { entries: found, ...identity } of await this.releases.entriesInSelection(manager, releaseIds, [
        ...requested,
      ]))
        for (const entry of found) {
          const problem = blocked.get(identity.extensionId);
          if (problem) unavailable.push({ entryId: entry.id, problem });
          else entries.push({ ...identity, origin: "first-party", entry });
        }
      const firstParty = new Set([...entries.map((row) => row.entry.id), ...unavailable.map((row) => row.entryId)]);
      const localUnavailable = collectLocalEntries(local, requested, firstParty, entries);
      const running = new Set(entries.map((row) => row.entry.id));
      for (const [entryId, problem] of localUnavailable)
        if (!running.has(entryId)) unavailable.push({ entryId, problem });
      assertEntriesResolved(entries, unavailable, requested, reportMissing);
      return { ...selection, runtimeAbi: serverExtensionRuntimeAbi(server), entries, unavailable };
    };
    return manager ? read(manager) : this.unscoped().manager.transaction(read);
  }

  private async availability(manager: EntityManager, serverId: string, selection: ExtensionSelection) {
    const tenantId = this.tenantCtx.requireTenantId();
    const observed = selection.installed
      ? await manager.getRepository(ServerExtensionObserved).findOneBy({ tenantId, serverId })
      : null;
    return {
      blocked: blockedFirstParty(
        selection.installed ? selection.dependencyLock : null,
        selection.lockDigest,
        observed?.report ?? null,
      ),
      local: await this.local.forServer(serverId, manager),
    };
  }

  async activeLocalEntries(serverId: string, manager: EntityManager) {
    const entries = new Map<string, { entry: ExtensionEntry; extension: string; pin: LocalExtensionPin }>();
    for (const row of await this.local.forServer(serverId, manager)) {
      if (row.state !== "active") continue;
      const { manifest, version, manifestSha256, artifactSha256 } = localContent(row);
      const pin: LocalExtensionPin = { origin: "local", id: row.extensionId, version, manifestSha256, artifactSha256 };
      for (const entry of manifest.entries)
        entries.set(entry.id, { entry, extension: `${pin.id} ${pin.version}`, pin });
    }
    return entries;
  }

  readCatalogSnapshot<T>(read: (manager: EntityManager) => Promise<T>): Promise<T> {
    return this.unscoped().manager.transaction("REPEATABLE READ", read);
  }

  async nodeCatalog(
    serverId: string,
    expectedLockDigest?: string,
    cursor?: string,
    transaction?: EntityManager,
  ): Promise<ExtensionNodeCatalog> {
    const read = async (manager: EntityManager) => {
      const selection = await this.selectedEntries(serverId, expectedLockDigest, [], manager);
      const { blocked, local } = await this.availability(manager, serverId, selection);
      const runnable = selection.dependencyLock.releases
        .filter((pin) => !blocked.has(pin.extensionId))
        .map((pin) => pin.releaseId);
      const page = mergeLocalEntries(
        await this.releases.nodeSummariesInSelection(manager, runnable, cursor),
        local.filter((row) => row.state === "active"),
        cursor,
      );
      return {
        generation: selection.generation,
        lockDigest: selection.lockDigest,
        target: selection.target,
        entries: page.entries,
        nextCursor: page.nextCursor,
      };
    };
    return transaction ? read(transaction) : this.readCatalogSnapshot(read);
  }

  async replace(serverId: string, expectedGeneration: number, lock: ExtensionDependencyLock, requestedBy: string) {
    const tenantId = this.tenantCtx.requireTenantId();
    const lockDigest = extensionDigest(lock);
    return this.unscoped().manager.transaction(async (manager) => {
      const server = await manager
        .getRepository(Server)
        .createQueryBuilder("server")
        .where("server.id = :serverId AND server.tenantId = :tenantId", { serverId, tenantId })
        .setLock("pessimistic_write")
        .getOne();
      if (!server) throw new NotFoundException("Server not found");
      if (serverExtensionTarget(server) !== lock.target)
        throw new ConflictException("Server target changed; resolve the installation again");
      await this.releases.lockVisibleForInstallation(
        manager,
        lock.releases.map((row) => row.releaseId),
      );
      const repo = manager.getRepository(ServerExtensionDesired);
      const current = await repo.findOneBy({ tenantId, serverId });
      if (current?.lockDigest === lockDigest) return current;
      if ((current?.generation ?? 0) !== expectedGeneration)
        throw new ConflictException("Desired installation changed; reload before editing");
      if (expectedGeneration >= 2147483647) throw new ConflictException("Installation generation limit reached");
      return repo.save(
        repo.create({
          ...(current ?? {}),
          tenantId,
          serverId,
          generation: expectedGeneration + 1,
          dependencyLock: lock,
          lockDigest,
          requestedBy,
          requestedAt: new Date(),
        }),
      );
    });
  }
}
