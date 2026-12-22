import { Inject, Injectable, Logger } from "@nestjs/common";
import { TenantContextService } from "engine/modules/tenancy";
import { CatalogUnlockService, ResourcePackBuildLedger } from "engine/modules/authoring";
import {
  RESOURCE_PACK_BUILD_QUEUE,
  type ResourcePackBuildQueue,
} from "engine/modules/resource-pack/ports/resource-pack-build-queue.port.ts";

@Injectable()
export class ResourcePackBuildOrchestratorService {
  private readonly logger = new Logger(ResourcePackBuildOrchestratorService.name);
  constructor(
    private readonly builds: ResourcePackBuildLedger,
    private readonly unlocks: CatalogUnlockService,
    private readonly tenantContext: TenantContextService,
    @Inject(RESOURCE_PACK_BUILD_QUEUE)
    private readonly queue: ResourcePackBuildQueue,
  ) {}

  async retry(buildId: string) {
    const tenantId = this.tenantContext.requireTenantId();
    const build = await this.builds.retry(buildId, (state, manager) => this.unlocks.assertBaseline(state, manager));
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
