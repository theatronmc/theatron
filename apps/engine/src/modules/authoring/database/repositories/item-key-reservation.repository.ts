import { ItemMechanicCatalogRegistry, type ItemPresetSelection } from "engine/modules/core";
import { CompositionItemRefRepository } from "./composition-item-ref.repository.ts";
import {
  CUSTOM_ITEM_NAMESPACE,
  evaluateGuidedItemRecipe,
  guidedItemRecipeMaxStackSize,
  isGuidedItemRecipe,
  type ContentRecipe,
} from "@apeyron-engineering/shared-types";
import { BadRequestException, Injectable } from "@nestjs/common";
import { DataSource, type EntityManager } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import { randomUUID } from "node:crypto";
import { TenantContextService } from "engine/modules/tenancy";
import { ItemKeyReservation } from "engine/modules/authoring/database/entities/item-key-reservation.entity.ts";
import { ContentDefinition } from "engine/modules/authoring/database/entities/content-definition.entity.ts";
import { ItemImportReceiptRepository } from "./item-import-receipt.repository.ts";

/** Where a copied item came from (Sprint 152): the product version, and the fulfillment that made it. */
export interface DefinitionOrigin {
  productVersionId: string;
  sourceRef: string;
}

/** What an allocation may carry beside the item itself; each makes a repeat of the same request answer the first. */
export interface AllocationOptions {
  /** Attach the definition to this server's composition. */
  serverId?: string;
  /** A store copy: the same fulfillment never makes a second one. */
  origin?: DefinitionOrigin;
  /** An import batch: the same model in the same operation is created once. */
  importIdentity?: { operationId: string; modelId: string };
  /** Guided mechanic presets, locked at their exact catalog selection until the insert commits. */
  presetSelection?: ItemPresetSelection;
  /** An Official Copy (Sprint 183): pinned to this Platform Item Version and locked, set together. */
  officialCopy?: { versionId: string };
  /** Run inside this transaction (the caller's), instead of one of its own. */
  manager?: EntityManager;
}

type DefinitionInput = Pick<ContentDefinition, "label" | "body" | "schemaVersion" | "authoringMetadata">;

@Injectable()
export class ItemKeyReservationRepository {
  constructor(
    private readonly dataSource: DataSource,
    private readonly extensionSelection: ItemMechanicCatalogRegistry,
    private readonly tenantCtx: TenantContextService,
    private readonly itemRefs: CompositionItemRefRepository,
    private readonly importReceipts: ItemImportReceiptRepository,
  ) {}

  async findImportedDefinition(operationId: string, modelId: string): Promise<ContentDefinition | null> {
    const receipt = await this.importReceipts.findByIdentity(operationId, modelId);
    if (!receipt) return null;
    return this.dataSource.getRepository(ContentDefinition).findOneBy({
      id: receipt.definitionId,
      tenantId: this.tenantCtx.requireTenantId(),
    });
  }

  async assertServerOwnership(serverId: string): Promise<void> {
    await this.itemRefs.assertServerOwnership(serverId);
  }

  /**
   * Allocates the item's permanent Resource Key (`_2`, `_3`… on a collision) and inserts its
   * definition, attached to `serverId` when given. `reused` says the answer is one an earlier
   * request already made — the same import identity, or the same store fulfillment.
   */
  createAllocatedDefinition(
    basePath: string,
    build: (key: string) => DefinitionInput | Promise<DefinitionInput>,
    options: AllocationOptions = {},
  ): Promise<{ row: ContentDefinition; reused: boolean }> {
    const tenantId = this.tenantCtx.requireTenantId();
    const { serverId, origin, importIdentity, presetSelection, officialCopy } = options;
    const allocate = async (manager: EntityManager): Promise<{ row: ContentDefinition; reused: boolean }> => {
      if (presetSelection) await this.extensionSelection.lockSelection(presetSelection, manager);
      const composition = serverId ? await this.itemRefs.ensureAndLock(manager, serverId) : null;
      const id = randomUUID();
      if (importIdentity) {
        const receipt = await this.importReceipts.claim(
          manager,
          importIdentity.operationId,
          importIdentity.modelId,
          id,
        );
        if (!receipt.claimed) {
          return {
            row: await manager.findOneByOrFail(ContentDefinition, { id: receipt.definitionId, tenantId }),
            reused: true,
          };
        }
      }
      for (let suffix = 1; ; suffix += 1) {
        const suffixText = suffix === 1 ? "" : `_${suffix}`;
        const path = `${basePath.slice(0, 96 - suffixText.length)}${suffixText}`;
        const key = `${CUSTOM_ITEM_NAMESPACE}:${path}`;
        const reserved = await manager.query(
          `INSERT INTO item_key_reservations (tenant_id, resource_key, definition_id)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING resource_key`,
          [tenantId, key, id],
        );
        if (reserved.length === 0) continue;

        const input = await build(key);
        await this.assertGuidedRecipeValid(manager, serverId, input, key);
        const inserted = await manager
          .createQueryBuilder()
          .insert()
          .into(ContentDefinition)
          .values({
            ...input,
            id,
            tenantId,
            key,
            kind: "item",
            lockVersion: 1,
            archivedAt: null,
            originProductVersionId: origin?.productVersionId ?? null,
            originSourceRef: origin?.sourceRef ?? null,
            platformItemVersionId: officialCopy?.versionId ?? null,
            officialCopyLock: officialCopy ? "locked" : null,
          } as QueryDeepPartialEntity<ContentDefinition>)
          .orIgnore()
          .execute();
        if (inserted.raw.length > 0) {
          if (composition) await this.itemRefs.insertInTransaction(manager, composition.id, id);
          return { row: await manager.findOneByOrFail(ContentDefinition, { id }), reused: false };
        }
        await manager.delete(ItemKeyReservation, { tenantId, key, definitionId: id });
        // The conflict was the copy itself, made meanwhile: that copy is the answer, not a new key.
        const copied = origin
          ? await manager.findOneBy(ContentDefinition, { tenantId, originSourceRef: origin.sourceRef })
          : null;
        if (copied) return { row: copied, reused: true };
      }
    };
    return options.manager ? allocate(options.manager) : this.dataSource.transaction(allocate);
  }

  private async assertGuidedRecipeValid(
    manager: EntityManager,
    serverId: string | undefined,
    input: DefinitionInput,
    key: string,
  ): Promise<void> {
    const body = input.body as { recipes?: unknown; dataComponents?: Record<string, unknown> };
    const recipes = Array.isArray(body.recipes) ? (body.recipes as ContentRecipe[]) : [];
    const guided = recipes.find(isGuidedItemRecipe);
    if (!guided) return;
    if (!serverId) throw new BadRequestException("Select a server to check the recipe.");
    const candidates = await this.itemRefs.lockAndListGuidedRecipeCandidatesForServer(serverId, manager);
    const result = evaluateGuidedItemRecipe(
      candidates,
      {
        recipe: guided,
        maxStackSize: guidedItemRecipeMaxStackSize(body.dataComponents),
      },
      key,
    );
    if (!result.valid) throw new BadRequestException({ message: "Check the recipe.", diagnostics: result.diagnostics });
  }
}
