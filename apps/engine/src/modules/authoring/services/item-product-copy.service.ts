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

/**
 * An update met the copy edited twice while it ran: nothing of the update was written, and the
 * workspace's edits stand. Trying again reads the copy as it is now.
 */
export class CopyEditedMeanwhile extends ConflictException {
  constructor() {
    super({ code: "OFFICIAL_COPY_EDITED", message: "The item was edited while it updated. Try again." });
  }
}

/**
 * Where a copy is written: inside `manager`'s transaction when given, and whether the caller
 * already copied the asset objects (`copyAssetObjects`), so only their records are written here.
 */
export interface CopyOptions {
  manager?: EntityManager;
  assetsCopied?: boolean;
}

/** The copy's body made from a version's: its recipes split, its own key in place of the Platform Item's. */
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

  /**
   * Copies the assets' objects into the workspace's storage, those it has no record of: what an
   * install does first, done ahead by a caller that keeps object storage out of its transaction.
   */
  async copyAssetObjects(assets: OfficialItemCopy["assets"]): Promise<void> {
    for (const asset of assets) {
      if (await this.assets.findByHash(asset.hash)) continue;
      await this.s3.copy(asset.sourceKey, tenantAssetKey(this.tenantCtx.requireTenantId(), asset.hash));
    }
  }

  /** Makes the copy, or answers the one already made from `sourceRef` (`CopyOptions`). */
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

  /**
   * Moves the official copy to another version of its item in place: the same row and key, so what
   * the workspace built on the item keeps pointing at it, with the new version's body and pin. What
   * the workspace may change on a copy (name, name style, recipes) stays as the workspace left it
   * where it differs from the version the copy was pinned to (`pinned` reads it), and follows the
   * new version otherwise; with that version unknown the workspace's values stay. A copy already on
   * this version is answered as it is; with no copy (the workspace deleted it) the version is
   * installed afresh. The kind's validation refuses a body it cannot hold before anything changes.
   *
   * The write holds only if nobody saved the copy since it was read (its lock version): an edit
   * made meanwhile is read again and kept, once; a second one refuses the update
   * (`CopyEditedMeanwhile`). With `manager`, everything is read and written inside its transaction.
   */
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
      // Compared as the copy was stored: validated, so a default the kind fills in is no edit.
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
      if (written) return (await this.definitions.findBySourceRef(input.sourceRef, manager))!;
    }
    throw new CopyEditedMeanwhile();
  }

  /** A version's body as the copy keyed `key` holds it, validated by the kind (which may refuse it). */
  private copyBody(body: Omit<ContentDefinitionDocument, "id">, slug: string, key: string): CopyBody {
    const { kept, dropped } = splitCopyRecipes(body.recipes ?? []);
    const rewritten = rewriteItemKey({ ...body, recipes: kept, id: key }, `${CUSTOM_ITEM_NAMESPACE}:${slug}`, key);
    return { body: this.kinds.validate("item", rewritten), dropped };
  }

  /** The same, or null when the kind refuses it (an older version this engine no longer reads). */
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

  /** One asset in the workspace: its object copied (unless `copied` already) and its record written. */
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
      // The tenant uploaded the same bytes meanwhile: one asset per hash, and it is there.
      if (!isUniqueViolation(error)) throw error;
    }
  }
}
