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
      x: z.number().finite(),
      y: z.number().finite(),
      z: z.number().finite(),
      yaw: z.number().finite(),
      pitch: z.number().finite(),
    }),
    worldBorder: z.object({
      centerX: z.number().finite(),
      centerZ: z.number().finite(),
      size: z.number().finite().min(1).max(MAX_WORLD_BORDER_SIZE),
      warningDistance: z.number().int().min(0).max(MAX_WORLD_BORDER_SIZE),
      warningTime: z.number().int().min(0).max(3_600),
    }),
    viewDistance: z.number().int().min(3).max(32),
    simulationDistance: z.number().int().min(3).max(32),
    entityBroadcastRangePercentage: z.number().int().min(10).max(1_000),
  })
  .strict();

/**
 * No `minecraftVersion`: the REPORTED version is owned by the link handshake, never typed at
 * creation (ADR-0029). `LinkSessionService.open()` writes what the plugin reports; a server
 * carries no reported version until it first links.
 *
 * `declaredMinecraftVersion` is the create-time HINT the ADR-0029 amendment (sprint 19) allows —
 * a DIFFERENT column with a different meaning. It never overwrites or outranks the reported
 * value; resolution is `reported ?? declared`. Stored as a plain string with NO `@IsIn` against
 * the served catalog: that list is dynamic, and a frozen enum would reject a valid new MC version
 * (the select constrains the happy path; the column just stores what was chosen).
 */
export class CreateServerDto {
  /** Stable request identity for retrying a lost creation response in the same workspace. */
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

/**
 * The six gamerule-class booleans. A dedicated nested class (not a bare object) is REQUIRED:
 * with `@ValidateNested` + `@Type`, the ValidationPipe validates each field; without it,
 * `enableImplicitConversion` blanks the object.
 *
 * Each field also carries `@Transform(({ obj, key }) => obj[key])`: the global pipe's
 * `enableImplicitConversion` coerces any value reaching a `boolean`-typed nested property
 * via `Boolean(value)` BEFORE `@IsBoolean()` ever sees it — so a non-boolean gamerule
 * (`pvp: "yes"`) silently becomes `true` and passes. Reading the untouched value straight
 * off the source object bypasses that coercion so `@IsBoolean()` can actually reject it.
 * All six are mandatory when `gameRules` is sent.
 */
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

/**
 * `licenseKey` is absent on purpose: it is the plugin's bearer credential and the engine
 * mints it, so letting a client choose one would let a tenant claim another's key.
 * `tenantId` is absent for the same class of reason — the scope comes from the request
 * frame, never from the body.
 */
export class UpdateServerDto {
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  // `minecraftVersion` (reported) is not editable: it is handshake-owned (ADR-0029). The
  // declared hint IS editable — the operator may change the target before the server links.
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

  /**
   * Bedrock Support (ADR-0147 §1). A Server Setting: saved through the settings path and its
   * optimistic lock. Read off the raw body: implicit conversion would turn `"false"` into `true`
   * before `@IsBoolean` ever saw it.
   */
  @IsOptional()
  @Transform(({ obj, key }) => (obj as Record<string, unknown>)[key])
  @IsBoolean()
  bedrockSupport?: boolean;
}
