import { Type } from "class-transformer";
import {
  IsArray,
  IsDefined,
  IsInt,
  IsObject,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Matches,
  Min,
  ValidateNested,
} from "class-validator";
import {
  CreateCompositionComponentDto,
  UpdateCompositionComponentDto,
} from "./composition-component.dto.ts";
import { CreatePlacementDto, UpdatePlacementDto } from "./placement.dto.ts";

class UpdateComponentOperationDto extends UpdateCompositionComponentDto {
  @IsUUID()
  id: string;

  @IsOptional()
  @IsObject()
  authoringMetadata?: Record<string, unknown>;
}

class UpdatePlacementOperationDto extends UpdatePlacementDto {
  @IsUUID()
  id: string;

  @IsOptional()
  @IsObject()
  authoringMetadata?: Record<string, unknown>;

  /** Shallow semantic merge used by subresource Save Units such as one Scoped Flow. */
  @IsOptional()
  @IsObject()
  bodyPatch?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  removeBodyKeys?: string[];

  /** Exact persistent behavior collection for one Region owner. */
  @IsOptional()
  @IsArray()
  @Type(() => Object)
  regionBehaviorsPatch?: unknown[];
}

class DeleteSaveUnitRowDto {
  @IsUUID()
  id: string;

  @IsInt()
  @Min(1)
  expectedLockVersion: number;
}

export const AUTHORING_SAVE_UNIT_TYPES = [
  "map",
  "flow-book",
  "flow-page",
  "flow-node-move",
  "conversation",
  "story-variable",
  "quest-flow",
  "scoped-flow",
  "region-behaviors",
  "region-flow-repair",
  "resource-pack",
] as const;

export type AuthoringSaveUnitType = (typeof AUTHORING_SAVE_UNIT_TYPES)[number];

export interface SaveCompositionUnitOptions {
  /** Internal command transaction scope, never accepted from the public DTO. */
  nodeCommandPageIds?: readonly string[];
  nodeCommandCreatedPageIds?: readonly string[];
  nodeCommandCreateBook?: boolean;
  nodeCommandBookEdit?: boolean;
  nodeCommandDeletedPageIds?: readonly string[];
  validateFlowReferences?: boolean;
  /** Trusted MCP adapter policy; never accepted from the public save-unit DTO. */
  advancedMcpQuests?: boolean;
}

/** Product-level identity for the one semantic unit affected by this command. */
export class AuthoringSaveUnitDescriptorDto {
  @IsIn(AUTHORING_SAVE_UNIT_TYPES)
  type: AuthoringSaveUnitType;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  resourceKey?: string;
}

class QuestAdvancedTransitionDto {
  @IsString()
  @MaxLength(200)
  questKey: string;

  @IsString()
  @Matches(/^[a-f0-9]{64}$/)
  proposalHash: string;

  @IsUUID()
  rootPageId: string;

  @IsInt()
  @Min(0)
  expectedRootLockVersion: number;

  @IsInt()
  @Min(0)
  expectedBookLockVersion: number;
}

/** One optimistic, all-or-nothing Working Draft mutation assembled by an authoring screen. */
export class SaveCompositionUnitDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  expectedFlowBookLockVersion?: number;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => QuestAdvancedTransitionDto)
  questTransitions?: QuestAdvancedTransitionDto[];
  @IsDefined()
  @ValidateNested()
  @Type(() => AuthoringSaveUnitDescriptorDto)
  unit: AuthoringSaveUnitDescriptorDto;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateCompositionComponentDto)
  createComponents: CreateCompositionComponentDto[] = [];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateComponentOperationDto)
  updateComponents: UpdateComponentOperationDto[] = [];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DeleteSaveUnitRowDto)
  deleteComponents: DeleteSaveUnitRowDto[] = [];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePlacementDto)
  createPlacements: CreatePlacementDto[] = [];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdatePlacementOperationDto)
  updatePlacements: UpdatePlacementOperationDto[] = [];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => DeleteSaveUnitRowDto)
  deletePlacements: DeleteSaveUnitRowDto[] = [];
}
