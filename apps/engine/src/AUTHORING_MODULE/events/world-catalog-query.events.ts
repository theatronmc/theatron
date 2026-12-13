import type { WorldCatalog } from "@apeyron-engineering/shared-types";

export const WORLD_CATALOG_REQUESTED = "authoring.world-catalog.requested";

export interface WorldCatalogRequestedEvent {
  serverId: string;
}

export type WorldCatalogRequestedResult = WorldCatalog | null;
