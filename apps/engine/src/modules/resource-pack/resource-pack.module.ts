import { workerProviders } from "./worker.providers.ts";
import { Module } from "@nestjs/common";
import { AuthoringModule } from "engine/modules/authoring";
import { CoreModule } from "engine/modules/core";
import { ResourcePackBuildOrchestratorService } from "./services/resource-pack-build-orchestrator.service.ts";
import { ResourcePackBuildRequestedListener } from "./listeners/resource-pack-build-requested.listener.ts";
import { ResourcePackBuildStatusService } from "./services/resource-pack-build-status.service.ts";
import { ResourcePackBuildController } from "./controllers/resource-pack-build.controller.ts";

@Module({
  imports: [AuthoringModule, CoreModule],
  controllers: [ResourcePackBuildController],
  providers: [
    ...workerProviders,
    ResourcePackBuildOrchestratorService,
    ResourcePackBuildRequestedListener,
    ResourcePackBuildStatusService,
  ],
  exports: [ResourcePackBuildOrchestratorService],
})
export class ResourcePackModule {}
