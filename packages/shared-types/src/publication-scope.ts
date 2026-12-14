import type { ItemMechanicReview } from "./item-mechanic-review";
/**
 * The smallest coherent slice that may be accepted on its own.
 * `all` remains the backwards-compatible aggregate publication mode.
 */
export const PUBLICATION_SCOPE = {
  ALL: "all",
  RESOURCE_PACK: "resource-pack",
} as const;

export type PublicationScope =
  (typeof PUBLICATION_SCOPE)[keyof typeof PUBLICATION_SCOPE];

export const PUBLICATION_SCOPES = Object.values(PUBLICATION_SCOPE) as readonly PublicationScope[];

export interface PublicationSlice {
  scope: PublicationScope;
  sourceHash: string;
  /** Frozen runtime membership used by a successor merge; absent on legacy state. */
  runtimeResourceKeys?: string[];
  runtimeAssetHashes?: string[];
  requiredCapabilities?: string[];
  presentationInputHash?: string;
}

export interface PublicationCatalog {
  items: Array<{ key: string; versionId: string }>;
  skinKeys: string[];
  clipIds: string[];
}

export interface PublicationState {
  /** References retained by a pack-only successor. Older publications may lack this field. */
  catalog?: PublicationCatalog;
  /** Frozen creator-facing Item evidence; never sent to the runtime. */
  itemMechanicReview?: ItemMechanicReview;
  version: 1;
  slices: Record<string, PublicationSlice>;
}
