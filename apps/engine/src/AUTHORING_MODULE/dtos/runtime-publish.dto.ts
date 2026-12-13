import {
  IsInt,
  IsDefined,
  IsOptional,
  IsIn,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  MinLength,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Type } from "class-transformer";
import {
  PUBLICATION_SCOPES,
  type PublicationReviewToken,
  type PublicationScope,
} from "@apeyron-engineering/shared-types";

class PublicationReviewTokenDto implements PublicationReviewToken {
  @IsString()
  @Length(64, 64)
  sourceHash: string;

  @IsDefined()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @Length(64, 64)
  candidateContentHash: string | null;

  @IsDefined()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @Length(64, 64)
  activeContentHash: string | null;

  @IsDefined()
  @ValidateIf((_object, value) => value !== null)
  @IsUUID()
  activeDeploymentId: string | null;

  @IsOptional()
  @IsIn(PUBLICATION_SCOPES)
  scope?: PublicationScope;

  @IsOptional()
  @IsString()
  @Length(64, 64)
  scopeSourceHash?: string;
}

export class PublishServerDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey: string;

  @IsDefined()
  @ValidateNested()
  @Type(() => PublicationReviewTokenDto)
  review: PublicationReviewTokenDto;

  @IsOptional()
  @IsIn(PUBLICATION_SCOPES)
  scope?: PublicationScope;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string | null;
}

export class PublicationHistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset = 0;
}
