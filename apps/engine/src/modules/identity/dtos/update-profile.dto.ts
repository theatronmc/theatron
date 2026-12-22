import { Transform } from "class-transformer";
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from "class-validator";
import { INTERFACE_LANGUAGES, type InterfaceLanguage } from "@apeyron-engineering/shared-types";

export class UpdateProfileDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  avatarUrl?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsIn(INTERFACE_LANGUAGES)
  locale?: InterfaceLanguage;

  @Transform(({ obj, key }) => (obj as Record<string, unknown>)[key])
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  productEventsOptOut?: boolean;
}
