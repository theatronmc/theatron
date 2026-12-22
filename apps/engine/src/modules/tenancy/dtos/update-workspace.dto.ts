import { Transform } from "class-transformer";
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/**
 * Edit the CURRENT tenant from inside it — the tenant-admin self-service surface, distinct
 * from the platform operator's `UpdateTenantDto`. Only `name` and the Server File Changes switch
 * (ADR-0130) are exposed on purpose: `slug` and `active` are platform concerns (an
 * externally-visible identifier, and suspending a tenant), not something a tenant's own ADMIN
 * edits. `MaxLength(100)` matches the slug seed cap the create path already imposes. At least one
 * field is required; the service refuses an empty body.
 */
export class UpdateWorkspaceDto {
  // Trim BEFORE validating (global pipe runs `transform: true`), so `@MinLength(2)` sees the
  // stored value — otherwise "  " clears the floor on whitespace and renames the workspace to
  // blank. Same guard as `UpdateProfileDto.name`.
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name?: string;

  // Read off the raw body: implicit conversion would turn `"false"` into `true` before `@IsBoolean`.
  @IsOptional()
  @Transform(({ obj, key }) => (obj as Record<string, unknown>)[key])
  @IsBoolean()
  serverFileChangesEnabled?: boolean;
}
