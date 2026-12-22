import type { Provider } from "@nestjs/common";
import { AcquiredDeploymentRepository } from "engine/modules/authoring/database/repositories/acquired-deployment.repository.ts";
import { BedrockPackArtifactRepository } from "engine/modules/authoring/database/repositories/bedrock-pack-artifact.repository.ts";
import { ResourcePackArtifactRepository } from "engine/modules/authoring/database/repositories/resource-pack-artifact.repository.ts";
import { ResourcePackBuildRepository } from "engine/modules/authoring/database/repositories/resource-pack-build.repository.ts";
import {
  BedrockPackArtifacts,
  BuildDeliveryOutcomes,
  ResourcePackArtifacts,
  ResourcePackBuildLedger,
} from "engine/modules/authoring/ports/resource-pack-build-ledger.ts";

/**
 * The resource pack build ledger: its four repositories and the ports bound to them. The authoring
 * module and the resource pack worker both provide it, so the two always bind the same ports.
 */
export const resourcePackLedgerProviders: Provider[] = [
  ResourcePackBuildRepository,
  ResourcePackArtifactRepository,
  BedrockPackArtifactRepository,
  AcquiredDeploymentRepository,
  { provide: ResourcePackBuildLedger, useExisting: ResourcePackBuildRepository },
  { provide: ResourcePackArtifacts, useExisting: ResourcePackArtifactRepository },
  { provide: BedrockPackArtifacts, useExisting: BedrockPackArtifactRepository },
  { provide: BuildDeliveryOutcomes, useExisting: AcquiredDeploymentRepository },
];
