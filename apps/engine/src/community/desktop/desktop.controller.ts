import {
  Body,
  Controller,
  ForbiddenException,
  Header,
  NotFoundException,
  Post,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Throttle } from "@nestjs/throttler";
import type { Request } from "express";
import { CurrentUser } from "../../IDENTITY_MODULE/decorators/current-user.decorator.ts";
import { Public } from "../../IDENTITY_MODULE/decorators/public.decorator.ts";
import { grant } from "../../IDENTITY_MODULE/grant-context.ts";
import { REFRESH_COOKIE } from "../../IDENTITY_MODULE/services/auth-cookie.service.ts";
import { AuthService } from "../../IDENTITY_MODULE/services/auth.service.ts";
import type { JwtPayload } from "../../IDENTITY_MODULE/types/auth.types.ts";
import type { LauncherInstance } from "../../shared/launcher-instance.ts";
import { DesktopGrants } from "./desktop-grants.ts";
import { AuthorizeDesktop, ExchangeDesktop } from "./desktop.dto.ts";

@Controller("auth/oauth/desktop")
@Throttle({ short: { limit: 20, ttl: 60_000 } })
export class DesktopController {
  constructor(
    private readonly config: ConfigService,
    private readonly grants: DesktopGrants,
    private readonly auth: AuthService,
  ) {}

  @Post("authorize")
  @Header("Cache-Control", "no-store")
  authorize(@CurrentUser() user: JwtPayload, @Req() req: Request, @Body() input: AuthorizeDesktop) {
    const instance = this.config.get<LauncherInstance>("launcher");
    if (!instance) throw new NotFoundException();
    if (req.headers.origin !== instance.panelOrigin || user.sub !== input.expectedUserId) {
      throw new ForbiddenException();
    }
    const browser: unknown = req.cookies?.[REFRESH_COOKIE];
    if (typeof browser !== "string" || !browser) throw new UnauthorizedException();
    return this.grants.approve(user.sub, browser, input);
  }

  @Public()
  @Post("exchange")
  @Header("Cache-Control", "no-store")
  exchange(@Req() req: Request, @Body() input: ExchangeDesktop) {
    const { userId, parentHash } = this.grants.consume(input);
    return this.auth.authorizeDevice(userId, parentHash, grant(req));
  }
}
