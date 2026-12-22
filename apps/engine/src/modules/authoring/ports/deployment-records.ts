import type { AcquiredDeployment } from "engine/modules/authoring/database/entities/acquired-deployment.entity.ts";
import type { Asset } from "engine/modules/authoring/database/entities/asset.entity.ts";
import type {
  DeploymentDelivery,
  DeploymentDeliveryStatus,
} from "engine/modules/authoring/database/entities/deployment-delivery.entity.ts";
import type { RuntimeSnapshot } from "engine/modules/authoring/database/entities/runtime-snapshot.entity.ts";

export abstract class AcquiredDeployments {
  abstract findById(id: string): Promise<AcquiredDeployment | null>;
  abstract findLatestByDeliveryStatuses(
    serverId: string,
    statuses: DeploymentDeliveryStatus[],
    excludingAcquisitionId?: string,
  ): Promise<AcquiredDeployment | null>;
}

export abstract class DeploymentDeliveries {
  abstract findOnServer(id: string, serverId: string): Promise<DeploymentDelivery | null>;
}

export abstract class RuntimeSnapshots {
  abstract findByContentHash(contentHash: string): Promise<RuntimeSnapshot | null>;
}

export abstract class StoredAssets {
  abstract findByHash(hash: string): Promise<Asset | null>;
}
