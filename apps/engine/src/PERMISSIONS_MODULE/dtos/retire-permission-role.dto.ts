import { IsBoolean, IsInt, IsOptional, IsString, MaxLength } from "class-validator";
export class RetirePermissionRoleDto {
  @IsInt() expectedLockVersion: number;
  @IsOptional() @IsString() @MaxLength(128) replacementRoleId?: string | null;
  @IsBoolean() remove: boolean;
}
