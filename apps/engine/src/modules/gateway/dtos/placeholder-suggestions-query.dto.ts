import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from "class-validator";

export class PlaceholderSuggestionsQueryDto {
  @IsUUID()
  requestId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  search?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  cursor?: string;
}
