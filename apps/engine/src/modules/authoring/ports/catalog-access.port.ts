import type { AuthoringResourceDiagnostic, PublicationCatalog } from "@apeyron-engineering/shared-types";
import type { EntityManager } from "typeorm";
import type { CatalogLocks } from "engine/modules/authoring/domain/catalog-locks.ts";

export const CATALOG_ACCESS = Symbol("CATALOG_ACCESS");

export interface CatalogAccess {
  readonly previewUnavailableSkins: boolean;
  /** A null catalog means the accepted publication predates reference tracking. */
  publicationDiagnostics?(
    tenantId: string,
    catalog: PublicationCatalog | null,
    manager?: EntityManager,
  ): Promise<AuthoringResourceDiagnostic[]>;
  /** A null workspace has no holdings. Publication always supplies a workspace. */
  locksFor(tenantId: string | null, manager?: EntityManager): Promise<CatalogLocks>;
}
