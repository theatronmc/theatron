import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Max,
  MinLength,
  IsInt,
  IsObject,
  IsUUID,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import {
  CUSTOM_ITEM_ORIGINS,
  ITEM_MATERIAL_KEYS,
  ITEM_RARITIES,
  ITEM_VARIANT_LIMIT,
  ITEM_VARIANT_STATES,
} from "@apeyron-engineering/shared-types";
import type {
  CustomItemVariantInput,
  ItemVariantState,
  ItemBaseAttack,
  ItemMechanicPreset,
  CreateCustomItemInput,
  UpdateCustomItemInput,
  ItemInteractionBinding,
  CustomItemTextureAssignment,
  CreateCustomItemImportInput,
  CustomItemImportSourceFile,
  CustomItemOrigin,
  CustomItemPageQuery,
  GuidedItemRecipePreflightInput,
  ItemRarity,
} from "@apeyron-engineering/shared-types";

import { Transform, Type } from "class-transformer";

const SHA256 = /^[a-f0-9]{64}$/;

class CustomItemTextureAssignmentDto implements CustomItemTextureAssignment {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  reference: string;

  @IsString()
  @Matches(SHA256)
  textureHash: string;
}

/** A Presentation Variant (ADR-0138): the state rules are the shared validator's, reported with their own codes. */
class CustomItemVariantDto implements CustomItemVariantInput {
  @IsIn(ITEM_VARIANT_STATES)
  state: ItemVariantState;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(ITEM_VARIANT_LIMIT)
  index?: number;

  @IsString()
  @Matches(SHA256)
  modelHash: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => CustomItemTextureAssignmentDto)
  textureAssignments: CustomItemTextureAssignmentDto[];
}

/**
 * Gameplay fields. Their rules belong to the shared Item validators, which report each refusal with its own
 * code; this bounds only the request size, above every domain limit, so the domain code reaches the caller.
 */
class CustomItemGameplayDto {
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(64)
  maxStackSize?: number;

  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsObject()
  @Type(() => Object)
  baseAttack?: ItemBaseAttack | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(32)
  @Type(() => Object)
  mechanicPresets?: ItemMechanicPreset[];

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @Matches(SHA256)
  expectedExtensionLockDigest?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  presetServerId?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(64)
  @Type(() => Object)
  capabilities?: Exclude<CreateCustomItemInput["capabilities"], undefined>;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(64)
  @Type(() => Object)
  recipes?: Exclude<CreateCustomItemInput["recipes"], undefined>;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(64)
  @Type(() => Object)
  persistentData?: Exclude<CreateCustomItemInput["persistentData"], undefined>;

  /** Accepted only so a legacy list is refused with its own code; an empty list clears a legacy Item's. */
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(64)
  @Type(() => Object)
  mechanics?: Exclude<CreateCustomItemInput["mechanics"], undefined>;
}

/** Semantic authoring input. Persistence identity remains Engine-owned. */
export class CreateCustomItemDto extends CustomItemGameplayDto implements CreateCustomItemInput {
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(32)
  @Type(() => Object)
  interactions?: ItemInteractionBinding[];

  @IsOptional()
  @IsObject()
  dataComponents?: Exclude<CreateCustomItemInput["dataComponents"], undefined>;

  @IsOptional()
  @IsObject()
  nameStyle?: Exclude<CreateCustomItemInput["nameStyle"], undefined>;

  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  serverId?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(ITEM_MATERIAL_KEYS, { message: "material must be an inventory item of a supported Minecraft version" })
  material?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsString()
  @Matches(SHA256)
  textureHash: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  @Matches(SHA256, { each: true })
  textureHashes?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => CustomItemTextureAssignmentDto)
  textureAssignments?: CustomItemTextureAssignmentDto[];

  @IsOptional()
  @IsString()
  @Matches(SHA256)
  modelHash?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(ITEM_VARIANT_LIMIT + 1)
  @ValidateNested({ each: true })
  @Type(() => CustomItemVariantDto)
  variants?: CustomItemVariantDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(256, { each: true })
  lore?: string[];

  @IsOptional()
  @IsIn(["common", "uncommon", "rare", "epic"])
  rarity?: "common" | "uncommon" | "rare" | "epic";

  @IsOptional()
  @IsBoolean()
  glint?: boolean;
}

export class UpdateCustomItemDto extends CustomItemGameplayDto implements UpdateCustomItemInput {
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  recipeServerId?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(32)
  @Type(() => Object)
  interactions?: ItemInteractionBinding[];

  @IsOptional()
  @IsObject()
  dataComponents?: Exclude<UpdateCustomItemInput["dataComponents"], undefined>;

  @IsOptional()
  @IsObject()
  nameStyle?: Exclude<UpdateCustomItemInput["nameStyle"], undefined>;
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(ITEM_MATERIAL_KEYS, { message: "material must be an inventory item of a supported Minecraft version" })
  material?: string;

  @IsInt()
  @Min(1)
  expectedLockVersion: number;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @Matches(SHA256)
  textureHash?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @IsString({ each: true })
  @Matches(SHA256, { each: true })
  textureHashes?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => CustomItemTextureAssignmentDto)
  textureAssignments?: CustomItemTextureAssignmentDto[];

  @IsOptional()
  @IsString()
  @Matches(SHA256)
  modelHash?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(ITEM_VARIANT_LIMIT + 1)
  @ValidateNested({ each: true })
  @Type(() => CustomItemVariantDto)
  variants?: CustomItemVariantDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @IsString({ each: true })
  @MaxLength(256, { each: true })
  lore?: string[] | null;

  @IsOptional()
  @IsIn(["common", "uncommon", "rare", "epic"])
  rarity?: "common" | "uncommon" | "rare" | "epic" | null;

  @IsOptional()
  @IsBoolean()
  glint?: boolean | null;
}

export class CustomItemPageQueryDto implements CustomItemPageQuery {
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(160)
  search?: string;

  @IsOptional()
  @IsIn(CUSTOM_ITEM_ORIGINS)
  origin?: CustomItemOrigin;

  @IsOptional()
  @IsIn(ITEM_RARITIES)
  rarity?: ItemRarity;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000)
  offset = 0;
}

class CustomItemImportCandidateDto {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  @Matches(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\\\0]+$/)
  modelId: string;

  @ValidateNested()
  @Type(() => CreateCustomItemDto)
  item: CreateCustomItemDto;
}

class CustomItemImportSourceFileDto implements CustomItemImportSourceFile {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  @Matches(/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[^\\\0]+$/)
  path: string;

  @IsString()
  @Matches(SHA256)
  assetHash: string;
}

export class CreateCustomItemImportDto implements CreateCustomItemImportInput {
  @IsUUID()
  operationId: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(512)
  @ValidateNested({ each: true })
  @Type(() => CustomItemImportSourceFileDto)
  sourceFiles: CustomItemImportSourceFileDto[];

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(32)
  @ValidateNested({ each: true })
  @Type(() => CustomItemImportCandidateDto)
  models: CustomItemImportCandidateDto[];
}

export class ItemMechanicPresetPreflightDto {
  @ValidateIf((_object, value) => value !== undefined && value !== null)
  @IsObject()
  @Type(() => Object)
  baseAttack?: ItemBaseAttack | null;

  @IsArray()
  @ArrayMaxSize(32)
  @Type(() => Object)
  presets: ItemMechanicPreset[];

  @IsString()
  @Matches(SHA256)
  expectedExtensionLockDigest: string;

  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  itemId?: string;
}

export class GuidedItemRecipePreflightDto implements GuidedItemRecipePreflightInput {
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  itemId?: string;

  @ValidateIf((_object, value) => value !== null)
  @IsObject()
  @Type(() => Object)
  recipe: GuidedItemRecipePreflightInput["recipe"];

  @IsInt()
  @Min(1)
  @Max(64)
  maxStackSize: number;
}
