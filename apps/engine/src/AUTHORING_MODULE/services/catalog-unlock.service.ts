import { Inject, Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { GESTURE_CATALOG, type GestureClipAvailability } from "@apeyron-engineering/shared-types";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { NO_CATALOG_LOCKS, type CatalogLocks } from "../domain/catalog-locks.ts";
import { CATALOG_ACCESS, type CatalogAccess } from "../ports/catalog-access.port.ts";

@Injectable()
export class CatalogUnlockService {
  constructor(
    @Inject(CATALOG_ACCESS) private readonly access: CatalogAccess,
    private readonly ctx: TenantContextService,
  ) {}

  tenantLocks(manager?: EntityManager): Promise<CatalogLocks> {
    return this.access.locksFor(this.ctx.requireTenantId(), manager);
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
    return GESTURE_CATALOG.filter(entry => clips.get(entry.id)?.length !== 0).map((entry) => ({
      ...entry,
      lockedBy: (clips.get(entry.id) ?? []).map(({ productId, title }) => ({ productId, title })),
    }));
  }
}
