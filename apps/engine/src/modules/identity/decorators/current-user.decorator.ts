import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { JwtPayload } from "engine/modules/identity/types/auth.types.ts";

export const CurrentUser = createParamDecorator((_data: unknown, ctx: ExecutionContext): JwtPayload => {
  const req = ctx.switchToHttp().getRequest<{ user: JwtPayload }>();
  return req.user;
});
