import { Transform, Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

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

export class QuestFlowProjectionQueryDto {
  @IsOptional()
  @IsIn(["guided"])
  mode?: "guided";
}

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
