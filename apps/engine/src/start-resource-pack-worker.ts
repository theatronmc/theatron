import type { Type } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { Logger as PinoLogger } from "nestjs-pino";
import {
  RedisResourcePackBuildQueue,
  ResourcePackBuildReconcilerService,
  ResourcePackBuildWorkerService,
} from "engine/modules/resource-pack";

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
