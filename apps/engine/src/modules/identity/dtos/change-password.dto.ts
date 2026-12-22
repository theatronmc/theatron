import { IsString, MaxLength, MinLength } from "class-validator";

/**
 * `POST /auth/change-password` — an AUTHENTICATED password change, distinct from the emailed
 * forgot/reset flow. The caller proves knowledge of the current password (so a hijacked but
 * unlocked session cannot silently rotate it), and the new password meets the same floor as
 * registration. 72 is bcrypt's truncation limit; anything past it is silently ignored by the
 * hash, so it is rejected here rather than accepted and quietly dropped.
 */
export class ChangePasswordDto {
  @IsString()
  @MaxLength(72)
  currentPassword: string;

  @IsString()
  @MinLength(8)
  @MaxLength(72)
  newPassword: string;
}
