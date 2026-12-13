import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationShutdown,
} from "@nestjs/common";
import { readFileSync } from "node:fs";
import { Queue, Worker, type ConnectionOptions, type Job } from "bullmq";
import { RESOURCE_PACK_COMPILER_MEMORY_MB } from "@apeyron-engineering/shared-types";
import type {
  ResourcePackBuildJob,
  ResourcePackBuildQueue,
} from "../ports/resource-pack-build-queue.port.ts";

export const RESOURCE_PACK_QUEUE_NAME = "resource-pack-builds-v1";

@Injectable()
export class RedisResourcePackBuildQueue
  implements
    ResourcePackBuildQueue,
    BeforeApplicationShutdown,
    OnApplicationShutdown
{
  private readonly logger = new Logger(RedisResourcePackBuildQueue.name);
  private queue?: Queue<ResourcePackBuildJob>;
  private worker?: Worker<ResourcePackBuildJob>;

  async enqueue(job: ResourcePackBuildJob): Promise<void> {
    const queue = this.getQueue();
    const jobId = `${job.tenantId}-${job.buildId}-${job.attempt}`;
    const operation = (async () => {
      // PostgreSQL decides that a build is pending; Redis only delivers it. A finished job kept
      // under the same id by removeOnComplete/removeOnFail would make BullMQ drop this add as a
      // duplicate, stranding a retried or reconciled build as pending forever (seen locally on
      // 2026-09-11 after a lease-exhausted build was retried). Waiting or active jobs still
      // deduplicate, so a double enqueue of live work stays a no-op.
      const finished = await queue.getJob(jobId);
      if (finished && ((await finished.isCompleted()) || (await finished.isFailed())))
        await finished.remove();
      return queue.add("compile", job, {
        jobId,
        attempts: 30,
        backoff: { type: "fixed", delay: 60_000 },
        removeOnComplete: 1_000,
        removeOnFail: 5_000,
      });
    })();
    try {
      await withTimeout(
        operation,
        positiveInt(
          "RESOURCE_PACK_REDIS_ENQUEUE_TIMEOUT_MS",
          3_000,
          500,
          10_000,
        ),
      );
    } catch (error) {
      operation.catch(() => undefined);
      if (this.queue === queue) this.queue = undefined;
      void queue.disconnect().catch(() => undefined);
      throw error;
    }
  }

  start(
    handler: (job: ResourcePackBuildJob) => Promise<void>,
    onReady: () => Promise<void>,
  ): void {
    if (this.worker)
      throw new Error("Resource-pack queue consumer is already running");
    this.worker = new Worker<ResourcePackBuildJob>(
      RESOURCE_PACK_QUEUE_NAME,
      (job: Job<ResourcePackBuildJob>) => handler(job.data),
      {
        connection: redisConnection("worker"),
        concurrency: process.env.RESOURCE_PACK_WORKER_CONCURRENCY
          ? positiveInt("RESOURCE_PACK_WORKER_CONCURRENCY", 2)
          : resourcePackConcurrencyForMemory(containerMemoryLimitBytes()),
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

  /**
   * Stops taking new jobs while the build worker lets its active builds finish (same shutdown
   * phase). Not `close()`: BullMQ caches the first close, so the forced close below would then
   * wait for every active job instead of returning.
   */
  async beforeApplicationShutdown(): Promise<void> {
    await this.worker?.pause(true);
  }

  async onApplicationShutdown(): Promise<void> {
    await this.worker?.close(true);
    await this.queue?.disconnect();
  }

  private getQueue(): Queue<ResourcePackBuildJob> {
    if (this.queue) return this.queue;
    // One listener per Queue instance: attaching it on every enqueue leaked a listener per job.
    this.queue = new Queue<ResourcePackBuildJob>(RESOURCE_PACK_QUEUE_NAME, {
      connection: redisConnection("producer"),
    });
    this.queue.on("error", (error) => {
      this.logger.error({ event: "resource_pack.queue_error", err: error });
    });
    return this.queue;
  }
}

async function withTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error(
                `resource-pack Redis enqueue timed out after ${timeoutMs}ms`,
              ),
            ),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function redisConnection(role: "producer" | "worker"): ConnectionOptions {
  const value = process.env.RESOURCE_PACK_REDIS_URL;
  if (!value)
    throw new Error(
      "RESOURCE_PACK_REDIS_URL is required for resource-pack jobs",
    );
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
          connectTimeout: positiveInt(
            "RESOURCE_PACK_REDIS_CONNECT_TIMEOUT_MS",
            3_000,
            500,
            10_000,
          ),
        }),
  };
}

function positiveInt(
  name: string,
  fallback: number,
  min = 1,
  max = 32,
): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`${name} is invalid`);
  return value;
}

/** The worker process itself (Bun, Nest, pools) before any build runs. */
const WORKER_BASE_MEMORY_MB = 512;
/**
 * One build at its peak: the sources read from S3 (up to 256 MB), the compiled pack plus its
 * verification (up to 2 × 128 MB), and the central compiler's JVM (heap plus off-heap overhead).
 */
export const RESOURCE_PACK_BUILD_PEAK_MEMORY_MB =
  256 + 2 * 128 + RESOURCE_PACK_COMPILER_MEMORY_MB.centralHeap + 256;

/**
 * Builds run at once when RESOURCE_PACK_WORKER_CONCURRENCY is unset: as many as the container's
 * memory limit holds at their peak, so a burst of publications queues instead of OOM-killing every
 * active build. No limit (a developer machine) keeps the previous default of 2.
 */
export function resourcePackConcurrencyForMemory(limitBytes: number | null): number {
  if (limitBytes === null) return 2;
  const available = limitBytes / (1024 * 1024) - WORKER_BASE_MEMORY_MB;
  return Math.min(8, Math.max(1, Math.floor(available / RESOURCE_PACK_BUILD_PEAK_MEMORY_MB)));
}

/** The cgroup memory limit (v2, then v1), or null when the process is not limited. */
function containerMemoryLimitBytes(): number | null {
  for (const path of [
    "/sys/fs/cgroup/memory.max",
    "/sys/fs/cgroup/memory/memory.limit_in_bytes",
  ]) {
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
