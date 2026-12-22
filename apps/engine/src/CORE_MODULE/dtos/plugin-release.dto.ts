import { IsIn, IsOptional } from "class-validator";
import { ListQueryDto } from "./list-query.dto.ts";
import type { PluginReleaseQuery, ReleaseChannel } from "@apeyron-engineering/shared-types";
import { RELEASE_CHANNELS } from "@apeyron-engineering/shared-types";

/** The download page's version table: the shared listing paging and search, plus a channel. */
export class PluginReleaseQueryDto extends ListQueryDto implements PluginReleaseQuery {
  @IsOptional() @IsIn(RELEASE_CHANNELS) channel?: ReleaseChannel;
}
