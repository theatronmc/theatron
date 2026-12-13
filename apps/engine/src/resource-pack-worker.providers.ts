import { AcquiredDeploymentRepository } from "./AUTHORING_MODULE/database/repositories/acquired-deployment.repository.ts";
import { ResourcePackArtifactRepository } from "./AUTHORING_MODULE/database/repositories/resource-pack-artifact.repository.ts";
import { BedrockPackArtifactRepository } from "./AUTHORING_MODULE/database/repositories/bedrock-pack-artifact.repository.ts";
import { ResourcePackBuildRepository } from "./AUTHORING_MODULE/database/repositories/resource-pack-build.repository.ts";
import { TenantContextService } from "./TENANCY_MODULE/context/tenant-context.service.ts";
import { workerProviders } from "./RESOURCE_PACK_MODULE/worker.providers.ts";

export const resourcePackWorkerProviders = [
  TenantContextService,
  ResourcePackBuildRepository,
  ResourcePackArtifactRepository,
  BedrockPackArtifactRepository,
  AcquiredDeploymentRepository,
  ...workerProviders,
];
