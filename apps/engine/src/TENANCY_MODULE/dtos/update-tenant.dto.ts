import { IsBoolean, IsOptional, IsString, Matches, MinLength } from "class-validator";

/**
 * Edit a tenant, or suspend/restore it. ONE route serves both, the way
 * `PATCH /api/tenants/servers/:id { active }` already does for servers — "attiva /
 * disattiva" is a field on the row, not a separate verb.
 *
 * Deactivating is not deleting: an inactive tenant keeps every row it owns, but resolves
 * to no request frame, so nobody can open a session on it (see `Tenant.active`).
 */
export class UpdateTenantDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]*$/, {
    message: "slug must be lowercase alphanumeric with dashes",
  })
  slug?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
