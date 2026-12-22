import { Controller, Get, Param, Query } from "@nestjs/common";
import type { PresetSkinDetail, PresetSkinPage } from "@apeyron-engineering/shared-types";
import { BrowsePresetSkinsDto } from "engine/modules/authoring/dtos/browse-preset-skins.dto.ts";
import { PresetSkinCatalogService } from "engine/modules/authoring/services/preset-skin-catalog.service.ts";

@Controller("api/preset-skins")
export class PresetSkinController {
  constructor(private readonly catalog: PresetSkinCatalogService) {}

  @Get()
  browse(@Query() query: BrowsePresetSkinsDto): Promise<PresetSkinPage> {
    return this.catalog.browse(query);
  }

  @Get(":key")
  get(@Param("key") key: string): Promise<PresetSkinDetail> {
    return this.catalog.get(key);
  }
}
