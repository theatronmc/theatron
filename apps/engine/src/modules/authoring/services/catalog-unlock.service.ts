import { Inject, Injectable, UnprocessableEntityException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { publicationCatalog, unownedCatalogDiagnostics } from "./runtime-compilation/catalog-unlocks.ts";
import {
  GESTURE_CATALOG,
  type GestureClipAvailability,
  type PublicationState,
  type PublishCaptureCandidate,
} from "@apeyron-engineering/shared-types";
import { TenantContextService } from "engine/modules/tenancy";
import { NO_CATALOG_LOCKS, type CatalogLocks } from "engine/modules/authoring/domain/catalog-locks.ts";
import { CATALOG_ACCESS, type CatalogAccess } from "engine/modules/authoring/ports/catalog-access.port.ts";

@Injectable()
export class CatalogUnlockService {
  constructor(
    @Inject(CATALOG_ACCESS) private readonly access: CatalogAccess,
    private readonly ctx: TenantContextService,
  ) {}

  tenantLocks(manager?: EntityManager): Promise<CatalogLocks> {
    return this.access.locksFor(this.ctx.requireTenantId(), manager);
  }

  references(candidate: PublishCaptureCandidate, clipIds: string[]) {
    return this.access.publicationDiagnostics ? publicationCatalog(candidate, clipIds) : undefined;
  }

  async draftDiagnostics(candidate: PublishCaptureCandidate, clipIds: string[], manager?: EntityManager) {
    const diagnostics = unownedCatalogDiagnostics(candidate, await this.tenantLocks(manager));
    if (this.access.publicationDiagnostics) {
      diagnostics.push(
        ...(await this.access.publicationDiagnostics(
          this.ctx.requireTenantId(),
          publicationCatalog(candidate, clipIds),
          manager,
        )),
      );
    }
    return diagnostics;
  }

  async baselineDiagnostics(state: PublicationState, manager?: EntityManager) {
    return (
      (await this.access.publicationDiagnostics?.(this.ctx.requireTenantId(), state.catalog ?? null, manager)) ?? []
    );
  }

  async assertBaseline(state: PublicationState, manager: EntityManager) {
    const diagnostics = await this.baselineDiagnostics(state, manager);
    if (diagnostics.length) {
      throw new UnprocessableEntityException({ message: diagnostics[0]?.message, diagnostics });
    }
  }

  browseLocks(): Promise<CatalogLocks> {
    if (this.access.previewUnavailableSkins && this.ctx.isPlatform()) return Promise.resolve(NO_CATALOG_LOCKS);
    return this.access.locksFor(this.ctx.getTenantId());
  }

  async canPreviewSkin(key: string): Promise<boolean> {
    if (this.access.previewUnavailableSkins) return true;
    const { skins } = await this.browseLocks();
    return skins.owned === null || skins.owned.has(key);
  }

  async gestureClips(): Promise<GestureClipAvailability[]> {
    const { clips } = await this.tenantLocks();
    return GESTURE_CATALOG.filter((entry) => clips.get(entry.id)?.length !== 0).map((entry) => ({
      ...entry,
      lockedBy: (clips.get(entry.id) ?? []).map(({ productId, title }) => ({ productId, title })),
    }));
  }
}
