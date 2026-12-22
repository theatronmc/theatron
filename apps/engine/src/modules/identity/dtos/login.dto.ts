import { IsEmail, IsOptional, IsString, MaxLength } from "class-validator";
import { MAX_PASSWORD_LENGTH } from "engine/modules/identity/security/password.util.ts";

export class LoginDto {
  @IsEmail()
  email: string;

  @IsString()
  @MaxLength(MAX_PASSWORD_LENGTH)
  password: string;

  @IsOptional()
  @IsString()
  @MaxLength(8192)
  captchaToken?: string;
}
