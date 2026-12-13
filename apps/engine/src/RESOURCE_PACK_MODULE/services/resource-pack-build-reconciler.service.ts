import { Injectable, Logger, OnApplicationShutdown } from "@nestjs/common";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { ResourcePackBuildRepository } from "../../AUTHORING_MODULE/database/repositories/resource-pack-build.repository.ts";
import { AcquiredDeploymentRepository } from "../../AUTHORING_MODULE/database/repositories/acquired-deployment.repository.ts";
import type { ResourcePackBuildQueue } from "../ports/resource-pack-build-queue.port.ts";

@Injectable()
export class ResourcePackBuildReconcilerService implements OnApplicationShutdown {
  private readonly logger = new Logger(ResourcePackBuildReconcilerService.name);
  private timer?: ReturnType<typeof setInterval>;
  private reconciling = false;

  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly builds: ResourcePackBuildRepository,
    private readonly acquisitions: AcquiredDeploymentRepository,
  ) {}

  start(queue: ResourcePackBuildQueue): void {
    if (this.timer)
      throw new Error("Resource-pack reconciliation is already running");
    this.timer = setInterval(
      () => void this.reconcileSafely(queue),
      reconcileIntervalSeconds() * 1_000,
    );
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Returns the builds re-enqueued, or 0 when another worker replica (or this one's `ready`
   * handler racing the interval) is already reconciling.
   */
  async reconcile(queue: ResourcePackBuildQueue): Promise<number> {
    const enqueued = await this.builds.withReconciliationLock(() =>
      this.reconcileExclusively(queue),
    );
    return enqueued ?? 0;
  }

  private async reconcileExclusively(
    queue: ResourcePackBuildQueue,
  ): Promise<number> {
    const pending = await this.tenantContext.runAsSystem(async () => {
      const exhausted =
        await this.builds.failExhaustedStaleRunningForReconciliation(
          resourcePackLeaseSeconds(),
        );
      for (const target of exhausted) {
        this.logger.warn({
          event: "resource_pack.lease_exhausted",
          target,
        });
      }
      await this.builds.recoverStaleRunningForReconciliation(
        resourcePackLeaseSeconds(),
      );
      await this.acquisitions.repairSucceededArtifactLinksAcrossTenants();
      await this.acquisitions.failDeliveriesOfFailedBuildsAcrossTenants();
      return this.builds.listPendingForReconciliation();
    });
    for (const build of pending) {
      await queue.enqueue({
        tenantId: build.tenantId,
        buildId: build.id,
        attempt: build.attemptCount,
        enqueuedAtEpochMs: Date.now(),
      });
    }
    return pending.length;
  }

  /**
   * One pass at a time, and never one that hangs: a pass stuck on a query would otherwise keep
   * `reconciling` set and silently end reconciliation for the life of the process.
   */
  private async reconcileSafely(queue: ResourcePackBuildQueue): Promise<void> {
    if (this.reconciling) return;
    this.reconciling = true;
    const deadlineSeconds = reconcileDeadlineSeconds();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pass = this.reconcile(queue);
    try {
      const outcome = await Promise.race([
        pass,
        new Promise<"expired">((resolve) => {
          timer = setTimeout(() => resolve("expired"), deadlineSeconds * 1_000);
        }),
      ]);
      if (outcome === "expired") {
        pass.catch(() => undefined);
        this.logger.error({
          event: "resource_pack.reconciliation_timed_out",
          deadlineSeconds,
        });
      }
    } catch (error) {
      this.logger.error({
        event: "resource_pack.reconciliation_failed",
        err: error,
      });
    } finally {
      clearTimeout(timer);
      this.reconciling = false;
    }
  }
}

export function resourcePackLeaseSeconds(): number {
  const value = Number(process.env.RESOURCE_PACK_RUNNING_LEASE_SECONDS ?? 900);
  if (!Number.isSafeInteger(value) || value < 60 || value > 86_400) {
    throw new Error(
      "RESOURCE_PACK_RUNNING_LEASE_SECONDS must be between 60 and 86400",
    );
  }
  return value;
}

function reconcileIntervalSeconds(): number {
  const value = Number(process.env.RESOURCE_PACK_RECONCILE_SECONDS ?? 60);
  if (!Number.isSafeInteger(value) || value < 15 || value > 900) {
    throw new Error(
      "RESOURCE_PACK_RECONCILE_SECONDS must be between 15 and 900",
    );
  }
  return value;
}

function reconcileDeadlineSeconds(): number {
  const value = Number(process.env.RESOURCE_PACK_RECONCILE_DEADLINE_SECONDS || 300);
  if (!Number.isSafeInteger(value) || value < 1 || value > 3_600) {
    throw new Error(
      "RESOURCE_PACK_RECONCILE_DEADLINE_SECONDS must be between 1 and 3600",
    );
  }
  return value;
}
