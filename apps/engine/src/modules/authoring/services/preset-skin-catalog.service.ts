import { Injectable, NotFoundException } from "@nestjs/common";
import type {
  PresetSkinDetail,
  PresetSkinPage,
  PresetSkinSummary,
  UpdatePresetSkinInput,
} from "@apeyron-engineering/shared-types";
import { S3Service } from "engine/modules/s3";
import type { PresetSkin } from "engine/modules/authoring/database/entities/preset-skin.entity.ts";
import { PresetSkinRepository } from "engine/modules/authoring/database/repositories/preset-skin.repository.ts";
import type { BrowsePresetSkinsDto } from "engine/modules/authoring/dtos/browse-preset-skins.dto.ts";
import { CatalogUnlockService } from "./catalog-unlock.service.ts";

/**
 * Appended to a skin's source URL. The bucket sends CORS headers only to a request with an Origin
 * and caches the file as immutable, so a browser that once fetched it without CORS keeps a copy
 * every WebGL preview then fails on. A new URL is a new cache entry. Not `cors`: S3 reads that as
 * the bucket's CORS subresource and refuses it. Change the value to force a fresh copy again:
 * `v=app` since the move to `app.theatronmc.com` (2026-09-26), whose origin the bucket refused
 * until then, so every `v=cors` copy cached from the new origin failed.
 */
export const PRESET_SKIN_SOURCE_CACHE_BUST = "v=app";

@Injectable()
export class PresetSkinCatalogService {
  constructor(
    private readonly presets: PresetSkinRepository,
    private readonly storage: S3Service,
    private readonly unlocks: CatalogUnlockService,
  ) {}

  /**
   * Only the skins the workspace holds are its to browse (ADR-0125 §5) — an empty catalogue until
   * it buys or claims some; an operator browses them all. `get` still resolves any key, for a draft.
   */
  async browse(query: BrowsePresetSkinsDto): Promise<PresetSkinPage> {
    const limit = query.limit ?? 24;
    const offset = query.offset ?? 0;
    const { owned } = (await this.unlocks.browseLocks()).skins;
    const only = owned === null ? null : [...owned];
    const [[rows, total], categories, subcategories] = await Promise.all([
      this.presets.browse({ ...query, limit, offset, only }),
      this.presets.listAvailableCategories(only),
      query.category ? this.presets.listAvailableSubcategories(query.category, only) : Promise.resolve([]),
    ]);
    return { items: rows.map((row) => this.summary(row)), categories, subcategories, total, limit, offset };
  }

  async get(key: string): Promise<PresetSkinDetail> {
    if (!(await this.unlocks.canPreviewSkin(key))) throw new NotFoundException("Preset skin not found");
    const row = await this.presets.findByKey(key);
    if (!row) throw new NotFoundException("Preset skin not found");
    return {
      ...this.summary(row),
      sourceUrl: `${this.storage.getPublicUrl(row.sourceStorageKey)}?${PRESET_SKIN_SOURCE_CACHE_BUST}`,
    };
  }

  async remove(key: string): Promise<PresetSkinSummary> {
    const row = await this.presets.setAvailability(key, false);
    if (!row) throw new NotFoundException("Preset skin not found");
    return this.summary(row);
  }

  async update(key: string, input: UpdatePresetSkinInput): Promise<PresetSkinSummary> {
    const row = await this.presets.updateMetadata(key, input);
    if (!row) throw new NotFoundException("Preset skin not found");
    return this.summary(row);
  }

  private summary(row: PresetSkin): PresetSkinSummary {
    return {
      key: row.key,
      label: row.label,
      description: row.description,
      category: row.category,
      subcategory: row.subcategory,
      model: row.model,
      thumbnailUrl: this.storage.getPublicUrl(row.thumbnailStorageKey),
      available: row.available,
    };
  }
}
