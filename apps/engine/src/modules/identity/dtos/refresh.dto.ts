import { IsOptional, IsString } from "class-validator";

/**
 * Body of `POST /auth/refresh`. The token is OPTIONAL because browsers send it in the
 * HttpOnly `refresh_token` cookie; non-browser clients put it here.
 *
 * A DTO rather than `@Body("refreshToken")`: the global ValidationPipe runs with
 * `whitelist` + `forbidNonWhitelisted`, which a raw body param bypasses entirely, and
 * Swagger had no request schema to show.
 */
export class RefreshDto {
  @IsOptional()
  @IsString()
  refreshToken?: string;
}
