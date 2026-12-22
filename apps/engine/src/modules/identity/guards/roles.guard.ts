import { type CanActivate, type ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ROLES_KEY } from "engine/modules/identity/decorators/roles.decorator.ts";
import { Role, ROLE_RANK } from "engine/modules/identity/database/enums/role.enum.ts";
import type { JwtPayload } from "engine/modules/identity/types/auth.types.ts";
import { SupportMode } from "engine/modules/identity/ports/support-mode.ts";

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly supportMode: SupportMode,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[]>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!required || required.length === 0) return true;
    if (this.supportMode.isSupport()) {
      throw new ForbiddenException("Platform administration is unavailable in Tenant Support Mode.");
    }
    const user = ctx.switchToHttp().getRequest<{ user?: JwtPayload }>().user;
    if (!user) return false;

    const held = ROLE_RANK[user.role as Role] ?? 0;
    if (held === 0) return false;
    const needed = Math.min(...required.map((r) => ROLE_RANK[r] ?? Number.MAX_SAFE_INTEGER));
    return held >= needed;
  }
}
