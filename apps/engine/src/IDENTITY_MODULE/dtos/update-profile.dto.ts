import { Transform } from "class-transformer";
import { IsBoolean, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateIf } from "class-validator";
import { INTERFACE_LANGUAGES, type InterfaceLanguage } from "@apeyron-engineering/shared-types";

/**
 * `PATCH /auth/me` — the editable slice of a profile: display name, avatar URL, Interface
 * Language (the picker's choice, ADR-0155 §5) and the Product Events objection (ADR-0157). All are
 * optional so a caller can change one without echoing the other; an absent field is left
 * untouched, and `avatarUrl: null` clears the avatar.
 *
 * `avatarUrl` is a plain string here on purpose: it is NOT trusted as a URL to anywhere. The
 * service checks it resolves to our own S3 base before storing it, so a caller cannot point the
 * column at a third-party image. `null` is allowed (to clear) and slips past the string check
 * via `@IsOptional`, which skips validation for both `undefined` and `null`.
 */
export class UpdateProfileDto {
  // Trim BEFORE validating (global pipe runs `transform: true`), so `@MinLength(3)` sees the
  // stored value — otherwise "  a" clears the 3-char floor on whitespace and persists as "a".
  @IsOptional()
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  avatarUrl?: string | null;

  // Not `@IsOptional`, which also lets `null` through: an account always has a language.
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(INTERFACE_LANGUAGES)
  locale?: InterfaceLanguage;

  /**
   * `true` stops the recording of the caller's Product Events and deletes the ones already kept.
   * Read from the raw body: implicit conversion would turn the string "no" into `true`.
   */
  @Transform(({ obj, key }) => (obj as Record<string, unknown>)[key])
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  productEventsOptOut?: boolean;
}
