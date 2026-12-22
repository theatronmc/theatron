import { IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";
import { TenantRole } from "engine/modules/tenancy/database/enums/tenant-role.enum.ts";

/**
 * Add a member to the CURRENT tenant. The tenant comes from the frame, not the body.
 *
 * TWO SHAPES, one route:
 *  - `{ userId, role }` — GRANT a role to an account that already exists;
 *  - `{ email, name, role }` — PROVISION the account and grant membership.
 *    The installation determines how the invitee sets their password.
 *
 * The second is the one an administrator actually uses. Requiring a uuid asked whoever was
 * adding a colleague to go and find one first, from a directory the engine does not expose.
 *
 * class-validator cannot express "exactly one of these"; the service does, so that the
 * refusal is one place rather than duplicated across the two controllers that share this.
 */
export class AddMemberDto {
  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsEnum(TenantRole)
  role?: TenantRole;
}

/**
 * Change a membership: its role, its active flag, or both.
 *
 * Reactivation lives HERE rather than on a route of its own because `DELETE` already means
 * "deactivate" and the servers surface established the pattern — `PATCH …/:id { active }`.
 * A second convention would have been invented for nothing.
 */
export class UpdateMemberDto {
  @IsOptional()
  @IsEnum(TenantRole)
  role?: TenantRole;

  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
