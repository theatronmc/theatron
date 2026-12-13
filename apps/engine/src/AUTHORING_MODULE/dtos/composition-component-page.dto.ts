import { Transform, Type } from "class-transformer";
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from "class-validator";

/** Validated, cursor-based query for a single Composition Component kind. */
export class CompositionComponentPageQueryDto {
  @IsString()
  @MaxLength(64)
  kind: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(160)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 30;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;
}

/** Variables is a destination, not a second component kind or Save Unit. */
export class FlowVariablesQueryDto {
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MaxLength(160)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  limit = 30;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  cursor?: string;

  @IsOptional()
  @IsIn(["boolean", "integer", "decimal", "enum"])
  type?: "boolean" | "integer" | "decimal" | "enum";
}

/** Narrows the shared Quest projection to the guided Quest Studio surface. */
export class QuestFlowProjectionQueryDto {
  @IsOptional()
  @IsIn(["guided"])
  mode?: "guided";
}

/** Optional selected-detail expansion on the existing component detail route. */
export class FlowVariableDetailQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === true || value === "true" || value === "1")
  @IsBoolean()
  focused = false;

  @IsOptional()
  @Transform(({ value }) => value === true || value === "true" || value === "1")
  @IsBoolean()
  includeUsages = false;

  @IsOptional()
  @IsIn(["read", "write"])
  usageAccess?: "read" | "write";

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  usageLimit = 30;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  usageCursor?: string;
}

/** Cursor-bounded dependency page for one selected Variable. */
export class FlowVariableUsageQueryDto {
  @IsOptional()
  @IsIn(["read", "write"])
  usageAccess?: "read" | "write";

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  usageLimit = 30;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  usageCursor?: string;
}
