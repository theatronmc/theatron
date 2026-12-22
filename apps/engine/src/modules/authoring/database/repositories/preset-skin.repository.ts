import { Injectable } from "@nestjs/common";
import type { UpdatePresetSkinInput } from "@apeyron-engineering/shared-types";
import { Brackets, DataSource, type EntityManager, In, Repository, type SelectQueryBuilder } from "typeorm";
import type { PresetSkinInventory, PresetSkinMetadata } from "engine/modules/authoring/ports/preset-skin-inventory.ts";
import { PresetSkin } from "engine/modules/authoring/database/entities/preset-skin.entity.ts";
import type { PresetSkinLookup } from "engine/modules/authoring/ports/authored-content-reads.ts";

export interface BrowsePresetSkinsQuery {
  search?: string;
  category?: string;
  subcategory?: string;
  limit: number;
  offset: number;
  /** The keys the caller may see — the skins its workspace holds (ADR-0125 §5); null sees every one. */
  only: readonly string[] | null;
}

@Injectable()
export class PresetSkinRepository extends Repository<PresetSkin> implements PresetSkinInventory, PresetSkinLookup {
  constructor(dataSource: DataSource) {
    super(PresetSkin, dataSource.createEntityManager());
  }

  hasKey(key: string): Promise<boolean> {
    return this.existsBy({ key });
  }

  availableMetadata(): Promise<PresetSkinMetadata[]> {
    return this.find({
      select: { key: true, label: true, description: true, category: true, subcategory: true },
      where: { available: true },
      order: { category: "ASC", label: "ASC", key: "ASC" },
    });
  }

  async browse(query: BrowsePresetSkinsQuery): Promise<[PresetSkin[], number]> {
    const builder = this.visible(query.only)
      .orderBy("skin.label", "ASC")
      .addOrderBy("skin.key", "ASC")
      .take(query.limit)
      .skip(query.offset);
    if (query.search) {
      builder.andWhere(
        new Brackets((where) =>
          where
            .where("skin.label ILIKE :search", { search: `%${query.search}%` })
            .orWhere("COALESCE(skin.description, '') ILIKE :search", { search: `%${query.search}%` })
            .orWhere("skin.key ILIKE :search", { search: `%${query.search}%` })
            .orWhere("skin.category ILIKE :search", { search: `%${query.search}%` })
            .orWhere("skin.subcategory ILIKE :search", { search: `%${query.search}%` }),
        ),
      );
    }
    if (query.category) builder.andWhere("skin.category = :category", { category: query.category });
    if (query.subcategory) builder.andWhere("skin.subcategory = :subcategory", { subcategory: query.subcategory });
    return builder.getManyAndCount();
  }

  async listAvailableCategories(only: readonly string[] | null): Promise<string[]> {
    const rows: Array<{ category: string }> = await this.visible(only)
      .select("DISTINCT skin.category", "category")
      .orderBy("skin.category", "ASC")
      .getRawMany();
    return rows.map((row) => row.category);
  }

  async listAvailableSubcategories(category: string, only: readonly string[] | null): Promise<string[]> {
    const rows: Array<{ subcategory: string }> = await this.visible(only)
      .select("DISTINCT skin.subcategory", "subcategory")
      .andWhere("skin.category = :category", { category })
      .orderBy("skin.subcategory", "ASC")
      .getRawMany();
    return rows.map((row) => row.subcategory);
  }

  findByKey(key: string): Promise<PresetSkin | null> {
    return this.findOne({ where: { key } });
  }

  findByKeyInTransaction(manager: EntityManager, key: string): Promise<PresetSkin | null> {
    return manager.getRepository(PresetSkin).findOneBy({ key });
  }

  findByKeys(keys: readonly string[]): Promise<PresetSkin[]> {
    return keys.length ? this.findBy({ key: In([...keys]) }) : Promise.resolve([]);
  }

  findBySourceHash(sourceHash: string): Promise<PresetSkin | null> {
    return this.findOne({ where: { sourceHash } });
  }

  async findBySourceHashes(sourceHashes: string[]): Promise<Array<Pick<PresetSkin, "key" | "sourceHash">>> {
    if (sourceHashes.length === 0) return [];
    return this.createQueryBuilder("skin")
      .select(["skin.key", "skin.sourceHash"])
      .where("skin.sourceHash IN (:...sourceHashes)", { sourceHashes })
      .getMany();
  }

  async setAvailability(key: string, available: boolean): Promise<PresetSkin | null> {
    await this.update({ key }, { available });
    return this.findByKey(key);
  }

  async updateMetadata(key: string, input: UpdatePresetSkinInput): Promise<PresetSkin | null> {
    await this.update({ key }, input);
    return this.findByKey(key);
  }

  /** Available skins this caller may see: all of them, or only `only` — none when it holds none. */
  private visible(only: readonly string[] | null): SelectQueryBuilder<PresetSkin> {
    const builder = this.createQueryBuilder("skin").where("skin.available = true");
    if (only === null) return builder;
    return only.length ? builder.andWhere("skin.key IN (:...only)", { only: [...only] }) : builder.andWhere("1 = 0");
  }
}
