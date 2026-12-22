import type { Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Logger as PinoLogger } from "nestjs-pino";
import { RedisResourcePackBuildQueue } from "./RESOURCE_PACK_MODULE/adapters/redis-resource-pack-build-queue.ts";
import { ResourcePackBuildWorkerService } from "./RESOURCE_PACK_MODULE/services/resource-pack-build-worker.service.ts";
import { ResourcePackBuildReconcilerService } from "./RESOURCE_PACK_MODULE/services/resource-pack-build-reconciler.service.ts";

export async function startResourcePackWorker(root: Type) {
  const app = await NestFactory.createApplicationContext(root, {
    bufferLogs: true,
  });
  app.useLogger(app.get(PinoLogger));
  app.enableShutdownHooks();
  const queue = app.get(RedisResourcePackBuildQueue);
  const processor = app.get(ResourcePackBuildWorkerService);
  const reconciler = app.get(ResourcePackBuildReconcilerService);
  reconciler.start(queue);
  queue.start(
    (job) => processor.handle(job),
    () => reconciler.reconcile(queue).then(() => undefined),
  );
}
