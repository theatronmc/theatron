export const RESOURCE_PACK_BUILD_QUEUE = Symbol("RESOURCE_PACK_BUILD_QUEUE");

export interface ResourcePackBuildJob {
  tenantId: string;
  buildId: string;
  attempt: number;
  enqueuedAtEpochMs: number;
}

export interface ResourcePackBuildQueue {
  enqueue(job: ResourcePackBuildJob): Promise<void>;
}
