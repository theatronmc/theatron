import { RedisResourcePackBuildQueue } from "./adapters/redis-resource-pack-build-queue.ts";
import { S3ResourcePackSource } from "./adapters/s3-resource-pack-source.ts";
import { ProcessResourcePackCompiler } from "./adapters/process-resource-pack-compiler.ts";
import { S3ResourcePackArtifactStorage } from "./adapters/s3-resource-pack-artifact-storage.ts";
import { RESOURCE_PACK_BUILD_QUEUE } from "./ports/resource-pack-build-queue.port.ts";
import { RESOURCE_PACK_SOURCE } from "./ports/resource-pack-source.port.ts";
import { RESOURCE_PACK_COMPILER } from "./ports/resource-pack-compiler.port.ts";
import { RESOURCE_PACK_ARTIFACT_STORAGE } from "./ports/resource-pack-artifact-storage.port.ts";
import { ResourcePackBuildWorkerService } from "./services/resource-pack-build-worker.service.ts";
import { ResourcePackBuildReconcilerService } from "./services/resource-pack-build-reconciler.service.ts";

export const workerProviders = [
  RedisResourcePackBuildQueue,
  S3ResourcePackSource,
  ProcessResourcePackCompiler,
  S3ResourcePackArtifactStorage,
  ResourcePackBuildWorkerService,
  ResourcePackBuildReconcilerService,
  { provide: RESOURCE_PACK_BUILD_QUEUE, useExisting: RedisResourcePackBuildQueue },
  { provide: RESOURCE_PACK_SOURCE, useExisting: S3ResourcePackSource },
  { provide: RESOURCE_PACK_COMPILER, useExisting: ProcessResourcePackCompiler },
  { provide: RESOURCE_PACK_ARTIFACT_STORAGE, useExisting: S3ResourcePackArtifactStorage },
];
