import { IsBoolean, IsOptional, IsString, Matches, MinLength } from "class-validator";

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
