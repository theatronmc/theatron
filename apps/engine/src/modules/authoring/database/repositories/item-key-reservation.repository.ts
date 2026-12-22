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

export interface DefinitionOrigin {
  productVersionId: string;
  sourceRef: string;
}

export interface AllocationOptions {
  serverId?: string;
  origin?: DefinitionOrigin;
  importIdentity?: { operationId: string; modelId: string };
  presetSelection?: ItemPresetSelection;
  officialCopy?: { versionId: string };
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
