import type { EntityManager } from "typeorm";
import type { CatalogLocks } from "../domain/catalog-locks.ts";

export const CATALOG_ACCESS = Symbol("CATALOG_ACCESS");

export interface CatalogAccess {
  readonly previewUnavailableSkins: boolean;
  /** A null workspace has no holdings. Publication always supplies a workspace. */
  locksFor(tenantId: string | null, manager?: EntityManager): Promise<CatalogLocks>;
}
