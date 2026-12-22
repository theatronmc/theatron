import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  MinLength,
  Validate,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from "class-validator";
import { SERVER_TYPES, ServerType } from "engine/modules/core/database/enums/server-type.enum.ts";
import { DIFFICULTY_VALUES } from "engine/modules/core/database/enums/difficulty.enum.ts";
import { SERVER_GAME_MODE_VALUES } from "engine/modules/core/database/enums/server-game-mode.enum.ts";
import type { Difficulty, ServerGameMode, ServerOperationalSettings } from "@apeyron-engineering/shared-types";
import { Transform } from "class-transformer";
import { z } from "zod";

const MAX_WORLD_BORDER_SIZE = 59_999_968;

const serverOperationalSettingsSchema: z.ZodType<ServerOperationalSettings> = z
  .object({
    whitelistEnabled: z.boolean(),
    enforceWhitelist: z.boolean(),
    maxPlayers: z.number().int().min(1).max(100_000),
    spawn: z.object({
      x: z.number(),
      y: z.number(),
      z: z.number(),
      yaw: z.number(),
      pitch: z.number(),
    }),
    worldBorder: z.object({
      centerX: z.number(),
      centerZ: z.number(),
      size: z.number().min(1).max(MAX_WORLD_BORDER_SIZE),
      warningDistance: z.number().int().min(0).max(MAX_WORLD_BORDER_SIZE),
      warningTime: z.number().int().min(0).max(3_600),
    }),
    viewDistance: z.number().int().min(3).max(32),
    simulationDistance: z.number().int().min(3).max(32),
    entityBroadcastRangePercentage: z.number().int().min(10).max(1_000),
  })
  .strict();

export class CreateServerDto {
  @IsOptional()
  @IsUUID()
  creationRequestId?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  declaredMinecraftVersion?: string;

  @IsOptional()
  @IsIn(SERVER_TYPES)
  type?: ServerType;

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(255)
  aiEngineUrl?: string;
}

@ValidatorConstraint({ name: "gameRulesRecord", async: false })
class GameRulesRecordConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    return Object.entries(value).every(
      ([key, scalar]) =>
        /^(?:[A-Za-z][A-Za-z0-9]*|[a-z0-9_.-]+:[a-z0-9_./-]+)$/.test(key) &&
        (typeof scalar === "boolean" ||
          (typeof scalar === "number" && Number.isInteger(scalar) && Number.isSafeInteger(scalar))),
    );
  }

  defaultMessage(): string {
    return "gameRules must contain only boolean or safe-integer values keyed by gamerule name";
  }
}

@ValidatorConstraint({ name: "serverOperationalSettings", async: false })
class ServerOperationalSettingsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return serverOperationalSettingsSchema.safeParse(value).success;
  }

  defaultMessage(): string {
    return "operationalSettings contains an invalid or unsupported server setting";
  }
}

export class UpdateServerDto {
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  declaredMinecraftVersion?: string;

  @IsOptional()
  @IsIn(SERVER_TYPES)
  type?: ServerType;

  @IsOptional()
  @IsUrl({ require_tld: false })
  @MaxLength(255)
  aiEngineUrl?: string;

  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @IsOptional()
  @IsIn(DIFFICULTY_VALUES)
  difficulty?: Difficulty;

  @IsOptional()
  @IsIn(SERVER_GAME_MODE_VALUES)
  defaultGameMode?: ServerGameMode;

  @IsOptional()
  @IsObject()
  @Validate(GameRulesRecordConstraint)
  gameRules?: Record<string, boolean | number>;

  @IsOptional()
  @IsObject()
  @Validate(ServerOperationalSettingsConstraint)
  operationalSettings?: ServerOperationalSettings;

  // Raw body: implicit conversion turns "false" into true before `@IsBoolean`.
  @IsOptional()
  @Transform(({ obj, key }) => (obj as Record<string, unknown>)[key])
  @IsBoolean()
  bedrockSupport?: boolean;
}
