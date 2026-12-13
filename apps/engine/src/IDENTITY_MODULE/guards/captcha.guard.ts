import {
  applyDecorators,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UseGuards,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Request } from "express";
import {
  CAPTCHA_FAILED_MESSAGE,
  CaptchaCheck,
  type CaptchaAction,
} from "../ports/captcha.ts";

const CAPTCHA_ACTION_KEY = "captchaAction";

/**
 * Checks the body's `captchaToken` before the handler runs, so a refused request costs no
 * password hash, moves no lockout counter and sends no email. A route-level guard, never a
 * global one: the global throttler runs first, so a flood is cut by 429s without spending
 * Google quota.
 */
@Injectable()
export class CaptchaGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: CaptchaCheck,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const action = this.reflector.get<CaptchaAction | undefined>(
      CAPTCHA_ACTION_KEY,
      context.getHandler(),
    );
    if (!action || !this.verifier.active) return true;
    const body = context.switchToHttp().getRequest<Request>().body as
      | { captchaToken?: unknown }
      | undefined;
    const outcome = await this.verifier.verify(body?.captchaToken, action);
    // The same 403 whatever the reason and whether or not the address exists: no oracle.
    if (outcome.kind === "reject") throw new ForbiddenException(CAPTCHA_FAILED_MESSAGE);
    return true;
  }
}

/** Require a reCAPTCHA v3 token issued for `action` (Sprint 172). */
export const RequireCaptcha = (action: CaptchaAction) =>
  applyDecorators(SetMetadata(CAPTCHA_ACTION_KEY, action), UseGuards(CaptchaGuard));
