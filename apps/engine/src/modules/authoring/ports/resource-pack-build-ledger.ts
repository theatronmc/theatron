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

export abstract class ResourcePackBuildLedger {
  abstract claim(id: string, expectedAttempt: number, staleAfterSeconds: number): Promise<ResourcePackBuild | null>;
  abstract fail(input: {
    id: string;
    attempt: number;
    code: string;
    diagnostics: ResourcePackDiagnostic[];
  }): Promise<boolean>;
  abstract findById(id: string): Promise<ResourcePackBuild | null>;
  abstract listForServer(serverId: string): Promise<ResourcePackBuild[]>;
  abstract listPendingForReconciliation(
    limit?: number,
  ): Promise<Array<Pick<ResourcePackBuild, "id" | "tenantId" | "attemptCount">>>;
  abstract recoverStaleRunningForReconciliation(staleAfterSeconds: number): Promise<number>;
  abstract failExhaustedStaleRunningForReconciliation(staleAfterSeconds: number): Promise<ResourcePackExactTarget[]>;
  abstract releaseInterrupted(input: { id: string; attempt: number }): Promise<boolean>;
  abstract requeueTransientFailure(input: {
    id: string;
    attempt: number;
    diagnostics: ResourcePackDiagnostic[];
  }): Promise<boolean>;
  abstract retry(
    id: string,
    verifyBaseline: (state: PublicationState, manager: EntityManager) => Promise<void>,
  ): Promise<ResourcePackBuild>;
  abstract succeed(input: {
    id: string;
    attempt: number;
    artifactId: string;
    bedrockArtifactId: string | null;
    bedrockOutcome: ResourcePackBuild["bedrockOutcome"];
  }): Promise<boolean>;
  abstract withReconciliationLock<T>(work: () => Promise<T>): Promise<T | null>;
}

export abstract class ResourcePackArtifacts {
  abstract findOrCreate(input: NewResourcePackArtifact): Promise<ResourcePackArtifactEntity>;
}

export abstract class BedrockPackArtifacts {
  abstract findOrCreate(input: PublishedBedrockPack): Promise<BedrockPackArtifactEntity>;
}

export abstract class BuildDeliveryOutcomes {
  abstract failDeliveriesOfFailedBuildsAcrossTenants(): Promise<number>;
  abstract failDeliveriesWaitingOnBuild(buildId: string, lastError: { code: string; message: string }): Promise<number>;
  abstract linkArtifactForBuild(buildId: string, artifactId: string): Promise<number>;
  abstract repairSucceededArtifactLinksAcrossTenants(): Promise<number>;
}
