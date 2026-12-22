import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

export class PageQueryDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  search?: string;
}
