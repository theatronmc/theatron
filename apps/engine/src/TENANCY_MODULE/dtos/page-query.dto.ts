import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

/**
 * Paging for every tenancy listing. The engine's global ValidationPipe runs with
 * `transform: true` + `enableImplicitConversion`, so the query strings arrive as numbers.
 *
 * `limit` is capped: an unbounded list endpoint is a denial-of-service primitive as well
 * as a data-dump primitive, and the version of `GET /tenants` this replaces was both.
 */
export class PageQueryDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;

  /**
   * Free-text filter, applied IN POSTGRES by the repository — never by slicing a page the
   * service already holds. The suite has caught a `search` a DTO accepted and a service
   * dropped, which is worse than not offering one: the box reports the unfiltered total.
   *
   * Length-capped because it reaches the database as an `ILIKE %…%` pattern.
   */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;
}
