import type { EntityManager } from "typeorm";
import type {
  PublicationState,
  ResourcePackArtifact,
  ResourcePackBedrockPack,
  ResourcePackDiagnostic,
  ResourcePackExactTarget,
} from "@apeyron-engineering/shared-types";
import type { BedrockPackArtifactEntity } from "engine/modules/authoring/database/entities/bedrock-pack-artifact.entity.ts";
import type { ResourcePackArtifactEntity } from "engine/modules/authoring/database/entities/resource-pack-artifact.entity.ts";
import type { ResourcePackBuild } from "engine/modules/authoring/database/entities/resource-pack-build.entity.ts";

export type NewResourcePackArtifact = ResourcePackArtifact & { objectKey: string; publicUrl: string };

export type PublishedBedrockPack = ResourcePackBedrockPack & {
  exactTarget: ResourcePackExactTarget;
  packObjectKey: string;
  packPublicUrl: string;
  mappingsObjectKey: string;
  mappingsPublicUrl: string;
};

/**
 * The ledger of resource pack builds: claiming a queued build, recording how it ended, retrying it,
 * and the sweeps that repair builds a worker left half done. Every call runs in the caller's tenant
 * frame, except the reconciliation reads, which need a system frame.
 */
export abstract class ResourcePackBuildLedger {
  /** Takes the queued build for attempt `expectedAttempt`, or a running one that went stale. `null` when it is not claimable. */
  abstract claim(id: string, expectedAttempt: number, staleAfterSeconds: number): Promise<ResourcePackBuild | null>;
  /** Records the failure of attempt `attempt`. False when the build moved on meanwhile. */
  abstract fail(input: {
    id: string;
    attempt: number;
    code: string;
    diagnostics: ResourcePackDiagnostic[];
  }): Promise<boolean>;
  abstract findById(id: string): Promise<ResourcePackBuild | null>;
  abstract listForServer(serverId: string): Promise<ResourcePackBuild[]>;
  /** The queued builds across tenants, for the reconciler to enqueue again. */
  abstract listPendingForReconciliation(
    limit?: number,
  ): Promise<Array<Pick<ResourcePackBuild, "id" | "tenantId" | "attemptCount">>>;
  /** Requeues the running builds whose lease expired. The number of builds requeued. */
  abstract recoverStaleRunningForReconciliation(staleAfterSeconds: number): Promise<number>;
  /** Fails the stale running builds that used every attempt. The targets whose builds failed. */
  abstract failExhaustedStaleRunningForReconciliation(staleAfterSeconds: number): Promise<ResourcePackExactTarget[]>;
  /** Puts an interrupted attempt back in the queue. False when the build moved on meanwhile. */
  abstract releaseInterrupted(input: { id: string; attempt: number }): Promise<boolean>;
  /** Puts a build that failed for a transient reason back in the queue. False when it moved on meanwhile. */
  abstract requeueTransientFailure(input: {
    id: string;
    attempt: number;
    diagnostics: ResourcePackDiagnostic[];
  }): Promise<boolean>;
  /** Queues a failed build again after `verifyBaseline` accepts the publication state it ran against. */
  abstract retry(
    id: string,
    verifyBaseline: (state: PublicationState, manager: EntityManager) => Promise<void>,
  ): Promise<ResourcePackBuild>;
  /** Records the success of attempt `attempt` with its artifacts. False when the build moved on meanwhile. */
  abstract succeed(input: {
    id: string;
    attempt: number;
    artifactId: string;
    bedrockArtifactId: string | null;
    bedrockOutcome: ResourcePackBuild["bedrockOutcome"];
  }): Promise<boolean>;
  /** Runs `work` only if no other process is reconciling. `null` when another one is. */
  abstract withReconciliationLock<T>(work: () => Promise<T>): Promise<T | null>;
}

/** The stored Java resource pack files a build produced, one per exact target and content hash. */
export abstract class ResourcePackArtifacts {
  abstract findOrCreate(input: NewResourcePackArtifact): Promise<ResourcePackArtifactEntity>;
}

/** The stored Bedrock pack and mappings a build produced, one per exact target and content hash. */
export abstract class BedrockPackArtifacts {
  abstract findOrCreate(input: PublishedBedrockPack): Promise<BedrockPackArtifactEntity>;
}

/**
 * What a finished or failed build does to the deployments waiting on it: link the artifact, or fail
 * the deliveries that can never be served. The two sweeps repair a worker that died in between.
 */
export abstract class BuildDeliveryOutcomes {
  /** Fails the deliveries of builds that failed, in every tenant. The number of deliveries failed. */
  abstract failDeliveriesOfFailedBuildsAcrossTenants(): Promise<number>;
  /** Fails the deliveries that waited on `buildId`. The number of deliveries failed. */
  abstract failDeliveriesWaitingOnBuild(buildId: string, lastError: { code: string; message: string }): Promise<number>;
  /** Links `artifactId` to the deliveries that waited on `buildId`. The number of deliveries linked. */
  abstract linkArtifactForBuild(buildId: string, artifactId: string): Promise<number>;
  /** Links the artifacts of succeeded builds whose deliveries were left unlinked, in every tenant. */
  abstract repairSucceededArtifactLinksAcrossTenants(): Promise<number>;
}
