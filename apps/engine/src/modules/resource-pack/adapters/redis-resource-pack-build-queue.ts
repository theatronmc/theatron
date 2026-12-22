import { BeforeApplicationShutdown, Injectable, Logger, OnApplicationShutdown } from "@nestjs/common";
import { readFileSync } from "node:fs";
import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { RESOURCE_PACK_COMPILER_MEMORY_MB } from "@apeyron-engineering/shared-types";
import type {
  ResourcePackBuildJob,
  ResourcePackBuildQueue,
} from "engine/modules/resource-pack/ports/resource-pack-build-queue.port.ts";
import {
  resourcePackRedisConnectTimeoutMs,
  resourcePackRedisEnqueueTimeoutMs,
  resourcePackRedisUrl,
  resourcePackWorkerConcurrency,
} from "engine/shared/environment/resource-pack.ts";

export const RESOURCE_PACK_QUEUE_NAME = "resource-pack-builds-v1";

@Injectable()
export class RedisResourcePackBuildQueue
  implements ResourcePackBuildQueue, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger(RedisResourcePackBuildQueue.name);
  private queue?: Queue<ResourcePackBuildJob>;
  private worker?: Worker<ResourcePackBuildJob>;

  async enqueue(job: ResourcePackBuildJob): Promise<void> {
    const queue = this.getQueue();
    const jobId = `${job.tenantId}-${job.buildId}-${job.attempt}`;
    const operation = (async () => {
      // A finished job kept under the same id by removeOnComplete/removeOnFail makes BullMQ drop
      // this add as a duplicate. Waiting or active jobs still deduplicate.
      const finished = await queue.getJob(jobId);
      if (finished && ((await finished.isCompleted()) || (await finished.isFailed()))) await finished.remove();
      return queue.add("compile", job, {
        jobId,
        attempts: 30,
        backoff: { type: "fixed", delay: 60_000 },
        removeOnComplete: 1_000,
        removeOnFail: 5_000,
      });
    })();
    try {
      await withTimeout(operation, resourcePackRedisEnqueueTimeoutMs());
    } catch (error) {
      operation.catch(() => undefined);
      if (this.queue === queue) this.queue = undefined;
      void queue.disconnect().catch(() => undefined);
      throw error;
    }
  }

  start(handler: (job: ResourcePackBuildJob) => Promise<void>, onReady: () => Promise<void>): void {
    if (this.worker) throw new Error("Resource-pack queue consumer is already running");
    this.worker = new Worker<ResourcePackBuildJob>(
      RESOURCE_PACK_QUEUE_NAME,
      (job: Job<ResourcePackBuildJob>) => handler(job.data),
      {
        connection: redisConnection("worker"),
        concurrency: resourcePackWorkerConcurrency() ?? resourcePackConcurrencyForMemory(containerMemoryLimitBytes()),
      },
    );
    this.worker.on("ready", () => {
      void onReady().catch((error) => {
        this.logger.error({
          event: "resource_pack.reconciliation_failed",
          err: error,
        });
      });
    });
  }

  // Not `close()`: BullMQ caches the first close, so the forced close would wait for active jobs.
  async beforeApplicationShutdown(): Promise<void> {
    await this.worker?.pause(true);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close(true);
    await this.queue?.disconnect();
  }

  private getQueue(): Queue<ResourcePackBuildJob> {
    if (this.queue) return this.queue;
    this.queue = new Queue<ResourcePackBuildJob>(RESOURCE_PACK_QUEUE_NAME, {
      connection: redisConnection("producer"),
    });
    this.queue.on("error", (error) => {
      this.logger.error({ event: "resource_pack.queue_error", err: error });
    });
    return this.queue;
  }
}

async function withTimeout<T>(operation: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`resource-pack Redis enqueue timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function redisConnection(role: "producer" | "worker"): ConnectionOptions {
  const value = resourcePackRedisUrl();
  if (!value) throw new Error("RESOURCE_PACK_REDIS_URL is required for resource-pack jobs");
  const url = new URL(value);
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("RESOURCE_PACK_REDIS_URL must use redis:// or rediss://");
  }
  return {
    host: url.hostname,
    port: url.port ? Number(url.port) : 6379,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
    db: url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
    ...(role === "worker"
      ? { maxRetriesPerRequest: null }
      : {
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          connectTimeout: resourcePackRedisConnectTimeoutMs(),
        }),
  };
}

const WORKER_BASE_MEMORY_MB = 512;
export const RESOURCE_PACK_BUILD_PEAK_MEMORY_MB = 256 + 2 * 128 + RESOURCE_PACK_COMPILER_MEMORY_MB.centralHeap + 256;

export function resourcePackConcurrencyForMemory(limitBytes: number | null): number {
  if (limitBytes === null) return 2;
  const available = limitBytes / (1024 * 1024) - WORKER_BASE_MEMORY_MB;
  return Math.min(8, Math.max(1, Math.floor(available / RESOURCE_PACK_BUILD_PEAK_MEMORY_MB)));
}

function containerMemoryLimitBytes(): number | null {
  for (const path of ["/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/memory/memory.limit_in_bytes"]) {
    try {
      const value = Number(readFileSync(path, "utf8").trim());
      // v2 writes "max" (NaN here); v1 writes a page-rounded 2^63 when unlimited.
      if (Number.isFinite(value) && value > 0 && value < 2 ** 60) return value;
      return null;
    } catch {
      continue;
    }
  }
  return null;
}
