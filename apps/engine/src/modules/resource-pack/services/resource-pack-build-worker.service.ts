import {
  BuildDeliveryOutcomes,
  BedrockPackArtifacts,
  buildFailureMessage,
  buildRetryable,
  PLAN_SIZE_FAILURE,
  ResourcePackArtifacts,
  type ResourcePackBuild,
  ResourcePackBuildLedger,
  tenantAssetKey,
} from "engine/modules/authoring";
import { createHash } from "node:crypto";
import {
  MODULE_PACK_CONTRIBUTION_KEY,
  formatPackMegabytes,
  RESOURCE_PACK_LIMITS,
  type ResourcePackBedrockOutcome,
  type ResourcePackBuildInput,
} from "@apeyron-engineering/shared-types";
import { BeforeApplicationShutdown, Inject, Injectable, Logger } from "@nestjs/common";
import { TenantContextService } from "engine/modules/tenancy";
import {
  RESOURCE_PACK_ARTIFACT_STORAGE,
  type ResourcePackArtifactStorage,
} from "engine/modules/resource-pack/ports/resource-pack-artifact-storage.port.ts";
import {
  RESOURCE_PACK_BUILD_QUEUE,
  type ResourcePackBuildJob,
  type ResourcePackBuildQueue,
} from "engine/modules/resource-pack/ports/resource-pack-build-queue.port.ts";
import {
  RESOURCE_PACK_COMPILER,
  type ResourcePackCompiler,
  type ResourcePackCompilerResult,
} from "engine/modules/resource-pack/ports/resource-pack-compiler.port.ts";
import {
  RESOURCE_PACK_SOURCE,
  type ResourcePackSource,
} from "engine/modules/resource-pack/ports/resource-pack-source.port.ts";
import {
  ResourcePackBuildDeadlineExceeded,
  ResourcePackBuildFailure,
  classifyResourcePackBuildFailure,
  verifiedBedrockOutput,
  verifyCompilerResult,
} from "./resource-pack-build-verification.ts";
import {
  resourcePackBuildDeadlineSeconds,
  resourcePackLeaseSeconds,
  resourcePackShutdownGraceSeconds,
} from "engine/shared/environment/resource-pack.ts";

@Injectable()
export class ResourcePackBuildWorkerService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(ResourcePackBuildWorkerService.name);
  private readonly inFlight = new Map<string, InFlightBuild>();

  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly builds: ResourcePackBuildLedger,
    private readonly artifacts: ResourcePackArtifacts,
    private readonly bedrockArtifacts: BedrockPackArtifacts,
    private readonly acquisitions: BuildDeliveryOutcomes,
    @Inject(RESOURCE_PACK_BUILD_QUEUE)
    private readonly queue: ResourcePackBuildQueue,
    @Inject(RESOURCE_PACK_SOURCE) private readonly source: ResourcePackSource,
    @Inject(RESOURCE_PACK_COMPILER)
    private readonly compiler: ResourcePackCompiler,
    @Inject(RESOURCE_PACK_ARTIFACT_STORAGE)
    private readonly storage: ResourcePackArtifactStorage,
  ) {}

  handle(job: ResourcePackBuildJob): Promise<void> {
    return this.tenantContext.runAs(job.tenantId, undefined, () => this.processWithinDeadline(job));
  }

  private async processWithinDeadline(job: ResourcePackBuildJob): Promise<void> {
    const deadlineSeconds = resourcePackBuildDeadlineSeconds(resourcePackLeaseSeconds());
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
      throw new Error(`resource-pack job exceeded its ${deadlineSeconds}s deadline before claiming its build`);
    }
    run.released = true;
    run.abort.abort();
    this.inFlight.delete(job.buildId);
    await this.settleFailure(run.build, new ResourcePackBuildDeadlineExceeded(deadlineSeconds), run.startedAt);
  }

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
    const build = await this.builds.claim(job.buildId, job.attempt, resourcePackLeaseSeconds());
    if (!build) {
      const current = await this.builds.findById(job.buildId);
      if (current?.status === "succeeded" && current.artifactId) {
        await this.acquisitions.linkArtifactForBuild(current.id, current.artifactId);
        return;
      }
      if (current?.status === "running" && current.attemptCount < current.maxAttempts) {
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

  private async build(build: ResourcePackBuild, job: ResourcePackBuildJob, run: InFlightBuild): Promise<void> {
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
      const result = await this.compiler.compile(
        build.buildInput,
        await this.readSources(build.buildInput, build.tenantId),
        run.abort.signal,
      );
      verifyCompilerResult(build.buildInput, result.artifact, result.bytes);
      assertWithinPlanLimit(build.maxArtifactBytes, result.bytes.length);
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

  private async settleFailure(build: ResourcePackBuild, error: unknown, startedAt: number): Promise<void> {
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
    } else if (
      !buildRetryable({
        status: "failed",
        failureCode: failure.code,
        attemptCount: build.attemptCount,
        maxAttempts: build.maxAttempts,
      })
    ) {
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

  private logReleased(build: ResourcePackBuild): void {
    this.logger.warn({
      event: "resource_pack.released_run_discarded",
      buildId: build.id,
      target: build.exactTarget,
    });
  }

  private async readSources(input: ResourcePackBuildInput, tenantId: string) {
    if (
      input.assets.some((asset) => asset.sourceKey !== tenantAssetKey(tenantId, asset.sha256)) ||
      input.contributions.some(
        (entry) => entry.sourceKey.length > 512 || !MODULE_PACK_CONTRIBUTION_KEY.test(entry.sourceKey),
      ) ||
      input.gesture?.sources.some((entry) => entry.sourceKey !== `gesture-sources/v1/${entry.sha256}.zip`)
    ) {
      throw new ResourcePackBuildFailure("source.scope", "sources", "Source outside the captured workspace");
    }
    const sources = new Map<string, Buffer>();
    let remaining = RESOURCE_PACK_LIMITS.aggregateInputBytes;
    for (const entry of [...input.assets, ...input.contributions, ...(input.gesture?.sources ?? [])]) {
      if (sources.has(entry.sha256)) continue;
      if (entry.sizeBytes > remaining)
        throw new ResourcePackBuildFailure("source.size", "sources", "Aggregate input budget exceeded");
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
  startedAt: number;
  tenantId: string;
  attempt: number;
  settled: Promise<void>;
  abort: AbortController;
  released: boolean;
}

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
