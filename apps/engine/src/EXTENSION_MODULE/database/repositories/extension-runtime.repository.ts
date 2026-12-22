import type { ServerSession } from "../../../GATEWAY_MODULE/database/entities/server-session.entity.ts";
import type { PluginUpdateNotice } from "@apeyron-engineering/shared-types";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import {
  extensionDigest,
  type ExtensionRuntimeObservation,
  type LocalExtensionSync,
  type ExtensionInstallationView,
  type RuntimeDesiredExtensions,
} from "@apeyron-engineering/shared-types/extensions";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { ServerSessionRepository } from "../../../GATEWAY_MODULE/database/repositories/server-session.repository.ts";
import { isLocalDevelopmentSession } from "../../../GATEWAY_MODULE/policies/local-development-session.ts";
import { ServerExtensionObserved } from "../entities/server-extension-observed.entity.ts";
import { ServerExtensionDesired } from "../entities/server-extension-desired.entity.ts";
import { ExtensionReleaseRepository } from "./extension-release.repository.ts";
import { ServerLocalExtensionRepository } from "./server-local-extension.repository.ts";
import { contractServes } from "../../../CORE_MODULE/domain/contract-compatibility.ts";

export interface RuntimeSessionIdentity {
  serverId: string;
  installationId: string;
  sessionId: string;
}

@Injectable()
export class ExtensionRuntimeRepository extends TenantScopedRepository<ServerExtensionObserved> {
  constructor(
    data: DataSource,
    context: TenantContextService,
    private readonly sessions: ServerSessionRepository,
    private readonly releases: ExtensionReleaseRepository,
    private readonly local: ServerLocalExtensionRepository,
  ) {
    super(data.getRepository(ServerExtensionObserved), context);
  }

  private withCurrent<T>(
    identity: RuntimeSessionIdentity,
    action: (
      manager: EntityManager,
      desired: ServerExtensionDesired | null,
      target: string,
      session: ServerSession,
    ) => Promise<T>,
  ) {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.unscoped().manager.transaction(async (manager) => {
      const session = await this.sessions.lockCurrentRuntime(manager, identity);
      const desired = await manager
        .getRepository(ServerExtensionDesired)
        .findOneBy({ tenantId, serverId: identity.serverId });
      return action(manager, desired, session.pluginTarget ?? `paper-${session.minecraftVersion}`, session);
    });
  }

  desiredForRuntime(identity: RuntimeSessionIdentity): Promise<RuntimeDesiredExtensions> {
    return this.withCurrent(identity, async (manager, desired, target) => {
      if (!desired) return { desired: null, blockedReason: null };
      const blockedReason =
        target !== desired.dependencyLock.target
          ? "target_mismatch"
          : (await this.releases.allVisible(
                desired.dependencyLock.releases.map((row) => row.releaseId),
                manager,
              ))
            ? null
            : "release_unavailable";
      return {
        desired: {
          generation: desired.generation,
          lockDigest: desired.lockDigest,
          lock: desired.dependencyLock,
          requestedAt: desired.requestedAt.toISOString(),
        },
        blockedReason,
      };
    });
  }

  artifact(identity: RuntimeSessionIdentity, generation: number, lockDigest: string, releaseId: string) {
    return this.withCurrent(identity, async (manager, desired, target) => {
      this.assertDesired(desired, generation, lockDigest);
      this.assertTarget(desired!, target);
      await this.releases.lockVisibleForInstallation(
        manager,
        desired!.dependencyLock.releases.map((row) => row.releaseId),
      );
      if (!desired!.dependencyLock.releases.some((row) => row.releaseId === releaseId))
        throw new NotFoundException("Requested artifact not found");
      return this.releases.artifactForDelivery(manager, releaseId);
    });
  }

  async distribution(
    identity: RuntimeSessionIdentity,
    generation: number,
    lockDigest: string,
    resolve: (input: {
      minecraftVersion: string | null;
      installedPluginVersion: string | null;
      installedTarget: string | null;
      localDevelopment: boolean;
    }) => Promise<PluginUpdateNotice>,
  ) {
    const authorize = () =>
      this.withCurrent(identity, async (manager, desired, target, session) => {
        this.assertDesired(desired, generation, lockDigest);
        this.assertTarget(desired!, target);
        await this.releases.lockVisibleForInstallation(
          manager,
          desired!.dependencyLock.releases.map((row) => row.releaseId),
        );
        return {
          minecraftVersion: session.minecraftVersion ?? null,
          installedPluginVersion: session.pluginVersion ?? null,
          installedTarget: session.pluginTarget ?? null,
          localDevelopment: isLocalDevelopmentSession(session.runtimeCapabilities),
        };
      });
    const metadata = await authorize();
    // Resolve outside the transaction: module providers use their own repositories and must
    // not wait for pool connections while every request holds a parent-lock transaction.
    const notice = await resolve(metadata);
    const current = await authorize();
    if (JSON.stringify(current) !== JSON.stringify(metadata))
      throw new ConflictException("Runtime metadata changed during plan resolution");
    return notice;
  }

  observe(identity: RuntimeSessionIdentity, report: ExtensionRuntimeObservation) {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.withCurrent(identity, async (manager, desired, target) => {
      this.assertDesired(desired, report.generation, report.lockDigest);
      if (report.state === "ready") {
        this.assertTarget(desired!, target);
        await this.releases.lockVisibleForInstallation(
          manager,
          desired!.dependencyLock.releases.map((row) => row.releaseId),
        );
        const expected = desired!.dependencyLock;
        if (
          report.loaded.length !== expected.releases.length ||
          expected.releases.some(
            (row) =>
              !report.loaded.some(
                (actual) =>
                  actual.releaseId === row.releaseId &&
                  actual.artifactSha256 === row.artifactSha256 &&
                  actual.manifestSha256 === row.manifestSha256,
              ),
          )
        )
          throw new ConflictException("Ready requires the complete exact artifact set");
        if (expected.modules.some((required) => !report.modules.some((actual) => contractServes(actual, required))))
          throw new ConflictException("Ready requires every module contract");
      }
      const repo = manager.getRepository(ServerExtensionObserved);
      const current = await repo.findOneBy({ tenantId, serverId: identity.serverId });
      const reportDigest = extensionDigest(report);
      if (current?.sessionId === identity.sessionId) {
        if (current.sequence === report.sequence && current.reportDigest === reportDigest)
          return { accepted: true, sequence: current.sequence };
        if (report.sequence <= current.sequence)
          throw new ConflictException("Runtime observation is stale or conflicts with an accepted sequence");
      }
      const [{ at }] = (await manager.query("SELECT clock_timestamp() AS at")) as { at: Date }[];
      // The gateway's parent lock serializes first insert and all reports for this server.
      await repo.save(
        repo.create({
          ...(current ?? {}),
          tenantId,
          serverId: identity.serverId,
          installationId: identity.installationId,
          sessionId: identity.sessionId,
          sequence: report.sequence,
          reportDigest,
          report,
          observedAt: at,
        }),
      );
      return { accepted: true, sequence: report.sequence };
    });
  }

  observeLocal(identity: RuntimeSessionIdentity, report: LocalExtensionSync) {
    return this.withCurrent(identity, (manager) => this.local.replaceIn(manager, identity.serverId, report));
  }

  async status(
    serverId: string,
    desired: ServerExtensionDesired | null,
  ): Promise<ExtensionInstallationView["runtime"]> {
    const current = await this.sessions.currentForServer(serverId);
    const result = await this.scopedQueryBuilder("observed")
      .andWhere("observed.serverId = :serverId", { serverId })
      .addSelect("observed.observedAt > clock_timestamp() - interval '90 seconds'", "fresh")
      .getRawAndEntities();
    const observed = result.entities[0];
    const available =
      !desired || (await this.releases.allVisible(desired.dependencyLock.releases.map((row) => row.releaseId)));
    const compatible =
      !desired ||
      !current ||
      (current.pluginTarget ?? `paper-${current.minecraftVersion}`) === desired.dependencyLock.target;
    if (!observed) return { state: available && compatible ? "unobserved" : "blocked", report: null, observedAt: null };
    const state =
      !available || !compatible
        ? "blocked"
        : !current || current.id !== observed.sessionId || !result.raw[0]?.fresh
          ? "stale"
          : !desired ||
              desired.generation !== observed.report.generation ||
              desired.lockDigest !== observed.report.lockDigest
            ? "outdated"
            : observed.report.state;
    return { state, report: observed.report, observedAt: observed.observedAt.toISOString() };
  }

  private assertTarget(desired: ServerExtensionDesired, target: string) {
    if (desired.dependencyLock.target !== target)
      throw new ConflictException("Runtime target differs from the desired installation");
  }

  private assertDesired(desired: ServerExtensionDesired | null, generation: number, lockDigest: string) {
    if (!desired || desired.generation !== generation || desired.lockDigest !== lockDigest)
      throw new ConflictException("Requested installation generation or digest is no longer current");
  }
}
