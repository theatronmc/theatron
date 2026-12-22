import { IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { CONTROL_INTENT_TYPES, type ControlIntentType } from "engine/modules/intent/domain/intent.catalog.ts";

export class CreateIntentDto {
  @IsUUID()
  serverId: string;

  @IsIn(CONTROL_INTENT_TYPES)
  type: ControlIntentType;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetUuid?: string;

  @IsOptional()
  @IsObject()
  params?: Record<string, unknown>;
}
