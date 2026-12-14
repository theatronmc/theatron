import { Inject, Injectable, Logger } from "@nestjs/common";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { CatalogUnlockService } from "../../AUTHORING_MODULE/services/catalog-unlock.service.ts";
import { ResourcePackBuildRepository } from "../../AUTHORING_MODULE/database/repositories/resource-pack-build.repository.ts";
import {
  RESOURCE_PACK_BUILD_QUEUE,
  type ResourcePackBuildQueue,
} from "../ports/resource-pack-build-queue.port.ts";

@Injectable()
export class ResourcePackBuildOrchestratorService {
  private readonly logger = new Logger(
    ResourcePackBuildOrchestratorService.name,
  );
  constructor(
    private readonly builds: ResourcePackBuildRepository,
    private readonly unlocks: CatalogUnlockService,
    private readonly tenantContext: TenantContextService,
    @Inject(RESOURCE_PACK_BUILD_QUEUE)
    private readonly queue: ResourcePackBuildQueue,
  ) {}

  async retry(buildId: string) {
    const tenantId = this.tenantContext.requireTenantId();
    const build = await this.builds.retry(buildId, (state, manager) =>
      this.unlocks.assertBaseline(state, manager),
    );
    if (build.status === "pending") {
      await this.queue
        .enqueue({
          tenantId,
          buildId: build.id,
          attempt: build.attemptCount,
          enqueuedAtEpochMs: Date.now(),
        })
        .catch((error) => {
          this.logger.error({
            event: "resource_pack.retry_enqueue_failed",
            buildId,
            err: error,
          });
        });
    }
    return build;
  }
}
