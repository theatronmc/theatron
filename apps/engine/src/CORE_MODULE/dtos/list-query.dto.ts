import { IsBooleanString, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

/**
 * Paging + search for every CORE listing. Same reasoning as the tenancy `PageQueryDto`:
 * an uncapped `limit` is a data-dump primitive as much as a DoS one, and every listing
 * here is tenant-scoped data.
 *
 * `search` is length-capped because it reaches Postgres as an `ILIKE %…%` pattern —
 * unbounded input there is a cheap way to make the database do expensive work.
 */
export class ListQueryDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;
}

/** Item listings additionally choose whether the legacy catalog rows are included. */
export class ItemListQueryDto extends ListQueryDto {
  @IsOptional()
  @IsBooleanString()
  includeLegacy?: string;
}

/** The envelope every listing answers with. */
export interface PagedResult<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

export const DEFAULT_LIMIT = 20;
