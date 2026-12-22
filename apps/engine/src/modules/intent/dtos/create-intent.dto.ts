import { IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength } from "class-validator";
import { CONTROL_INTENT_TYPES, type ControlIntentType } from "engine/modules/intent/domain/intent.catalog.ts";

/** The catalog validates the params for each intent type. Missing params default to an empty object. */
export class CreateIntentDto {
  /** The server whose live socket the action rides. Resolved tenant-scoped → 404 on a foreign id. */
  @IsUUID()
  serverId: string;

  @IsIn(CONTROL_INTENT_TYPES)
  type: ControlIntentType;

  /** The in-game uuid of the target player. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetUuid?: string;

  @IsOptional()
  @IsObject()
  params?: Record<string, unknown>;
}
