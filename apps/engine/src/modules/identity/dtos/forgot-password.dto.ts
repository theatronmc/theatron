import { IsEmail, IsOptional, IsString, MaxLength } from "class-validator";

export class ForgotPasswordDto {
  @IsEmail()
  email: string;

  /** reCAPTCHA v3 token (Sprint 172). Optional here: the captcha guard requires it when the check is active. */
  @IsOptional()
  @IsString()
  @MaxLength(8192)
  captchaToken?: string;
}
