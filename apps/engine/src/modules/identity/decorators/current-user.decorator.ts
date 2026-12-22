import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { JwtPayload } from "engine/modules/identity/types/auth.types.ts";

/** Inject the authenticated JWT payload (set by JwtStrategy on req.user). */
export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): JwtPayload => {
  const req = ctx.switchToHttp().getRequest<{ user: JwtPayload }>();
  return req.user;
});
