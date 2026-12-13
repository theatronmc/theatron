import { tenantAssetKey } from "../../AUTHORING_MODULE/domain/asset-storage.ts";
import { createHash } from "node:crypto";
import { MODULE_PACK_CONTRIBUTION_KEY, formatPackMegabytes, RESOURCE_PACK_LIMITS, type ResourcePackBedrockOutcome, type ResourcePackBuildInput } from "@apeyron-engineering/shared-types";
import {
  buildFailureMessage,
  buildRetryable,
  PLAN_SIZE_FAILURE,
} from "../../AUTHORING_MODULE/domain/resource-pack-build-failure.ts";
import {
  BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
} from "@nestjs/common";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { ResourcePackArtifactRepository } from "../../AUTHORING_MODULE/database/repositories/resource-pack-artifact.repository.ts";
import { BedrockPackArtifactRepository } from "../../AUTHORING_MODULE/database/repositories/bedrock-pack-artifact.repository.ts";
import { ResourcePackBuildRepository } from "../../AUTHORING_MODULE/database/repositories/resource-pack-build.repository.ts";
import { AcquiredDeploymentRepository } from "../../AUTHORING_MODULE/database/repositories/acquired-deployment.repository.ts";
import {
  RESOURCE_PACK_ARTIFACT_STORAGE,
  type ResourcePackArtifactStorage,
} from "../ports/resource-pack-artifact-storage.port.ts";
import {
  RESOURCE_PACK_BUILD_QUEUE,
  type ResourcePackBuildJob,
  type ResourcePackBuildQueue,
} from "../ports/resource-pack-build-queue.port.ts";
import {
  RESOURCE_PACK_COMPILER,
  type ResourcePackCompiler,
  type ResourcePackCompilerResult,
} from "../ports/resource-pack-compiler.port.ts";
import {
  RESOURCE_PACK_SOURCE,
  type ResourcePackSource,
} from "../ports/resource-pack-source.port.ts";
import {
  ResourcePackBuildDeadlineExceeded,
  ResourcePackBuildFailure,
  classifyResourcePackBuildFailure,
  verifiedBedrockOutput,
  verifyCompilerResult,
} from "./resource-pack-build-verification.ts";
import { resourcePackLeaseSeconds } from "./resource-pack-build-reconciler.service.ts";
import type { ResourcePackBuild } from "../../AUTHORING_MODULE/database/entities/resource-pack-build.entity.ts";

@Injectable()
export class ResourcePackBuildWorkerService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(ResourcePackBuildWorkerService.name);
  /** Builds this process has claimed and not yet settled, by build id. */
  private readonly inFlight = new Map<string, InFlightBuild>();

  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly builds: ResourcePackBuildRepository,
    private readonly artifacts: ResourcePackArtifactRepository,
    private readonly bedrockArtifacts: BedrockPackArtifactRepository,
    private readonly acquisitions: AcquiredDeploymentRepository,
    @Inject(RESOURCE_PACK_BUILD_QUEUE)
    private readonly queue: ResourcePackBuildQueue,
    @Inject(RESOURCE_PACK_SOURCE) private readonly source: ResourcePackSource,
    @Inject(RESOURCE_PACK_COMPILER)
    private readonly compiler: ResourcePackCompiler,
    @Inject(RESOURCE_PACK_ARTIFACT_STORAGE)
    private readonly storage: ResourcePackArtifactStorage,
  ) {}

  handle(job: ResourcePackBuildJob): Promise<void> {
    return this.tenantContext.runAs(job.tenantId, undefined, () =>
      this.processWithinDeadline(job),
    );
  }

  /**
   * Every step a build awaits has its own timeout except the database, and one await that never
   * settles is enough to hold a BullMQ slot forever while the job's lock keeps renewing: on
   * 2026-09-16 a single hung build (the worker runs one at a time on a 2 GiB pod) left every later
   * publication pending for 13 hours. Whatever hangs, the job gives its slot back at the deadline,
   * and the build is retried like any other infrastructure failure.
   */
  private async processWithinDeadline(job: ResourcePackBuildJob): Promise<void> {
    const deadlineSeconds = resourcePackBuildDeadlineSeconds();
    const work = this.process(job);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<"expired">((resolve) => {
      timer = setTimeout(() => resolve("expired"), deadlineSeconds * 1_000);
    });
    try {
      if ((await Promise.race([work, expired])) !== "expired") return;
    } finally {
      clearTimeout(timer);
    }
    // The overdue run keeps going in the background; it is released below and writes nothing.
    work.catch(() => undefined);
    const run = this.inFlight.get(job.buildId);
    this.logger.error({
      event: "resource_pack.build_deadline_exceeded",
      buildId: job.buildId,
      attempt: run?.attempt ?? job.attempt,
      deadlineSeconds,
      claimed: Boolean(run),
    });
    if (!run) {
      // Stuck before the claim: nothing is ours to settle, so BullMQ retries the job itself.
      throw new Error(
        `resource-pack job exceeded its ${deadlineSeconds}s deadline before claiming its build`,
      );
    }
    run.released = true;
    run.abort.abort();
    this.inFlight.delete(job.buildId);
    await this.settleFailure(
      run.build,
      new ResourcePackBuildDeadlineExceeded(deadlineSeconds),
      run.startedAt,
    );
  }

  /**
   * A deploy or scale-down stops this process mid-build. Builds that finish within the grace
   * period settle normally; the rest go back to `pending` with their attempt returned, so another
   * worker picks them up as soon as BullMQ re-delivers the stalled job, instead of the tenant
   * waiting out the 15-minute running lease. The queue stops taking new jobs in the same phase.
   *
   * Handing the attempt back means the next claim reuses its number, so a released build is
   * marked first (it never writes again) and its compile is aborted (no orphaned compiler).
   */
  async beforeApplicationShutdown(): Promise<void> {
    if (this.inFlight.size === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled([...this.inFlight.values()].map((build) => build.settled)),
      new Promise((resolve) => {
        timer = setTimeout(resolve, resourcePackShutdownGraceSeconds() * 1_000);
      }),
    ]);
    clearTimeout(timer);
    for (const [buildId, build] of this.inFlight) {
      build.released = true;
      build.abort.abort();
      try {
        const released = await this.tenantContext.runAs(build.tenantId, undefined, () =>
          this.builds.releaseInterrupted({ id: buildId, attempt: build.attempt }),
        );
        this.logger.warn({
          event: "resource_pack.build_interrupted",
          buildId,
          attempt: build.attempt,
          released,
        });
      } catch (error) {
        this.logger.error({
          event: "resource_pack.build_release_failed",
          buildId,
          err: error,
        });
      }
    }
  }

  private async process(job: ResourcePackBuildJob): Promise<void> {
    const build = await this.builds.claim(
      job.buildId,
      job.attempt,
      resourcePackLeaseSeconds(),
    );
    if (!build) {
      const current = await this.builds.findById(job.buildId);
      if (current?.status === "succeeded" && current.artifactId) {
        await this.acquisitions.linkArtifactForBuild(
          current.id,
          current.artifactId,
        );
        return;
      }
      if (
        current?.status === "running" &&
        current.attemptCount < current.maxAttempts
      ) {
        throw new Error("resource-pack build lease is still active");
      }
      return;
    }
    let settle!: () => void;
    const run: InFlightBuild = {
      build,
      startedAt: performance.now(),
      tenantId: build.tenantId,
      attempt: build.attemptCount,
      settled: new Promise<void>((resolve) => (settle = resolve)),
      abort: new AbortController(),
      released: false,
    };
    this.inFlight.set(build.id, run);
    try {
      await this.build(build, job, run);
    } finally {
      if (this.inFlight.get(build.id) === run) this.inFlight.delete(build.id);
      settle();
    }
  }

  private async build(
    build: ResourcePackBuild,
    job: ResourcePackBuildJob,
    run: InFlightBuild,
  ): Promise<void> {
    const startedAt = run.startedAt;
    this.logger.log({
      event: "resource_pack.build_started",
      buildId: build.id,
      target: build.exactTarget,
      attempt: build.attemptCount,
      queueLatencyMs: Number.isFinite(job.enqueuedAtEpochMs)
        ? Math.max(0, Date.now() - job.enqueuedAtEpochMs)
        : undefined,
      inputBytes: [
        ...build.buildInput.assets,
        ...build.buildInput.contributions,
        ...(build.buildInput.gesture?.sources ?? []),
      ].reduce((total, source) => total + source.sizeBytes, 0),
    });
    try {
      // Passed straight through, so up to 256 MB of sources is collectable once the compiler has
      // staged them, rather than held through verification and publication.
      const result = await this.compiler.compile(
        build.buildInput,
        await this.readSources(build.buildInput, build.tenantId),
        run.abort.signal,
      );
      verifyCompilerResult(build.buildInput, result.artifact, result.bytes);
      assertWithinPlanLimit(build.maxArtifactBytes, result.bytes.length);
      // In parallel: the Bedrock Pack adds no wait beyond the slower of the two uploads.
      const [stored, bedrock] = await Promise.all([
        this.storage.publish(result.bytes, result.artifact),
        this.publishBedrock(build, result),
      ]);
      const artifact = await this.artifacts.findOrCreate({
        ...result.artifact,
        ...stored,
      });
      if (run.released) return this.logReleased(build);
      const accepted = await this.builds.succeed({
        id: build.id,
        attempt: build.attemptCount,
        artifactId: artifact.id,
        bedrockArtifactId: bedrock?.artifactId ?? null,
        bedrockOutcome: bedrock?.outcome ?? null,
      });
      if (!accepted)
        this.logger.warn({
          event: "resource_pack.stale_success",
          buildId: build.id,
          target: build.exactTarget,
        });
      if (accepted) {
        await this.acquisitions.linkArtifactForBuild(build.id, artifact.id);
        this.logger.log({
          event: "resource_pack.build_succeeded",
          buildId: build.id,
          target: build.exactTarget,
          attempt: build.attemptCount,
          durationMs: Math.max(0, performance.now() - startedAt),
          outputBytes: result.bytes.length,
          artifactSha256: artifact.artifactSha256,
        });
      }
    } catch (error) {
      if (run.released) return this.logReleased(build);
      await this.settleFailure(build, error, startedAt);
    }
  }

  /**
   * The Bedrock Pack of a Bedrock build. A publish error retries the whole build while attempts
   * remain, like any transient failure; on the last attempt it is recorded and the Java pack
   * succeeds without it (ADR-0152 §5).
   */
  private async publishBedrock(
    build: ResourcePackBuild,
    result: ResourcePackCompilerResult,
  ): Promise<{ artifactId: string | null; outcome: ResourcePackBedrockOutcome } | null> {
    const output = verifiedBedrockOutput(build.buildInput, result.artifact, result.bedrock);
    if (!output) return null;
    const { pack, ...outcome } = output;
    if (!pack || !result.bedrock) return { artifactId: null, outcome };
    try {
      const stored = await this.storage.publishBedrock(result.bedrock, build.exactTarget, pack);
      const artifact = await this.bedrockArtifacts.findOrCreate({ ...pack, ...stored, exactTarget: build.exactTarget });
      return { artifactId: artifact.id, outcome };
    } catch (error) {
      if (build.attemptCount < build.maxAttempts) throw error;
      this.logger.warn({
        event: "resource_pack.bedrock_publish_failed",
        buildId: build.id,
        target: build.exactTarget,
        error: error instanceof Error ? error.message : String(error),
      });
      return { artifactId: null, outcome: { ...outcome, failure: "The Bedrock Pack could not be published." } };
    }
  }

  /** Retries a transient failure while attempts remain; otherwise fails the build. */
  private async settleFailure(
    build: ResourcePackBuild,
    error: unknown,
    startedAt: number,
  ): Promise<void> {
    const failure = classifyResourcePackBuildFailure(error);
    if (failure.retryable && build.attemptCount < build.maxAttempts) {
      const requeued = await this.builds.requeueTransientFailure({
        id: build.id,
        attempt: build.attemptCount,
        diagnostics: failure.diagnostics,
      });
      if (requeued) {
        try {
          await this.queue.enqueue({
            tenantId: build.tenantId,
            buildId: build.id,
            attempt: build.attemptCount,
            enqueuedAtEpochMs: Date.now(),
          });
        } catch (enqueueError) {
          this.logger.error({
            event: "resource_pack.retry_enqueue_failed",
            buildId: build.id,
            target: build.exactTarget,
            err: enqueueError,
          });
        }
        return;
      }
    }
    const failed = await this.builds.fail({
      id: build.id,
      attempt: build.attemptCount,
      code: failure.code,
      diagnostics: failure.diagnostics,
    });
    if (!failed) {
      const current = await this.builds.findById(build.id);
      if (current?.status === "succeeded" && current.artifactId) throw error;
    } else if (!buildRetryable({ status: "failed", failureCode: failure.code, attemptCount: build.attemptCount, maxAttempts: build.maxAttempts })) {
      // Failed for good: the deliveries waiting on this pack fail with its reason instead of
      // waiting forever. A retryable failure keeps them waiting for the tenant's retry; the
      // reconciler's sweep repairs a crash between the two writes.
      await this.acquisitions.failDeliveriesWaitingOnBuild(build.id, {
        code: failure.code,
        message: buildFailureMessage({ failureCode: failure.code, diagnostics: failure.diagnostics }),
      });
    }
    this.logger.warn({
      event: "resource_pack.build_failed",
      buildId: build.id,
      target: build.exactTarget,
      code: failure.code,
      durationMs: Math.max(0, performance.now() - startedAt),
    });
  }

  /** A build handed back at shutdown belongs to whichever worker claims it next. */
  private logReleased(build: ResourcePackBuild): void {
    this.logger.warn({
      event: "resource_pack.released_run_discarded",
      buildId: build.id,
      target: build.exactTarget,
    });
  }

  private async readSources(input: ResourcePackBuildInput, tenantId: string) {
    if (input.assets.some(asset => asset.sourceKey !== tenantAssetKey(tenantId, asset.sha256))
      || input.contributions.some(entry => entry.sourceKey.length > 512 || !MODULE_PACK_CONTRIBUTION_KEY.test(entry.sourceKey))
      || input.gesture?.sources.some(entry => entry.sourceKey !== `gesture-sources/v1/${entry.sha256}.zip`)) {
      throw new ResourcePackBuildFailure("source.scope", "sources", "Source outside the captured workspace");
    }
    const sources = new Map<string, Buffer>();
    let remaining = RESOURCE_PACK_LIMITS.aggregateInputBytes;
    for (const entry of [
      ...input.assets,
      ...input.contributions,
      // One retained private bundle per Bundled Gesture Catalog clip.
      ...(input.gesture?.sources ?? []),
    ]) {
      if (sources.has(entry.sha256)) continue;
      if (entry.sizeBytes > remaining) throw new ResourcePackBuildFailure("source.size", "sources", "Aggregate input budget exceeded");
      const bytes = await this.source.read(entry.sourceKey, entry.sizeBytes);
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      if (bytes.length !== entry.sizeBytes || sha256 !== entry.sha256) {
        throw new ResourcePackBuildFailure(
          "source.integrity",
          entry.sourceKey,
          "source bytes do not match captured metadata",
        );
      }
      sources.set(entry.sha256, bytes);
      remaining -= bytes.length;
    }
    return sources;
  }
}

interface InFlightBuild {
  build: ResourcePackBuild;
  /** `performance.now()` at the claim. */
  startedAt: number;
  tenantId: string;
  attempt: number;
  settled: Promise<void>;
  /** Stops the compile when the build is handed back at shutdown. */
  abort: AbortController;
  /** Set before the release: from then on this run writes nothing to the build. */
  released: boolean;
}

/**
 * The plan's `resource-pack.max-bytes` the publication stored on the build (Sprint 148). A built
 * pack above it is a final, explained failure: retrying compiles the same bytes.
 */
function assertWithinPlanLimit(maxArtifactBytes: string | null, sizeBytes: number): void {
  if (maxArtifactBytes === null || sizeBytes <= Number(maxArtifactBytes)) return;
  throw new ResourcePackBuildFailure(
    PLAN_SIZE_FAILURE,
    "artifact",
    `The compiled resource pack is ${formatPackMegabytes(sizeBytes)} MB, over the ` +
      `${formatPackMegabytes(Number(maxArtifactBytes))} MB limit of the workspace's plan. ` +
      "Make it smaller or move to a plan with a higher limit, then publish again.",
  );
}

/**
 * How long one job may hold a worker slot, claim included. Below the running lease by default, so
 * the worker requeues its own overdue build before the reconciler reclaims the lease. A healthy
 * build takes seconds; the compiler alone is bounded far lower (RESOURCE_PACK_COMPILER_TIMEOUT_MS).
 */
export function resourcePackBuildDeadlineSeconds(): number {
  const lease = resourcePackLeaseSeconds();
  const value = Number(
    process.env.RESOURCE_PACK_BUILD_DEADLINE_SECONDS || Math.max(30, lease - 60),
  );
  if (!Number.isSafeInteger(value) || value < 1 || value >= lease) {
    throw new Error(
      "RESOURCE_PACK_BUILD_DEADLINE_SECONDS must be at least 1 and below RESOURCE_PACK_RUNNING_LEASE_SECONDS",
    );
  }
  return value;
}

/**
 * How long a stopping worker lets its builds finish before releasing them. Keep the pod's
 * `terminationGracePeriodSeconds` above it, or the kill lands before the release.
 */
function resourcePackShutdownGraceSeconds(): number {
  const value = Number(process.env.RESOURCE_PACK_SHUTDOWN_GRACE_SECONDS || 20);
  if (!Number.isSafeInteger(value) || value < 0 || value > 600) {
    throw new Error(
      "RESOURCE_PACK_SHUTDOWN_GRACE_SECONDS must be between 0 and 600",
    );
  }
  return value;
}
