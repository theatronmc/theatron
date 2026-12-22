import type { AuthoringResourceDiagnostic, PublicationCatalog } from "@apeyron-engineering/shared-types";
import type { EntityManager } from "typeorm";
import type { CatalogLocks } from "engine/modules/authoring/domain/catalog-locks.ts";

export const CATALOG_ACCESS = Symbol("CATALOG_ACCESS");

export interface CatalogAccess {
  readonly previewUnavailableSkins: boolean;
  publicationDiagnostics?(
    tenantId: string,
    catalog: PublicationCatalog | null,
    manager?: EntityManager,
  ): Promise<AuthoringResourceDiagnostic[]>;
  locksFor(tenantId: string | null, manager?: EntityManager): Promise<CatalogLocks>;
}
