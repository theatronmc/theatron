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
import { CAPTCHA_FAILED_MESSAGE, CaptchaCheck, type CaptchaAction } from "engine/modules/identity/ports/captcha.ts";

const CAPTCHA_ACTION_KEY = "captchaAction";

@Injectable()
export class CaptchaGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly verifier: CaptchaCheck,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const action = this.reflector.get<CaptchaAction | undefined>(CAPTCHA_ACTION_KEY, context.getHandler());
    if (!action || !this.verifier.active) return true;
    const body = context.switchToHttp().getRequest<Request>().body as { captchaToken?: unknown } | undefined;
    const outcome = await this.verifier.verify(body?.captchaToken, action);
    if (outcome.kind === "reject") throw new ForbiddenException(CAPTCHA_FAILED_MESSAGE);
    return true;
  }
}

export const RequireCaptcha = (action: CaptchaAction) =>
  applyDecorators(SetMetadata(CAPTCHA_ACTION_KEY, action), UseGuards(CaptchaGuard));
