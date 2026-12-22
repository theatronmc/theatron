import { IsIn, IsOptional } from "class-validator";
import { ListQueryDto } from "./list-query.dto.ts";
import type { PluginReleaseQuery, ReleaseChannel } from "@apeyron-engineering/shared-types";
import { RELEASE_CHANNELS } from "@apeyron-engineering/shared-types";

export class PluginReleaseQueryDto extends ListQueryDto implements PluginReleaseQuery {
  @IsOptional() @IsIn(RELEASE_CHANNELS) channel?: ReleaseChannel;
}
