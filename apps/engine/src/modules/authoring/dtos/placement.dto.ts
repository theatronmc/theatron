import { IsInt, IsObject, IsOptional, IsString, IsUUID, Matches, MaxLength, Min, MinLength } from "class-validator";

const RESOURCE_KEY = /^[a-z0-9][a-z0-9_.-]{0,31}:[a-z0-9][a-z0-9_./-]{0,95}$/;

export class CreatePlacementDto {
  @IsString()
  @MaxLength(64)
  kind: string;

  @IsString()
  @Matches(RESOURCE_KEY, {
    message: "key: use the namespace:name format, e.g. arena:spawn",
  })
  @MaxLength(129)
  key: string;

  @IsString()
  @MinLength(1)
  @MaxLength(160)
  label: string;

  @IsOptional()
  @IsUUID()
  definitionId?: string | null;

  @IsObject()
  body: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  authoringMetadata?: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(1)
  schemaVersion?: number;
}

export class UpdatePlacementDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(160)
  label?: string;

  @IsOptional()
  @IsUUID()
  definitionId?: string | null;

  @IsOptional()
  @IsObject()
  body?: Record<string, unknown>;

  @IsInt()
  @Min(1)
  expectedLockVersion: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  schemaVersion?: number;
}

export class UpdatePlacementMetadataDto {
  @IsObject()
  authoringMetadata: Record<string, unknown>;
}
