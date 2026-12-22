import { ConflictException, Injectable } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { CUSTOM_ITEM_NAMESPACE, type ContentDefinitionDocument } from "@apeyron-engineering/shared-types";
import { S3Service } from "engine/modules/s3";
import { TenantContextService } from "engine/modules/tenancy";
import { isUniqueViolation } from "engine/shared/pg-errors.ts";
import type { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import { AssetRepository } from "engine/modules/authoring/database/repositories/asset.repository.ts";
import { ContentDefinitionRepository } from "engine/modules/authoring/database/repositories/content-definition.repository.ts";
import { ItemKeyReservationRepository } from "engine/modules/authoring/database/repositories/item-key-reservation.repository.ts";
import { ContentKindRegistry } from "engine/modules/authoring/schemas/content-kind.registry.ts";
import { tenantAssetKey } from "engine/modules/authoring/domain/asset-storage.ts";
import {
  keepWorkspaceEdits,
  rewriteItemKey,
  splitCopyRecipes,
  valueAt,
} from "engine/modules/authoring/domain/official-copy.ts";
import type { OfficialItemVersion } from "engine/modules/authoring/ports/official-copy-source.ts";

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

export class CopyEditedMeanwhile extends ConflictException {
  constructor() {
    super({ code: "OFFICIAL_COPY_EDITED", message: "The item was edited while it updated. Try again." });
  }
}

export interface CopyOptions {
  manager?: EntityManager;
  assetsCopied?: boolean;
}

type CopyBody = { body: Record<string, unknown>; dropped: Array<{ recipeId: string; missingIngredient: string }> };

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

  async copyAssetObjects(assets: OfficialItemCopy["assets"]): Promise<void> {
    for (const asset of assets) {
      if (await this.assets.findByHash(asset.hash)) continue;
      await this.s3.copy(asset.sourceKey, tenantAssetKey(this.tenantCtx.requireTenantId(), asset.hash));
    }
  }

  async install(
    input: OfficialItemCopy,
    { manager, assetsCopied = false }: CopyOptions = {},
  ): Promise<ContentDefinition> {
    const copied = await this.definitions.findBySourceRef(input.sourceRef, manager);
    if (copied) return copied;
    for (const asset of input.assets) await this.copyAsset(asset, assetsCopied);
    const { row } = await this.itemKeys.createAllocatedDefinition(
      input.slug,
      (key) => {
        const { body, dropped } = this.copyBody(input.body, input.slug, key);
        return {
          label: input.body.presentation.name,
          schemaVersion: this.kinds.get("item").schemaVersion,
          body,
          authoringMetadata: dropped.length ? { droppedRecipes: dropped } : {},
        };
      },
      {
        origin: { productVersionId: input.productVersionId, sourceRef: input.sourceRef },
        officialCopy: { versionId: input.versionId },
        manager,
      },
    );
    return row;
  }

  async upgrade(
    input: OfficialItemCopy,
    pinned: (versionId: string) => Promise<OfficialItemVersion | null>,
    options: CopyOptions = {},
  ): Promise<ContentDefinition> {
    const { manager, assetsCopied = false } = options;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const row = await this.definitions.findBySourceRef(input.sourceRef, manager);
      if (!row) return this.install(input, options);
      if (row.platformItemVersionId === input.versionId) return row;
      const previous = row.platformItemVersionId ? await pinned(row.platformItemVersionId) : null;
      const next = this.copyBody(input.body, input.slug, row.key);
      const before = previous ? this.copyBodyOrNull(previous.body, previous.info.platformItemSlug, row.key) : null;
      const body = this.kinds.validate("item", keepWorkspaceEdits(row.body, before, next.body));
      if (attempt === 0) for (const asset of input.assets) await this.copyAsset(asset, assetsCopied);
      const name = valueAt(body, "presentation.name");
      const followsName =
        before !== null && row.label === valueAt(before, "presentation.name") && typeof name === "string";
      const written = await this.definitions.updateAtLockVersion(
        row.id,
        row.lockVersion,
        {
          body,
          schemaVersion: this.kinds.get("item").schemaVersion,
          ...(followsName && { label: name }),
          authoringMetadata: {
            ...row.authoringMetadata,
            droppedRecipes: next.dropped.length ? next.dropped : undefined,
          },
          platformItemVersionId: input.versionId,
          originProductVersionId: input.productVersionId,
        },
        manager,
      );
      const copy = written ? await this.definitions.findBySourceRef(input.sourceRef, manager) : null;
      if (copy) return copy;
    }
    throw new CopyEditedMeanwhile();
  }

  private copyBody(body: Omit<ContentDefinitionDocument, "id">, slug: string, key: string): CopyBody {
    const { kept, dropped } = splitCopyRecipes(body.recipes ?? []);
    const rewritten = rewriteItemKey({ ...body, recipes: kept, id: key }, `${CUSTOM_ITEM_NAMESPACE}:${slug}`, key);
    return { body: this.kinds.validate("item", rewritten), dropped };
  }

  private copyBodyOrNull(
    body: Omit<ContentDefinitionDocument, "id">,
    slug: string,
    key: string,
  ): Record<string, unknown> | null {
    try {
      return this.copyBody(body, slug, key).body;
    } catch {
      return null;
    }
  }

  private async copyAsset(asset: CopyAsset, copied: boolean): Promise<void> {
    if (await this.assets.findByHash(asset.hash)) return;
    const storageKey = tenantAssetKey(this.tenantCtx.requireTenantId(), asset.hash);
    if (!copied) await this.s3.copy(asset.sourceKey, storageKey);
    try {
      await this.assets.record({
        hash: asset.hash,
        filename: asset.filename,
        contentType: asset.contentType,
        sizeBytes: String(asset.sizeBytes),
        storageKey,
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
}
