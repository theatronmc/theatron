import { IsEmail, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from "class-validator";
import { IsIanaTimeZone } from "engine/modules/tenancy/utils/timezone.util.ts";

export class CreateTenantDto {
  @IsString()
  @MinLength(2)
  name: string;

  /**
   * Optional: derived from `name` when absent, and de-duplicated by the service.
   *
   * It used to be required, which put a "Slug *" box in front of whoever was creating a
   * school — an internal identifier leaking into a form. Nobody types a slug; the machine
   * knows how to make one. It stays accepted for callers that need to pin it.
   */
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9][a-z0-9-]*$/, {
    message: "slug must be lowercase alphanumeric with dashes",
  })
  slug?: string;

  /**
   * The tenant's first administrator, provisioned WITH the tenant: the account is created
   * already verified and its generated credentials are mailed to `accountEmail`.
   *
   * This is the flow the product has always had — an operator sets up a school and its
   * administrator in one step. The alternative, naming an existing user by uuid, asked
   * whoever was filling the form to go and find a uuid first, which nobody does.
   *
   * Omit all three and the CALLER becomes the tenant's OWNER. That is what background
   * work and the test suite use.
   */
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  accountName?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  accountSurname?: string;

  @IsOptional()
  @IsEmail()
  accountEmail?: string;

  /**
   * Name an EXISTING user as the first owner instead. Kept for programmatic callers; the
   * UI uses the account fields above.
   */
  @IsOptional()
  @IsUUID()
  ownerUserId?: string;

  /**
   * The tenant's day boundary for the streak (Sprint 190.2, ADR-0144 §5), read from the
   * browser at creation time. Omitted, the DB default (`Europe/Rome`) applies. Not editable
   * afterwards (Sprint 190.4 owner decision).
   */
  @IsOptional()
  @IsIanaTimeZone()
  timeZone?: string;

  /**
   * The referral code the creator arrived with (Sprint 190.3, ADR-0144 §6), forwarded by the web
   * from its `theatron_ref` cookie. Attributed only on the owner's FIRST tenant; a bad code is
   * ignored and logged, never an error.
   */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  referralCode?: string;
}
