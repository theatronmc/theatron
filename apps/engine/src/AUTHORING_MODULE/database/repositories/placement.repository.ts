import { Injectable, UnprocessableEntityException } from "@nestjs/common";
import { DataSource, type DeepPartial, type EntityManager } from "typeorm";
import type { QueryDeepPartialEntity } from "typeorm/query-builder/QueryPartialEntity.js";
import { TenantContextService } from "../../../TENANCY_MODULE/context/tenant-context.service.ts";
import { TenantScopedRepository } from "../../../TENANCY_MODULE/database/repositories/tenant-scoped.repository.ts";
import { placeKeyDuplicates, type PlaceKeyHolding } from "../../domain/place-keys.ts";
import { Placement } from "../entities/placement.entity.ts";
import { lockAuthoringComposition } from "./authoring-composition-lock.ts";
import { placeKeyHolders } from "./place-key-guard.ts";

export interface PlacementPageInput {
  compositionId: string;
  kinds: Array<"region" | "poi" | "spawn">;
  worldKey?: string;
  search?: string;
  limit: number;
  after: { label: string; id: string } | null;
}

@Injectable()
export class PlacementRepository extends TenantScopedRepository<Placement> {
  constructor(dataSource: DataSource, tenantCtx: TenantContextService) {
    super(dataSource.getRepository(Placement), tenantCtx);
  }

  findById(id: string, withDeleted = false): Promise<Placement | null> {
    return this.findOne({ where: { id }, withDeleted });
  }

  findByComposition(compositionId: string, withDeleted = false): Promise<Placement[]> {
    return this.find({
      where: { compositionId },
      withDeleted,
      order: { updatedAt: "DESC" },
    });
  }

  /**
   * A picker slice of a composition's live rows after `after`, by byte order of the lower-cased label,
   * then id as text: the pickers' own order (`pickerOrder`), so place pages merge into the same keyset.
   */
  async findPageByComposition(input: PlacementPageInput): Promise<Placement[]> {
    const query = this.scopedQueryBuilder("placement")
      .andWhere("placement.compositionId = :compositionId", { compositionId: input.compositionId })
      .andWhere("placement.deletedAt IS NULL")
      .orderBy(`LOWER(placement.label) COLLATE "C"`, "ASC")
      .addOrderBy(`CAST(placement.id AS text) COLLATE "C"`, "ASC")
      .take(input.limit + 1);

    const predicates: string[] = [];
    if (input.kinds.includes("region")) predicates.push("placement.kind = 'region'");
    if (input.kinds.includes("poi"))
      predicates.push("(placement.kind = 'world-point' AND placement.body ->> 'kind' = 'poi')");
    if (input.kinds.includes("spawn"))
      predicates.push("(placement.kind = 'world-point' AND placement.body ->> 'kind' = 'spawn')");
    query.andWhere(`(${predicates.join(" OR ")})`);

    if (input.worldKey) {
      query.andWhere("COALESCE(placement.body ->> 'worldKey', placement.body ->> 'world', 'world') = :worldKey", {
        worldKey: input.worldKey,
      });
    }

    if (input.search) {
      const escaped = input.search.replace(/[\\%_]/g, "\\$&");
      query.andWhere("placement.label ILIKE :search ESCAPE '\\'", {
        search: `%${escaped}%`,
      });
    }

    if (input.after) {
      query.andWhere(
        `(LOWER(placement.label) COLLATE "C" > :afterLabel OR (LOWER(placement.label) COLLATE "C" = :afterLabel AND CAST(placement.id AS text) COLLATE "C" > :afterId))`,
        {
          afterLabel: input.after.label,
          afterId: input.after.id,
        },
      );
    }

    return query.getMany();
  }

  findByCompositionKey(compositionId: string, key: string, withDeleted = false): Promise<Placement | null> {
    return this.findOne({ where: { compositionId, key }, withDeleted });
  }

  /** A composition's new placement, holding the place keys `given` (`writeGivingPlaceKeys`). */
  createGivingPlaceKeys(
    compositionId: string,
    row: DeepPartial<Placement>,
    given: readonly PlaceKeyHolding[],
  ): Promise<Placement> {
    return this.writeGivingPlaceKeys(compositionId, null, given, (manager, tenantId) =>
      manager.save(Placement, { ...row, compositionId, tenantId }),
    );
  }

  /** A deleted placement back, taking back the place keys `given` (`writeGivingPlaceKeys`). */
  async restore(row: Placement, given: readonly PlaceKeyHolding[]): Promise<void> {
    const restored = { deletedAt: null } as QueryDeepPartialEntity<Placement>;
    if (!row.compositionId) {
      await this.update({ id: row.id }, restored);
      return;
    }
    await this.writeGivingPlaceKeys(row.compositionId, row.id, given, (manager, tenantId) =>
      manager.update(Placement, { id: row.id, tenantId }, restored),
    );
  }

  findByScenarioDraft(scenarioDraftId: string, withDeleted = false): Promise<Placement[]> {
    return this.find({
      where: { scenarioDraftId },
      withDeleted,
      order: { updatedAt: "DESC" },
    });
  }

  findByScenarioDraftKey(scenarioDraftId: string, key: string, withDeleted = false): Promise<Placement | null> {
    return this.findOne({ where: { scenarioDraftId, key }, withDeleted });
  }

  /**
   * A placement's update at `expectedLockVersion`, holding the place keys `given`
   * (`writeGivingPlaceKeys`); false when its lock moved. A row outside a composition holds none.
   */
  async updateSemantic(
    row: Placement,
    expectedLockVersion: number,
    patch: Pick<Partial<Placement>, "label" | "body" | "schemaVersion" | "definitionId">,
    given: readonly PlaceKeyHolding[] = [],
  ): Promise<boolean> {
    const next = { ...patch, lockVersion: () => `"lock_version" + 1` } as QueryDeepPartialEntity<Placement>;
    if (!row.compositionId) return (await this.update({ id: row.id, lockVersion: expectedLockVersion }, next)) > 0;
    return this.writeGivingPlaceKeys(
      row.compositionId,
      row.id,
      given,
      async (manager, tenantId) =>
        ((await manager.update(Placement, { id: row.id, tenantId, lockVersion: expectedLockVersion }, next)).affected ??
          0) > 0,
    );
  }

  /**
   * `write` under the composition's authoring lock, as the save units write (Sprint 155c, decision 4):
   * the place keys it gives are first found held by no live row or place page but the `written` row's,
   * in the same transaction, so no concurrent save or API write takes one in between.
   */
  private writeGivingPlaceKeys<R>(
    compositionId: string,
    written: string | null,
    given: readonly PlaceKeyHolding[],
    write: (manager: EntityManager, tenantId: string) => Promise<R>,
  ): Promise<R> {
    const tenantId = this.tenantCtx.requireTenantId();
    return this.unscoped().manager.transaction(async (manager) => {
      await lockAuthoringComposition(manager, tenantId, compositionId);
      if (given.length) {
        const holdings = (await placeKeyHolders(manager, tenantId, compositionId))
          .filter(({ id }) => id !== written)
          .map(({ holding }) => holding);
        const [issue] = placeKeyDuplicates(holdings, given);
        if (issue) throw new UnprocessableEntityException({ code: issue.code, message: issue.message });
      }
      return write(manager, tenantId);
    });
  }
}
