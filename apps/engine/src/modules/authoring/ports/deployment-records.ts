import type { AcquiredDeployment } from "engine/modules/authoring/database/entities/acquired-deployment.entity.ts";
import type { Asset } from "engine/modules/authoring/database/entities/asset.entity.ts";
import type {
  DeploymentDelivery,
  DeploymentDeliveryStatus,
} from "engine/modules/authoring/database/entities/deployment-delivery.entity.ts";
import type { RuntimeSnapshot } from "engine/modules/authoring/database/entities/runtime-snapshot.entity.ts";

/** The acquired deployments of the current workspace, read by id or by what their deliveries are doing. */
export abstract class AcquiredDeployments {
  abstract findById(id: string): Promise<AcquiredDeployment | null>;
  /** The newest deployment on the server with a delivery in one of `statuses`. */
  abstract findLatestByDeliveryStatuses(
    serverId: string,
    statuses: DeploymentDeliveryStatus[],
    excludingAcquisitionId?: string,
  ): Promise<AcquiredDeployment | null>;
}

/** The deliveries of acquired deployments to a server. */
export abstract class DeploymentDeliveries {
  abstract findOnServer(id: string, serverId: string): Promise<DeploymentDelivery | null>;
}

/** The runtime snapshots, content-addressed and shared by every workspace. */
export abstract class RuntimeSnapshots {
  abstract findByContentHash(contentHash: string): Promise<RuntimeSnapshot | null>;
}

/** The assets the current workspace stored, content-addressed. */
export abstract class StoredAssets {
  abstract findByHash(hash: string): Promise<Asset | null>;
}
