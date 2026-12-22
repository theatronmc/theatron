import { IsNotEmpty, IsString, MaxLength, MinLength } from "class-validator";
import { MAX_PASSWORD_LENGTH } from "engine/modules/identity/security/password.util.ts";

export class ResetPasswordDto {
  @IsNotEmpty()
  @IsString()
  token: string;

  // See RegisterDto: bcrypt's silent 72-byte truncation must be unreachable.
  @IsString()
  @MinLength(8)
  @MaxLength(MAX_PASSWORD_LENGTH)
  newPassword: string;
}
