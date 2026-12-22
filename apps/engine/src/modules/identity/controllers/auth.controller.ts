import { Body, Controller, Delete, Get, HttpCode, Patch, Put, Post, Req, Res, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Request, Response } from "express";
import { AuthService } from "engine/modules/identity/services/auth.service.ts";
import { AccountService } from "engine/modules/identity/services/account.service.ts";
import { AuthCookieService, REFRESH_COOKIE } from "engine/modules/identity/services/auth-cookie.service.ts";
import { LoginDto } from "engine/modules/identity/dtos/login.dto.ts";
import { RefreshDto } from "engine/modules/identity/dtos/refresh.dto.ts";
import { ForgotPasswordDto } from "engine/modules/identity/dtos/forgot-password.dto.ts";
import { ResetPasswordDto } from "engine/modules/identity/dtos/reset-password.dto.ts";
import { VerifyEmailDto } from "engine/modules/identity/dtos/verify-email.dto.ts";
import { UpdateProfileDto } from "engine/modules/identity/dtos/update-profile.dto.ts";
import { DetectedLocaleDto } from "engine/modules/identity/dtos/detected-locale.dto.ts";
import { ChangePasswordDto } from "engine/modules/identity/dtos/change-password.dto.ts";
import { JwtAuthGuard } from "engine/modules/identity/guards/auth.guard.ts";
import { Public } from "engine/modules/identity/decorators/public.decorator.ts";
import { RequireCaptcha } from "engine/modules/identity/guards/captcha.guard.ts";
import { CurrentUser } from "engine/modules/identity/decorators/current-user.decorator.ts";
import type { AuthTokens, JwtPayload } from "engine/modules/identity/types/auth.types.ts";
import { grant } from "engine/modules/identity/grant-context.ts";

const HOUR = 3_600_000;
const MINUTE = 60_000;

@Controller("auth")
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly cookies: AuthCookieService,
    private readonly account: AccountService,
  ) {}

  @Public()
  @Throttle({ short: { limit: 5, ttl: MINUTE } })
  @Post("login")
  @RequireCaptcha("login")
  @HttpCode(200)
  async login(
    @Body() dto: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokens> {
    return this.respondWithSession(res, await this.auth.login(dto, grant(req)));
  }

  @Public()
  @Throttle({ short: { limit: 30, ttl: MINUTE } })
  @Post("refresh")
  @HttpCode(200)
  async refresh(
    @Body() dto: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokens> {
    const presented = cookie(req, REFRESH_COOKIE) ?? dto.refreshToken ?? "";
    return this.respondWithSession(res, await this.auth.refresh(presented, grant(req)));
  }

  @Public()
  @Post("logout")
  @HttpCode(204)
  async logout(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<void> {
    await this.auth.logout(cookie(req, REFRESH_COOKIE) ?? dto.refreshToken);
    this.cookies.clearSession(res);
  }

  @Public()
  @Throttle({ short: { limit: 3, ttl: HOUR } })
  @Post("forgot-password")
  @RequireCaptcha("forgot_password")
  @HttpCode(202)
  async forgotPassword(@Body() dto: ForgotPasswordDto) {
    await this.auth.requestPasswordReset(dto.email);
    return { status: "accepted" };
  }

  @Public()
  @Throttle({ short: { limit: 5, ttl: HOUR } })
  @Post("reset-password")
  @HttpCode(200)
  async resetPassword(@Body() dto: ResetPasswordDto, @Res({ passthrough: true }) res: Response) {
    await this.auth.resetPassword(dto.token, dto.newPassword);
    this.cookies.clearSession(res);
    return { status: "ok" };
  }

  @Public()
  @Throttle({ short: { limit: 10, ttl: HOUR } })
  @Post("verify-email")
  @HttpCode(200)
  async verifyEmail(
    @Body() dto: VerifyEmailDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthTokens> {
    return this.respondWithSession(res, await this.auth.verifyEmail(dto.token, grant(req)));
  }

  @Public()
  @Throttle({ short: { limit: 3, ttl: HOUR } })
  @Post("resend-verification")
  @RequireCaptcha("resend_verification")
  @HttpCode(202)
  async resendVerification(@Body() dto: ForgotPasswordDto) {
    await this.auth.resendVerification(dto.email);
    return { status: "accepted" };
  }

  @Get("me")
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: JwtPayload) {
    return user;
  }

  @Get("me/profile")
  profile(@CurrentUser() user: JwtPayload) {
    return this.account.getProfile(user.sub);
  }

  @Patch("me")
  async updateProfile(
    @CurrentUser() user: JwtPayload,
    @Body() dto: UpdateProfileDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const profile = await this.account.updateProfile(user.sub, dto);
    if (dto.locale !== undefined) this.cookies.setLocale(res, profile.locale);
    return profile;
  }

  @Put("me/detected-locale")
  async detectedLocale(
    @CurrentUser() user: JwtPayload,
    @Body() dto: DetectedLocaleDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const locale = await this.account.applyDetectedLocale(user.sub, dto.locale);
    this.cookies.setLocale(res, locale);
    return { locale };
  }

  @Throttle({ short: { limit: 5, ttl: HOUR } })
  @Post("change-password")
  @HttpCode(200)
  async changePassword(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ChangePasswordDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const tokens = await this.account.changePassword(user.sub, dto, grant(req));
    this.cookies.setSession(res, tokens);
    return { status: "ok" };
  }

  @Get("me/export")
  async exportMe(@CurrentUser() user: JwtPayload, @Res({ passthrough: true }) res: Response) {
    res.setHeader("Content-Disposition", 'attachment; filename="theatron-data-export.json"');
    return this.account.exportData(user.sub);
  }

  @Delete("me")
  @HttpCode(200)
  async deleteMe(@CurrentUser() user: JwtPayload, @Res({ passthrough: true }) res: Response) {
    await this.account.deleteAccount(user.sub);
    this.cookies.clearSession(res);
    return { status: "deleted" };
  }

  private respondWithSession(res: Response, tokens: AuthTokens): AuthTokens {
    this.cookies.setSession(res, tokens);
    return tokens;
  }
}

function cookie(req: Request, name: string): string | undefined {
  return (req.cookies as Record<string, string> | undefined)?.[name];
}
