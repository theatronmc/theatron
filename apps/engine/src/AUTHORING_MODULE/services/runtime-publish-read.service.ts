import { Injectable, NotFoundException } from "@nestjs/common";
import { PUBLICATION_SCOPE, type RuntimeSnapshotManifest } from "@apeyron-engineering/shared-types";
import { ServerRepository } from "../../CORE_MODULE/database/repositories/server.repository.ts";
import { AcquiredDeployment } from "../database/entities/acquired-deployment.entity.ts";
import { DeploymentDelivery } from "../database/entities/deployment-delivery.entity.ts";
import { AcquiredDeploymentRepository } from "../database/repositories/acquired-deployment.repository.ts";
import { ServerCompositionRepository } from "../database/repositories/server-composition.repository.ts";
import { PublishCaptureService } from "./publish-capture.service.ts";
import type { PublicationHistoryQueryDto } from "../dtos/runtime-publish.dto.ts";
import { buildFailureMessage } from "../domain/resource-pack-build-failure.ts";

@Injectable()
export class RuntimePublishReadService {
  constructor(
    private readonly servers: ServerRepository,
    private readonly acquisitions: AcquiredDeploymentRepository,
    private readonly compositions: ServerCompositionRepository,
    private readonly capture: PublishCaptureService,
  ) {}

  async current(serverId: string) {
    await this.assertServer(serverId);
    const deployment = await this.acquisitions.findLatestByServer(serverId);
    const active = await this.acquisitions.findActiveByServer(serverId);
    if (!deployment) {
      return {
        publication: { status: "never_published" },
        runtime: {
          status: active ? "applied" : "not_applied",
          activeDeploymentId: active?.id ?? null,
        },
        delivery: null,
        runtimeSnapshot: null,
      };
    }

    const currentSourceHash = await this.currentSourceHash(serverId, deployment.publicationScope);
    const acceptedSourceHash = deployment.publicationScope === PUBLICATION_SCOPE.RESOURCE_PACK
      ? deployment.publicationState.slices[PUBLICATION_SCOPE.RESOURCE_PACK]?.sourceHash ?? deployment.sourceHash
      : deployment.sourceHash;
    const superseded =
      currentSourceHash !== null && currentSourceHash !== acceptedSourceHash;

    return {
      publication: { status: superseded ? "superseded" : "accepted" },
      runtime: {
        status: active ? "applied" : "not_applied",
        activeDeploymentId: active?.id ?? null,
      },
      ...publicDeployment(deployment),
    };
  }

  async history(serverId: string, query: PublicationHistoryQueryDto) {
    await this.assertServer(serverId);
    const deployments = await this.acquisitions.findHistoryByServer(
      serverId,
      query.limit + 1,
      query.offset,
    );
    const hasMore = deployments.length > query.limit;
    return {
      items: deployments
        .slice(0, query.limit)
        .map((deployment, index) =>
          publicHistoryItem(deployment, query.offset === 0 && index === 0),
        ),
      nextOffset: hasMore ? query.offset + query.limit : null,
    };
  }

  private async assertServer(serverId: string): Promise<void> {
    if (!(await this.servers.findById(serverId)))
      throw new NotFoundException("Server not found");
  }

  private async currentSourceHash(serverId: string, scope: AcquiredDeployment["publicationScope"]): Promise<string | null> {
    const composition = await this.compositions.findByServerId(serverId);
    if (!composition) return null;
    const candidate = await this.capture.capture(composition.id);
    return scope === PUBLICATION_SCOPE.RESOURCE_PACK
      ? candidate.publicationSlices?.find((slice) => slice.scope === PUBLICATION_SCOPE.RESOURCE_PACK)?.sourceHash ?? null
      : candidate.sourceHash;
  }
}

function publicHistoryItem(
  deployment: AcquiredDeployment,
  latestPublication = false,
) {
  const delivery = latestDelivery(deployment.deliveries);
  return {
    publicationId: deployment.id,
    publishedAt: deployment.createdAt.toISOString(),
    actor: {
      kind: deployment.actorKind,
      displayName: deployment.actorDisplayName,
    },
    message: deployment.publicationMessage,
    scope: deployment.publicationScope,
    counts: deployment.reviewCounts,
    // Retrying a delivery cannot help a pack whose build failed: the publish route refuses it too.
    retryable: latestPublication && delivery?.status === "failed" && deployment.resourcePackBuild?.status !== "failed",
    delivery: delivery
      ? {
          status: delivery.status,
          updatedAt: delivery.updatedAt.toISOString(),
          lastError: delivery.lastError
            ? simplifyLastError(delivery.lastError)
            : null,
        }
      : null,
  };
}

function publicDeployment(deployment: AcquiredDeployment) {
  const snapshot = deployment.runtimeSnapshot;
  const delivery = latestDelivery(deployment.deliveries);
  return {
    publicationId: deployment.id,
    publishedAt: deployment.createdAt.toISOString(),
    sourceHash: deployment.sourceHash,
    scope: deployment.publicationScope,
    compilerVersion: deployment.compilerVersion,
    actor: {
      kind: deployment.actorKind,
      displayName: deployment.actorDisplayName,
    },
    message: deployment.publicationMessage,
    counts: deployment.reviewCounts,
    // The pack this publication waits on: a failed build is final, and says why (Sprint 148).
    resourcePack: deployment.resourcePackBuild
      ? {
          status: deployment.resourcePackBuild.status,
          failureCode: deployment.resourcePackBuild.failureCode,
          message: deployment.resourcePackBuild.status === "failed"
            ? buildFailureMessage(deployment.resourcePackBuild)
            : null,
        }
      : null,
    runtimeSnapshot: {
      contentHash: snapshot.contentHash,
      formatVersion: snapshot.formatVersion,
      resourceCount: snapshot.manifest.resources.length,
      requiredCapabilities: [...snapshot.manifest.requiredCapabilities],
      labels: resourceLabels(snapshot.manifest),
    },
    delivery: delivery
      ? {
          status: delivery.status,
          attemptCount: delivery.attemptCount,
          requestedAt: delivery.requestedAt.toISOString(),
          updatedAt: delivery.updatedAt.toISOString(),
          lastError: delivery.lastError
            ? simplifyLastError(delivery.lastError)
            : null,
        }
      : null,
  };
}

function latestDelivery(
  deliveries: DeploymentDelivery[],
): DeploymentDelivery | null {
  return (
    [...deliveries].sort(
      (a, b) => b.requestedAt.getTime() - a.requestedAt.getTime(),
    )[0] ?? null
  );
}

function resourceLabels(
  manifest: RuntimeSnapshotManifest,
): Array<{ kind: string; label: string }> {
  return manifest.resources
    .map((resource) => ({
      kind: resource.kind,
      label: resource.labels?.it ?? resource.labels?.en ?? resource.key,
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
}

function simplifyLastError(lastError: Record<string, unknown>): {
  message: string;
  code?: "server-restart-required";
} {
  return {
    ...(lastError.code === "server-restart-required"
      ? { code: "server-restart-required" as const }
      : {}),
    message:
      typeof lastError.message === "string"
        ? lastError.message
        : "Delivery failed.",
  };
}
