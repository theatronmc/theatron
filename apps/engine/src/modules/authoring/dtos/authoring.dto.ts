import { IsObject, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESOURCE_KEY_OR_SLUG = /^([a-z0-9]+(?:-[a-z0-9]+)*|[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95})$/;

export class CreateScenarioDto {
  @IsString()
  @Matches(SLUG, {
    message: "slug: lowercase letters, digits and hyphens only (e.g. medieval-market)",
  })
  @MaxLength(80)
  slug: string;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string | null;
}

export class UpdateScenarioDto {
  @IsOptional()
  @IsString()
  @Matches(SLUG, {
    message: "slug: lowercase letters, digits and hyphens only (e.g. medieval-market)",
  })
  @MaxLength(80)
  slug?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  description?: string | null;
}

export class CreateDefinitionDto {
  @IsString()
  @MaxLength(64)
  kind: string;

  @IsString()
  @Matches(RESOURCE_KEY_OR_SLUG, {
    message: "key: use the namespace:name format, e.g. academy:ada",
  })
  @MaxLength(120)
  key: string;

  @IsString()
  @MinLength(1)
  @MaxLength(160)
  label: string;

  @IsObject()
  body: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  assetHash?: string | null;
}

export class UpdateDefinitionDto {
  @IsOptional()
  @IsString()
  @Matches(RESOURCE_KEY_OR_SLUG, {
    message: "key: use the namespace:name format, e.g. academy:ada",
  })
  @MaxLength(120)
  key?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  label?: string;

  @IsOptional()
  @IsObject()
  body?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  assetHash?: string | null;
}
