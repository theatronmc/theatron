import { Injectable } from "@nestjs/common";
import { CUSTOM_ITEM_NAMESPACE, type ContentDefinitionDocument } from "@apeyron-engineering/shared-types";
import { S3Service } from "../../S3_MODULE/services/s3.service.ts";
import { TenantContextService } from "../../TENANCY_MODULE/context/tenant-context.service.ts";
import { isUniqueViolation } from "../../shared/pg-errors.ts";
import type { ContentDefinition } from "../database/entities/content-definition.entity.ts";
import { AssetRepository } from "../database/repositories/asset.repository.ts";
import { ContentDefinitionRepository } from "../database/repositories/content-definition.repository.ts";
import { ItemKeyReservationRepository } from "../database/repositories/item-key-reservation.repository.ts";
import { ContentKindRegistry } from "../schemas/content-kind.registry.ts";
import { tenantAssetKey } from "../domain/asset-storage.ts";
import { rewriteItemKey, splitCopyRecipes } from "../domain/official-copy.ts";

interface CopyAsset {
  hash: string;
  sourceKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
}

export interface OfficialItemCopy {
  versionId: string;
  slug: string;
  body: Omit<ContentDefinitionDocument, "id">;
  assets: readonly CopyAsset[];
  productVersionId: string;
  sourceRef: string;
}

@Injectable()
export class ItemProductCopyService {
  constructor(
    private readonly tenantCtx: TenantContextService,
    private readonly definitions: ContentDefinitionRepository,
    private readonly assets: AssetRepository,
    private readonly itemKeys: ItemKeyReservationRepository,
    private readonly kinds: ContentKindRegistry,
    private readonly s3: S3Service,
  ) {}

  async install(input: OfficialItemCopy): Promise<ContentDefinition> {
    const copied = await this.definitions.findOneBy({ originSourceRef: input.sourceRef });
    if (copied) return copied;
    for (const asset of input.assets) await this.copyAsset(asset);
    const platformItemKey = `${CUSTOM_ITEM_NAMESPACE}:${input.slug}`;
    const body = input.body;
    const { kept, dropped } = splitCopyRecipes(body.recipes ?? []);
    const { row } = await this.itemKeys.createAllocatedDefinition(
      input.slug,
      (key) => ({
        label: body.presentation.name,
        schemaVersion: this.kinds.get("item").schemaVersion,
        body: this.kinds.validate("item", rewriteItemKey({ ...body, recipes: kept, id: key }, platformItemKey, key)),
        authoringMetadata: dropped.length ? { droppedRecipes: dropped } : {},
      }),
      { origin: { productVersionId: input.productVersionId, sourceRef: input.sourceRef }, officialCopy: { versionId: input.versionId } },
    );
    return row;
  }

  private async copyAsset(asset: CopyAsset): Promise<void> {
    if (await this.assets.findByHash(asset.hash)) return;
    const storageKey = tenantAssetKey(this.tenantCtx.requireTenantId(), asset.hash);
    await this.s3.copy(asset.sourceKey, storageKey);
    try {
      await this.assets.save({ hash: asset.hash, filename: asset.filename, contentType: asset.contentType, sizeBytes: String(asset.sizeBytes), storageKey });
    } catch (error) {
      // The tenant uploaded the same bytes meanwhile: one asset per hash, and it is there.
      if (!isUniqueViolation(error)) throw error;
    }
  }
}
