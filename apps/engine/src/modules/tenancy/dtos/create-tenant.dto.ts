import { IsEmail, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from "class-validator";
import { IsIanaTimeZone } from "engine/modules/tenancy/utils/timezone.util.ts";

export class CreateTenantDto {
  @IsString()
  @MinLength(2)
  name: string;

  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]*$/, {
    message: "slug must be lowercase alphanumeric with dashes",
  })
  slug?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  accountName?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  accountSurname?: string;

  @IsOptional()
  @IsEmail()
  accountEmail?: string;

  @IsOptional()
  @IsUUID()
  ownerUserId?: string;

  @IsOptional()
  @IsIanaTimeZone()
  timeZone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  referralCode?: string;
}
