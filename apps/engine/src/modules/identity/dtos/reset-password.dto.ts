import { IsNotEmpty, IsString, MaxLength, MinLength } from "class-validator";
import { MAX_PASSWORD_LENGTH } from "engine/modules/identity/security/password.util.ts";

export class ResetPasswordDto {
  @IsNotEmpty()
  @IsString()
  token: string;

  @IsString()
  @MinLength(8)
  @MaxLength(MAX_PASSWORD_LENGTH)
  newPassword: string;
}
